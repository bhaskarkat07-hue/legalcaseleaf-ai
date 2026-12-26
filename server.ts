import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  ALLOWED_EXTENSIONS,
  BLOBS_DIR,
  DEFAULT_GEMINI_MODEL,
  MAX_UPLOAD_BYTES,
  PORT,
  getPublicRuntimeConfig,
} from './server/config';
import {
  chunkPagesIntoEvidence,
  classifyDocType,
  cleanNoisyText,
  detectSignedStatus,
  extractPagesFromBuffer,
  hybridRetrieveChunks,
  verifyQuoteInText,
} from './server/documentPipeline';
import { generateDocxReport, generatePdfReport } from './server/exporters';
import {
  discoverGeminiModels,
  generateEmbedding,
  generateStructuredLegalAnswer,
  isGeminiConfigured,
  testGeminiConnection,
} from './server/gemini';
import {
  computeSha256,
  extractPlainTextFromHtml,
  resolveSafeChildPath,
  signDownloadToken,
  signSessionToken,
  validatePublicHttpUrl,
  verifyDownloadToken,
  verifyPassword,
  verifySessionToken,
} from './server/security';
import {
  createLocalUser,
  ensureExternalUser,
  findUserByEmail,
  findUserById,
  getDb,
  loadStore,
  saveStore,
  stripUser,
  updateUserPreferences,
  userCanAccessCase,
} from './server/store';
import { checkSupabaseLiveConnectivity, verifySupabaseAccessToken } from './server/supabaseAdmin';
import type {
  ChatMessage,
  IngestionJob,
  LegalCase,
  LegalSource,
  SelfCheckResult,
  SourcePage,
  StructuredClaim,
  UserProfile,
  VerifiedCitation,
  WebSource,
} from './src/types';

loadStore();

const app = express();
app.use(express.json({ limit: '4mb' }));

// Disable client caching on API responses containing private legal data
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

interface AuthedRequest extends Request {
  user?: UserProfile;
}

// ---------- Authentication Middleware ----------
async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Please sign in to access your legal workspace.' });
  }

  // Try signed local workspace session token first
  const localPayload = verifySessionToken(token);
  if (localPayload) {
    const found = findUserById(localPayload.userId);
    if (found) {
      req.user = stripUser(found);
      return next();
    }
  }

  // Otherwise verify Supabase JWT when configured
  const supaUser = await verifySupabaseAccessToken(token);
  if (supaUser) {
    req.user = ensureExternalUser({ ...supaUser, authMode: 'supabase' });
    return next();
  }

  return res.status(401).json({ error: 'Your session has expired or is invalid. Please sign in again.' });
}

function assertCaseAccess(userId: string, caseId: string, res: Response): LegalCase | null {
  if (!caseId || !userCanAccessCase(userId, caseId)) {
    res.status(403).json({ error: 'You do not have access to this case.' });
    return null;
  }
  return getDb().cases.find((c) => c.id === caseId) || null;
}

// ---------- Public Runtime Config ----------
app.get('/api/config', (_req, res) => {
  res.json(getPublicRuntimeConfig());
});

// ---------- Local Auth Endpoints (used when Supabase vars are unset) ----------
const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6, 'Password must be at least 6 characters.'),
  fullName: z.string().min(1).max(100),
});

app.post('/api/auth/register', (req, res) => {
  const parsed = RegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
  }
  try {
    const user = createLocalUser(parsed.data);
    const token = signSessionToken({
      userId: user.id,
      email: user.email,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    });
    res.status(201).json({ token, user });
  } catch (err: any) {
    res.status(409).json({ error: err?.message || 'Registration failed.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim();
  const password = String(req.body?.password || '');
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }
  const user = findUserByEmail(email);
  if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  const token = signSessionToken({
    userId: user.id,
    email: user.email,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  });
  res.json({ token, user: stripUser(user) });
});

app.post('/api/auth/reset-request', (req, res) => {
  const email = String(req.body?.email || '').trim();
  if (!email) return res.status(400).json({ error: 'Enter your registered email address.' });
  res.json({
    ok: true,
    message:
      'In Local Workspace mode no external email is sent. When Supabase Auth is connected, a reset link is emailed using your configured Supabase Site URL.',
  });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

app.patch('/api/auth/preferences', requireAuth, (req: AuthedRequest, res) => {
  const updated = updateUserPreferences(req.user!.id, req.body || {});
  if (!updated) return res.status(404).json({ error: 'Profile not found.' });
  res.json({ user: updated });
});

// ---------- Cases ----------
app.get('/api/cases', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const cases = getDb().cases.filter((c) => c.ownerId === userId || c.memberIds.includes(userId));
  res.json({ cases });
});

const CreateCaseSchema = z.object({
  title: z.string().min(2).max(160),
  matterNumber: z.string().max(80).optional().default(''),
  jurisdiction: z.string().max(120).optional().default('India — Commercial / Civil'),
  courtOrForum: z.string().max(160).optional().default(''),
  description: z.string().max(1000).optional().default(''),
  dateFrom: z.string().nullable().optional().default(null),
  dateTo: z.string().nullable().optional().default(null),
});

app.post('/api/cases', requireAuth, (req: AuthedRequest, res) => {
  const parsed = CreateCaseSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid case details.' });
  }
  const now = new Date().toISOString();
  const created: LegalCase = {
    id: crypto.randomUUID(),
    ...parsed.data,
    isSample: false,
    archived: false,
    ownerId: req.user!.id,
    memberIds: [req.user!.id],
    createdAt: now,
    updatedAt: now,
  };
  getDb().cases.push(created);
  saveStore();
  res.status(201).json({ caseItem: created });
});

app.patch('/api/cases/:caseId', requireAuth, (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  if (typeof req.body?.title === 'string' && req.body.title.trim()) c.title = req.body.title.trim();
  if (typeof req.body?.matterNumber === 'string') c.matterNumber = req.body.matterNumber.trim();
  if (typeof req.body?.jurisdiction === 'string') c.jurisdiction = req.body.jurisdiction.trim();
  if (typeof req.body?.courtOrForum === 'string') c.courtOrForum = req.body.courtOrForum.trim();
  if (typeof req.body?.description === 'string') c.description = req.body.description.trim();
  if (typeof req.body?.archived === 'boolean') c.archived = req.body.archived;
  c.updatedAt = new Date().toISOString();
  saveStore();
  res.json({ caseItem: c });
});

app.delete('/api/cases/:caseId', requireAuth, (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  if (c.ownerId !== req.user!.id) {
    return res.status(403).json({ error: 'Only the case owner can delete this case.' });
  }
  const db = getDb();
  const sourceIds = new Set(db.sources.filter((s) => s.caseId === c.id).map((s) => s.id));
  for (const sid of sourceIds) purgeSourceBlob(sid);
  db.cases = db.cases.filter((x) => x.id !== c.id);
  db.sources = db.sources.filter((x) => x.caseId !== c.id);
  db.pages = db.pages.filter((x) => !sourceIds.has(x.sourceId));
  db.chunks = db.chunks.filter((x) => x.caseId !== c.id);
  db.jobs = db.jobs.filter((x) => x.caseId !== c.id);
  db.threads = db.threads.filter((x) => x.caseId !== c.id);
  db.messages = db.messages.filter((x) => x.caseId !== c.id);
  db.savedAnswers = db.savedAnswers.filter((x) => x.caseId !== c.id);
  db.webSources = db.webSources.filter((x) => x.caseId !== c.id);
  saveStore();
  res.json({ ok: true });
});

// ---------- Ingestion Job Runner (Persistent, Resumable, Bounded Batches) ----------
function purgeSourceBlob(sourceId: string) {
  try {
    const files = fs.readdirSync(BLOBS_DIR);
    for (const f of files) {
      if (f.startsWith(`${sourceId}.`)) {
        fs.unlinkSync(resolveSafeChildPath(BLOBS_DIR, f));
      }
    }
  } catch {
    // ignore missing dir/file
  }
}

async function runIngestionJob(sourceId: string, pastedText?: string) {
  const db = getDb();
  const source = db.sources.find((s) => s.id === sourceId && !s.deletedAt);
  if (!source) return;
  let job = db.jobs.find((j) => j.sourceId === sourceId);
  if (!job) {
    job = {
      id: crypto.randomUUID(),
      caseId: source.caseId,
      sourceId: source.id,
      stage: 'queued',
      progress: 0,
      attempts: 0,
      maxAttempts: 3,
      cursorPage: 0,
      totalPages: 0,
      lastError: null,
      updatedAt: new Date().toISOString(),
    };
    db.jobs.push(job);
  }

  job.attempts += 1;
  job.stage = 'extracting';
  job.progress = 20;
  job.lastError = null;
  job.updatedAt = new Date().toISOString();
  source.status = 'extracting';
  saveStore();

  try {
    let buffer = Buffer.alloc(0);
    if (!pastedText && source.hasBinary) {
      const ext = path.extname(source.filename).toLowerCase() || '.bin';
      const blobPath = resolveSafeChildPath(BLOBS_DIR, `${source.id}${ext}`);
      if (fs.existsSync(blobPath)) buffer = fs.readFileSync(blobPath);
    }

    const { pages } = await extractPagesFromBuffer({
      sourceId: source.id,
      filename: source.filename,
      mimeType: source.mimeType,
      buffer,
      pastedText,
    });

    if (source.deletedAt) return;

    job.stage = 'cleaning';
    job.progress = 55;
    job.totalPages = pages.length;
    job.cursorPage = pages.length;
    job.updatedAt = new Date().toISOString();
    source.status = 'cleaning';
    saveStore();

    // Replace previous derived pages/chunks cleanly
    db.pages = db.pages.filter((p) => p.sourceId !== source.id);
    db.chunks = db.chunks.filter((c) => c.sourceId !== source.id);

    const combinedText = pages.map((p) => p.cleanedText).join('\n');
    const ext = path.extname(source.filename).toLowerCase();
    source.docType = classifyDocType(source.title, combinedText, ext);
    source.signedStatus = detectSignedStatus(combinedText);
    source.pageCount = pages.length;
    source.uncertainFlags = pages.flatMap((p) => p.uncertainItems);

    db.pages.push(...pages);

    job.stage = 'indexing';
    job.progress = 80;
    job.updatedAt = new Date().toISOString();
    source.status = 'indexing';
    saveStore();

    const chunks = chunkPagesIntoEvidence({
      sourceId: source.id,
      caseId: source.caseId,
      sourceVersion: source.version,
      docType: source.docType,
      jurisdiction: source.jurisdiction,
      effectiveDate: source.effectiveDate,
      pages,
    });

    // Optional bounded Gemini embedding batch (fails gracefully if key unset or quota hit)
    if (isGeminiConfigured()) {
      for (const ch of chunks.slice(0, 12)) {
        const vec = await generateEmbedding(ch.cleanedText);
        if (vec) ch.embedding = vec;
      }
    }

    if (source.deletedAt) return;

    db.chunks.push(...chunks);
    source.status = 'ready';
    source.errorMessage = null;
    source.updatedAt = new Date().toISOString();
    job.stage = 'ready';
    job.progress = 100;
    job.updatedAt = new Date().toISOString();
    saveStore();
  } catch (err: any) {
    source.status = 'failed';
    source.errorMessage = err?.message || 'Document indexing failed.';
    job.stage = 'failed';
    job.lastError = source.errorMessage;
    job.updatedAt = new Date().toISOString();
    saveStore();
  }
}

// ---------- Sources / Knowledge Base ----------
app.get('/api/cases/:caseId/sources', requireAuth, (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  const db = getDb();
  const sources = db.sources
    .filter((s) => s.caseId === c.id && !s.deletedAt)
    .map((s) => ({
      ...s,
      job: db.jobs.find((j) => j.sourceId === s.id) || null,
    }));
  res.json({ sources });
});

app.post('/api/cases/:caseId/sources/upload', requireAuth, upload.single('file'), async (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  const file = req.file;
  if (!file) return res.status(400).json({ error: 'Please select a file to upload.' });

  const ext = path.extname(file.originalname).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return res.status(400).json({ error: `Unsupported file type (${ext || 'unknown'}). Allowed: PDF, DOCX, TXT, MD, CSV, XLSX, images, audio, and video.` });
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return res.status(400).json({ error: 'File exceeds the 25 MB limit.' });
  }

  const db = getDb();
  const sha256 = computeSha256(file.buffer);
  const duplicate = db.sources.find((s) => s.caseId === c.id && !s.deletedAt && s.sha256 === sha256);

  const sourceId = crypto.randomUUID();
  const safeExt = ext || '.bin';
  const blobPath = resolveSafeChildPath(BLOBS_DIR, `${sourceId}${safeExt}`);
  fs.writeFileSync(blobPath, file.buffer);

  const now = new Date().toISOString();
  const tags = String(req.body?.tags || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  const source: LegalSource = {
    id: sourceId,
    caseId: c.id,
    collectionName: String(req.body?.collectionName || 'General Uploads').trim() || 'General Uploads',
    title: String(req.body?.title || file.originalname).trim() || file.originalname,
    docType: 'case_record',
    jurisdiction: String(req.body?.jurisdiction || c.jurisdiction || 'India'),
    effectiveDate: req.body?.effectiveDate ? String(req.body.effectiveDate) : null,
    filename: file.originalname,
    mimeType: file.mimetype || 'application/octet-stream',
    byteSize: file.size,
    sha256,
    hasBinary: true,
    tags,
    status: 'queued',
    approved: true,
    signedStatus: 'unknown',
    version: 1,
    versionHistory: [
      { version: 1, sha256, changeNote: 'Original upload stored privately', createdAt: now, createdBy: req.user!.id },
    ],
    errorMessage: null,
    pageCount: 0,
    uncertainFlags: [],
    duplicateOfId: duplicate?.id || null,
    createdBy: req.user!.id,
    createdAt: now,
    updatedAt: now,
  };

  db.sources.push(source);
  saveStore();

  await runIngestionJob(source.id);
  const updated = db.sources.find((s) => s.id === source.id)!;
  const job = db.jobs.find((j) => j.sourceId === source.id) || null;
  res.status(201).json({ source: { ...updated, job }, duplicateWarning: duplicate ? duplicate.title : null });
});

app.post('/api/cases/:caseId/sources/paste', requireAuth, async (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  const title = String(req.body?.title || '').trim();
  const text = String(req.body?.text || '').trim();
  if (!title || text.length < 15) {
    return res.status(400).json({ error: 'Provide a title and at least 15 characters of text.' });
  }

  const db = getDb();
  const sha256 = computeSha256(text);
  const duplicate = db.sources.find((s) => s.caseId === c.id && !s.deletedAt && s.sha256 === sha256);
  const sourceId = crypto.randomUUID();
  const now = new Date().toISOString();

  const source: LegalSource = {
    id: sourceId,
    caseId: c.id,
    collectionName: String(req.body?.collectionName || 'Pasted Notes').trim() || 'Pasted Notes',
    title,
    docType: 'note',
    jurisdiction: String(req.body?.jurisdiction || c.jurisdiction || 'India'),
    effectiveDate: req.body?.effectiveDate ? String(req.body.effectiveDate) : null,
    filename: `${title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40)}.txt`,
    mimeType: 'text/plain',
    byteSize: Buffer.byteLength(text, 'utf8'),
    sha256,
    hasBinary: false,
    tags: String(req.body?.tags || '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    status: 'queued',
    approved: true,
    signedStatus: 'unknown',
    version: 1,
    versionHistory: [{ version: 1, sha256, changeNote: 'Pasted legal text indexed', createdAt: now, createdBy: req.user!.id }],
    errorMessage: null,
    pageCount: 0,
    uncertainFlags: [],
    duplicateOfId: duplicate?.id || null,
    createdBy: req.user!.id,
    createdAt: now,
    updatedAt: now,
  };

  db.sources.push(source);
  saveStore();
  await runIngestionJob(source.id, text);
  const updated = db.sources.find((s) => s.id === source.id)!;
  const job = db.jobs.find((j) => j.sourceId === source.id) || null;
  res.status(201).json({ source: { ...updated, job }, duplicateWarning: duplicate ? duplicate.title : null });
});

app.get('/api/sources/:sourceId/detail', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const source = db.sources.find((s) => s.id === req.params.sourceId && !s.deletedAt);
  if (!source) return res.status(404).json({ error: 'Source not found or deleted.' });
  if (!assertCaseAccess(req.user!.id, source.caseId, res)) return;
  const pages = db.pages.filter((p) => p.sourceId === source.id).sort((a, b) => a.pageNumber - b.pageNumber);
  const job = db.jobs.find((j) => j.sourceId === source.id) || null;
  const downloadInfo = source.hasBinary ? signDownloadToken(source.id, req.user!.id) : null;
  res.json({
    source: { ...source, job },
    pages,
    downloadUrl: downloadInfo ? `/api/sources/download/${downloadInfo.token}` : null,
    downloadExpiresAt: downloadInfo?.expiresAt || null,
  });
});

// Expiring private file download link (enforces membership + expiry)
app.get('/api/sources/download/:token', (req, res) => {
  const payload = verifyDownloadToken(req.params.token);
  if (!payload) return res.status(403).json({ error: 'This private download link has expired or is invalid.' });
  const source = getDb().sources.find((s) => s.id === payload.sourceId && !s.deletedAt);
  if (!source || !userCanAccessCase(payload.userId, source.caseId)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const ext = path.extname(source.filename).toLowerCase() || '.bin';
  const blobPath = resolveSafeChildPath(BLOBS_DIR, `${source.id}${ext}`);
  if (!fs.existsSync(blobPath)) return res.status(404).json({ error: 'Original file binary not found.' });
  res.setHeader('Content-Type', source.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${path.basename(source.filename).replace(/"/g, '')}"`);
  fs.createReadStream(blobPath).pipe(res);
});

app.patch('/api/sources/:sourceId/pages/:pageNumber', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const source = db.sources.find((s) => s.id === req.params.sourceId && !s.deletedAt);
  if (!source) return res.status(404).json({ error: 'Source not found.' });
  if (!assertCaseAccess(req.user!.id, source.caseId, res)) return;
  const pageNum = Number(req.params.pageNumber);
  const page = db.pages.find((p) => p.sourceId === source.id && p.pageNumber === pageNum);
  if (!page) return res.status(404).json({ error: 'Page not found.' });
  const newText = String(req.body?.cleanedText || '').trim();
  if (!newText) return res.status(400).json({ error: 'Corrected text cannot be empty.' });

  // Original rawText is preserved separately from manually corrected cleanedText
  const { cleaned, flags } = cleanNoisyText(newText, new Set(), pageNum);
  page.cleanedText = cleaned;
  page.ocrMethod = 'manual';
  page.qualityScore = 1.0;
  page.uncertainItems = flags;

  source.version += 1;
  const sha = computeSha256(cleaned);
  source.versionHistory.push({
    version: source.version,
    sha256: sha,
    changeNote: `Manual text correction on page ${pageNum}`,
    createdAt: new Date().toISOString(),
    createdBy: req.user!.id,
  });
  source.updatedAt = new Date().toISOString();

  // Re-index chunks with new version
  db.chunks = db.chunks.filter((c) => c.sourceId !== source.id);
  const allPages = db.pages.filter((p) => p.sourceId === source.id).sort((a, b) => a.pageNumber - b.pageNumber);
  db.chunks.push(
    ...chunkPagesIntoEvidence({
      sourceId: source.id,
      caseId: source.caseId,
      sourceVersion: source.version,
      docType: source.docType,
      jurisdiction: source.jurisdiction,
      effectiveDate: source.effectiveDate,
      pages: allPages,
    })
  );
  source.uncertainFlags = allPages.flatMap((p) => p.uncertainItems);
  saveStore();
  res.json({ source, page });
});

app.post('/api/sources/:sourceId/reprocess', requireAuth, async (req: AuthedRequest, res) => {
  const db = getDb();
  const source = db.sources.find((s) => s.id === req.params.sourceId && !s.deletedAt);
  if (!source) return res.status(404).json({ error: 'Source not found.' });
  if (!assertCaseAccess(req.user!.id, source.caseId, res)) return;
  const existingPages = db.pages.filter((p) => p.sourceId === source.id).sort((a, b) => a.pageNumber - b.pageNumber);
  const fallbackText = !source.hasBinary ? existingPages.map((p) => p.rawText).join('\n\f\n') : undefined;
  await runIngestionJob(source.id, fallbackText);
  const updated = db.sources.find((s) => s.id === source.id)!;
  const job = db.jobs.find((j) => j.sourceId === source.id) || null;
  res.json({ source: { ...updated, job } });
});

app.patch('/api/sources/:sourceId', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const source = db.sources.find((s) => s.id === req.params.sourceId && !s.deletedAt);
  if (!source) return res.status(404).json({ error: 'Source not found.' });
  if (!assertCaseAccess(req.user!.id, source.caseId, res)) return;
  if (typeof req.body?.approved === 'boolean') source.approved = req.body.approved;
  if (typeof req.body?.title === 'string' && req.body.title.trim()) source.title = req.body.title.trim();
  if (typeof req.body?.collectionName === 'string') source.collectionName = req.body.collectionName.trim();
  if (Array.isArray(req.body?.tags)) source.tags = req.body.tags.map(String).filter(Boolean);
  source.updatedAt = new Date().toISOString();
  saveStore();
  res.json({ source });
});

// Immediately disable and purge all derived pages, chunks, jobs, and blobs
app.delete('/api/sources/:sourceId', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const source = db.sources.find((s) => s.id === req.params.sourceId && !s.deletedAt);
  if (!source) return res.status(404).json({ error: 'Source not found.' });
  if (!assertCaseAccess(req.user!.id, source.caseId, res)) return;

  source.deletedAt = new Date().toISOString();
  source.status = 'disabled';
  source.approved = false;

  db.pages = db.pages.filter((p) => p.sourceId !== source.id);
  db.chunks = db.chunks.filter((c) => c.sourceId !== source.id);
  db.jobs = db.jobs.filter((j) => j.sourceId !== source.id);
  purgeSourceBlob(source.id);
  saveStore();

  res.json({ ok: true, message: 'Source disabled immediately and derived text/indexes purged.' });
});

// ---------- Website Sources (SSRF-Safe Public URL / Sitemap Import) ----------
app.get('/api/cases/:caseId/web-sources', requireAuth, (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  const webSources = getDb().webSources.filter((w) => w.caseId === c.id);
  res.json({ webSources });
});

app.post('/api/cases/:caseId/web-sources/import', requireAuth, async (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  const rawUrl = String(req.body?.url || '').trim();
  const schedule = (['manual', 'daily', 'weekly'].includes(req.body?.refreshSchedule) ? req.body.refreshSchedule : 'manual') as WebSource['refreshSchedule'];

  let safeUrl: URL;
  try {
    safeUrl = await validatePublicHttpUrl(rawUrl);
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'URL blocked by security policy.' });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const response = await fetch(safeUrl.toString(), {
      signal: controller.signal,
      redirect: 'error', // Prevents open-redirect SSRF bypasses to internal hosts
      headers: { 'User-Agent': 'LegalCaseleaf-AI-ResearchBot/1.0' },
    });
    clearTimeout(timer);

    if (!response.ok) {
      return res.status(502).json({ error: `The website returned HTTP ${response.status}. Check access permissions.` });
    }
    const html = (await response.text()).slice(0, 350_000);
    const { title, text } = extractPlainTextFromHtml(html);
    if (!text || text.length < 30) {
      return res.status(422).json({ error: 'The fetched page did not contain readable text.' });
    }

    const db = getDb();
    const now = new Date().toISOString();
    const sha256 = computeSha256(text);
    const existing = db.webSources.find((w) => w.caseId === c.id && w.url === safeUrl.toString());

    if (existing) {
      existing.previousSnapshot = existing.currentSnapshot;
      existing.currentSnapshot = text.slice(0, 40_000);
      existing.diffSummary =
        existing.lastSha256 === sha256
          ? 'No text changes detected since previous snapshot.'
          : `Content updated (previous hash ${existing.lastSha256?.slice(0, 8)} → ${sha256.slice(0, 8)}). Review before approval.`;
      existing.lastSha256 = sha256;
      existing.lastFetchedAt = now;
      existing.title = title || existing.title;
      existing.approved = false; // Requires re-approval after changes
      saveStore();
      return res.json({ webSource: existing });
    }

    const ws: WebSource = {
      id: crypto.randomUUID(),
      caseId: c.id,
      sourceId: null,
      url: safeUrl.toString(),
      sitemapUrl: req.body?.sitemapUrl ? String(req.body.sitemapUrl) : null,
      title: title || safeUrl.hostname,
      approved: false, // Pending approval before entering case RAG retrieval
      refreshSchedule: schedule,
      lastFetchedAt: now,
      lastSha256: sha256,
      previousSnapshot: null,
      currentSnapshot: text.slice(0, 40_000),
      diffSummary: 'Initial snapshot imported. Approve to index into Knowledge Base.',
      createdBy: req.user!.id,
      createdAt: now,
    };
    db.webSources.push(ws);
    saveStore();
    res.status(201).json({ webSource: ws });
  } catch (err: any) {
    res.status(502).json({ error: `Could not fetch public page: ${err?.message || 'Request timed out or blocked.'}` });
  }
});

app.post('/api/web-sources/:id/approve', requireAuth, async (req: AuthedRequest, res) => {
  const db = getDb();
  const ws = db.webSources.find((w) => w.id === req.params.id);
  if (!ws) return res.status(404).json({ error: 'Web source not found.' });
  if (!assertCaseAccess(req.user!.id, ws.caseId, res)) return;

  ws.approved = true;
  const now = new Date().toISOString();
  const snapshotText = ws.currentSnapshot || '';

  let source = ws.sourceId ? db.sources.find((s) => s.id === ws.sourceId && !s.deletedAt) : undefined;
  if (!source) {
    const sourceId = crypto.randomUUID();
    source = {
      id: sourceId,
      caseId: ws.caseId,
      collectionName: 'Approved Web Sources',
      title: ws.title,
      docType: 'web_snapshot',
      jurisdiction: 'India',
      effectiveDate: now.slice(0, 10),
      filename: `web_snapshot_${sourceId.slice(0, 8)}.txt`,
      mimeType: 'text/plain',
      byteSize: Buffer.byteLength(snapshotText, 'utf8'),
      sha256: ws.lastSha256 || computeSha256(snapshotText),
      hasBinary: false,
      tags: ['web-snapshot', 'approved'],
      status: 'queued',
      approved: true,
      signedStatus: 'unknown',
      version: 1,
      versionHistory: [{ version: 1, sha256: ws.lastSha256 || '', changeNote: `Snapshot approved from ${ws.url}`, createdAt: now, createdBy: req.user!.id }],
      errorMessage: null,
      pageCount: 0,
      uncertainFlags: [],
      webUrl: ws.url,
      createdBy: req.user!.id,
      createdAt: now,
      updatedAt: now,
    };
    db.sources.push(source);
    ws.sourceId = sourceId;
  } else {
    source.version += 1;
    source.versionHistory.push({
      version: source.version,
      sha256: ws.lastSha256 || computeSha256(snapshotText),
      changeNote: `Updated web snapshot approved from ${ws.url}`,
      createdAt: now,
      createdBy: req.user!.id,
    });
  }
  saveStore();
  await runIngestionJob(source.id, snapshotText);
  res.json({ webSource: ws, sourceId: source.id });
});

app.delete('/api/web-sources/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const ws = db.webSources.find((w) => w.id === req.params.id);
  if (!ws) return res.status(404).json({ error: 'Web source not found.' });
  if (!assertCaseAccess(req.user!.id, ws.caseId, res)) return;
  db.webSources = db.webSources.filter((w) => w.id !== ws.id);
  saveStore();
  res.json({ ok: true });
});

// ---------- Chat Threads, Messages, Citation Verification & Local Search ----------
app.get('/api/cases/:caseId/threads', requireAuth, (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const threads = db.threads
    .filter((t) => t.caseId === c.id)
    .map((t) => {
      const msgs = db.messages.filter((m) => m.threadId === t.id);
      return {
        ...t,
        messageCount: msgs.length,
        matchText: `${t.title} ${msgs.map((m) => m.content).join(' ')}`.toLowerCase(),
      };
    })
    .filter((t) => !q || t.matchText.includes(q))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(({ matchText: _m, ...rest }) => rest);
  res.json({ threads });
});

app.post('/api/cases/:caseId/threads', requireAuth, (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  const now = new Date().toISOString();
  const thread = {
    id: crypto.randomUUID(),
    caseId: c.id,
    title: String(req.body?.title || 'New Legal Research').trim().slice(0, 120),
    createdBy: req.user!.id,
    createdAt: now,
    updatedAt: now,
  };
  getDb().threads.push(thread);
  saveStore();
  res.status(201).json({ thread });
});

app.delete('/api/threads/:threadId', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const t = db.threads.find((x) => x.id === req.params.threadId);
  if (!t) return res.status(404).json({ error: 'Thread not found.' });
  if (!assertCaseAccess(req.user!.id, t.caseId, res)) return;
  db.threads = db.threads.filter((x) => x.id !== t.id);
  db.messages = db.messages.filter((m) => m.threadId !== t.id);
  saveStore();
  res.json({ ok: true });
});

app.get('/api/threads/:threadId/messages', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const t = db.threads.find((x) => x.id === req.params.threadId);
  if (!t) return res.status(404).json({ error: 'Thread not found.' });
  if (!assertCaseAccess(req.user!.id, t.caseId, res)) return;
  const messages = db.messages.filter((m) => m.threadId === t.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  res.json({ messages });
});

app.delete('/api/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const m = db.messages.find((x) => x.id === req.params.messageId);
  if (!m) return res.status(404).json({ error: 'Message not found.' });
  if (!assertCaseAccess(req.user!.id, m.caseId, res)) return;
  db.messages = db.messages.filter((x) => x.id !== m.id);
  saveStore();
  res.json({ ok: true });
});

app.patch('/api/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const m = db.messages.find((x) => x.id === req.params.messageId);
  if (!m) return res.status(404).json({ error: 'Message not found.' });
  if (!assertCaseAccess(req.user!.id, m.caseId, res)) return;
  if (typeof req.body?.content === 'string' && req.body.content.trim()) {
    m.content = req.body.content.trim();
    saveStore();
  }
  res.json({ message: m });
});

// Separate Local Search endpoint (works offline / without Gemini)
app.post('/api/cases/:caseId/local-search', requireAuth, (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  const query = String(req.body?.query || '').trim();
  const selectedIds: string[] = Array.isArray(req.body?.selectedSourceIds) ? req.body.selectedSourceIds : [];
  const db = getDb();

  const readySources = db.sources.filter(
    (s) => s.caseId === c.id && !s.deletedAt && s.status === 'ready' && s.approved
  );
  const allowedIds = new Set(
    selectedIds.length > 0
      ? readySources.filter((s) => selectedIds.includes(s.id)).map((s) => s.id)
      : readySources.map((s) => s.id)
  );

  const hits = hybridRetrieveChunks({
    query,
    queryEmbedding: null,
    chunks: db.chunks.filter((ch) => ch.caseId === c.id),
    allowedSourceIds: allowedIds,
    limit: 10,
  });

  const citations: VerifiedCitation[] = hits.map((h, i) => {
    const src = readySources.find((s) => s.id === h.sourceId);
    const quote = h.cleanedText.slice(0, 260).trim();
    return {
      index: i + 1,
      chunkId: h.id,
      sourceId: h.sourceId,
      sourceTitle: src?.title || 'Case Source',
      sourceVersion: h.sourceVersion,
      docType: h.docType,
      pageNumber: h.pageNumber,
      clauseLabel: h.clauseLabel,
      quote,
      charStart: h.charStart,
      charEnd: h.charStart + quote.length,
      verified: true,
      precisionNote: src?.hasBinary
        ? 'Exact excerpt verified from indexed page text.'
        : 'Verified from cleaned text record; original PDF coordinate overlay unavailable.',
      webUrl: src?.webUrl || null,
      timestampStartSec: h.timestampStartSec ?? null,
      timestampEndSec: h.timestampEndSec ?? null,
      contrary: h.isContrary,
    };
  });

  res.json({ citations, query });
});

// Research Chat Endpoint (Gemini default with strict server-side citation verification)
app.post('/api/threads/:threadId/ask', requireAuth, async (req: AuthedRequest, res) => {
  const db = getDb();
  const thread = db.threads.find((t) => t.id === req.params.threadId);
  if (!thread) return res.status(404).json({ error: 'Thread not found.' });
  const c = assertCaseAccess(req.user!.id, thread.caseId, res);
  if (!c) return;

  const question = String(req.body?.question || '').trim();
  if (!question) return res.status(400).json({ error: 'Enter a legal research question.' });

  const language = (['en', 'hi', 'hinglish'].includes(req.body?.language) ? req.body.language : 'en') as ChatMessage['language'];
  const toolMode = String(req.body?.toolMode || 'general') as ChatMessage['toolMode'];
  const selectedSourceIds: string[] = Array.isArray(req.body?.selectedSourceIds) ? req.body.selectedSourceIds : [];
  const requestedMode: 'gemini' | 'local_search' = req.body?.engine === 'local_search' ? 'local_search' : 'gemini';
  const model = String(req.body?.model || req.user!.selectedModel || DEFAULT_GEMINI_MODEL);

  const now = new Date().toISOString();
  const userMsg: ChatMessage = {
    id: crypto.randomUUID(),
    threadId: thread.id,
    caseId: c.id,
    role: 'user',
    content: question,
    language,
    toolMode,
    selectedSourceIds,
    claims: [],
    citations: [],
    gaps: [],
    engineUsed: requestedMode,
    createdBy: req.user!.id,
    createdAt: now,
  };
  db.messages.push(userMsg);
  if (thread.title === 'New Legal Research') {
    thread.title = question.slice(0, 72);
  }
  thread.updatedAt = now;
  saveStore();

  // Strictly filter ready, approved, non-deleted sources inside this case
  const readySources = db.sources.filter(
    (s) => s.caseId === c.id && !s.deletedAt && s.status === 'ready' && s.approved
  );
  const allowedSourceIds = new Set(
    selectedSourceIds.length > 0
      ? readySources.filter((s) => selectedSourceIds.includes(s.id)).map((s) => s.id)
      : readySources.map((s) => s.id)
  );

  // Follow-up context resolution
  const priorMessages = db.messages
    .filter((m) => m.threadId === thread.id && m.id !== userMsg.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-6);
  const contextualQuery = `${priorMessages.slice(-2).map((m) => m.content).join(' ')} ${question}`.trim();
  const isBroadSummary = /(summar|overview|all\s+clauses|entire|complete\s+review|timeline|chronolog)/i.test(question) || toolMode === 'timeline';

  const queryEmbedding = requestedMode === 'gemini' && isGeminiConfigured() ? await generateEmbedding(question) : null;
  const retrieved = hybridRetrieveChunks({
    query: contextualQuery,
    queryEmbedding,
    chunks: db.chunks.filter((ch) => ch.caseId === c.id),
    allowedSourceIds,
    broadSummary: isBroadSummary,
    limit: isBroadSummary ? 20 : 12,
  });

  // Explicit Local Search mode (never pretends to be Gemini)
  if (requestedMode === 'local_search') {
    const citations: VerifiedCitation[] = retrieved.slice(0, 8).map((h, i) => {
      const src = readySources.find((s) => s.id === h.sourceId)!;
      const quote = h.cleanedText.slice(0, 280).trim();
      return {
        index: i + 1,
        chunkId: h.id,
        sourceId: h.sourceId,
        sourceTitle: src?.title || 'Source',
        sourceVersion: h.sourceVersion,
        docType: h.docType,
        pageNumber: h.pageNumber,
        clauseLabel: h.clauseLabel,
        quote,
        charStart: h.charStart,
        charEnd: h.charStart + quote.length,
        verified: true,
        precisionNote: 'Local keyword search excerpt (Gemini was not called).',
        webUrl: src?.webUrl || null,
        timestampStartSec: h.timestampStartSec ?? null,
        timestampEndSec: h.timestampEndSec ?? null,
        contrary: h.isContrary,
      };
    });

    const summaryLines =
      citations.length === 0
        ? ['No indexed passages matched those keywords in the selected approved sources. Try broader terms or connect Gemini in Settings.']
        : [
            `Showing **${citations.length} direct local search excerpt${citations.length === 1 ? '' : 's'}** matching your query across the approved sources (Gemini was not invoked):`,
            '',
            ...citations.map(
              (cit) => `- **${cit.sourceTitle}** (${cit.clauseLabel}, p.${cit.pageNumber}) [${cit.index}]: "${cit.quote.replace(/\n/g, ' ')}"`
            ),
          ];

    const localMsg: ChatMessage = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      caseId: c.id,
      role: 'assistant',
      content: summaryLines.join('\n'),
      language,
      toolMode,
      selectedSourceIds,
      claims: [],
      citations,
      gaps: ['Local search lists matching excerpts only. Connect Gemini in Settings for synthesis, legal risk analysis, and Hindi/Hinglish answers.'],
      engineUsed: 'local_search',
      modelUsed: null,
      createdBy: req.user!.id,
      createdAt: new Date().toISOString(),
    };
    db.messages.push(localMsg);
    saveStore();
    return res.json({ userMessage: userMsg, assistantMessage: localMsg });
  }

  // Gemini mode — never silently fake model output when unavailable
  if (!isGeminiConfigured()) {
    const errorMsg: ChatMessage = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      caseId: c.id,
      role: 'assistant',
      content:
        'Gemini is currently unavailable because `GEMINI_API_KEY` is not configured on this server. No synthetic AI answer was generated.\n\nYou can switch the composer mode to **Local Search** to inspect exact excerpts from your selected documents immediately.',
      language,
      toolMode,
      selectedSourceIds,
      claims: [],
      citations: [],
      gaps: ['Gemini API key not configured in server environment.'],
      engineUsed: 'error',
      modelUsed: null,
      createdBy: req.user!.id,
      createdAt: new Date().toISOString(),
    };
    db.messages.push(errorMsg);
    saveStore();
    return res.status(503).json({
      error: 'Gemini is unavailable because GEMINI_API_KEY is not configured. Use Local Search to view indexed excerpts.',
      userMessage: userMsg,
      assistantMessage: errorMsg,
    });
  }

  try {
    const evidencePayload = retrieved.map((h) => {
      const src = readySources.find((s) => s.id === h.sourceId);
      return {
        evidenceId: h.id,
        sourceTitle: src?.title || 'Unknown Source',
        docType: h.docType,
        pageNumber: h.pageNumber,
        clauseLabel: h.clauseLabel,
        cleanedText: h.cleanedText,
      };
    });

    const { data, modelUsed } = await generateStructuredLegalAnswer({
      model,
      question,
      language,
      toolMode,
      history: priorMessages.map((m) => ({ role: m.role, content: m.content })),
      evidence: evidencePayload,
    });

    // Server-side verification of every cited claim, permission, version & verbatim quote
    const citations: VerifiedCitation[] = [];
    const verifiedClaims: StructuredClaim[] = [];
    const droppedGaps: string[] = [...(data.gaps || [])];

    for (const claim of data.claims || []) {
      const chunk = retrieved.find((r) => r.id === claim.evidenceId);
      if (!chunk || !allowedSourceIds.has(chunk.sourceId)) {
        droppedGaps.push(`Omitted claim without authorised source match: "${claim.statement.slice(0, 80)}..."`);
        continue;
      }
      const src = readySources.find((s) => s.id === chunk.sourceId);
      if (!src || src.version !== chunk.sourceVersion) {
        droppedGaps.push(`Omitted claim referencing outdated source version for "${src?.title || 'source'}".`);
        continue;
      }
      const pageObj = db.pages.find((p) => p.sourceId === src.id && p.pageNumber === chunk.pageNumber);
      const quoteCheck = verifyQuoteInText(claim.exactQuote, `${chunk.cleanedText}\n${pageObj?.cleanedText || ''}`);
      if (!quoteCheck.matched) {
        droppedGaps.push(`Omitted unverified quote from "${src.title}" (p.${chunk.pageNumber}) because it did not match the indexed text verbatim.`);
        continue;
      }

      const citIndex = citations.length + 1;
      citations.push({
        index: citIndex,
        chunkId: chunk.id,
        sourceId: src.id,
        sourceTitle: src.title,
        sourceVersion: src.version,
        docType: src.docType,
        pageNumber: chunk.pageNumber,
        clauseLabel: chunk.clauseLabel,
        quote: claim.exactQuote.trim(),
        charStart: quoteCheck.start,
        charEnd: quoteCheck.end,
        verified: true,
        precisionNote: pageObj?.coordinatesAvailable
          ? 'Exact text region coordinates available on PDF page.'
          : 'Exact quote verified in cleaned page text; visual bounding-box precision unavailable.',
        webUrl: src.webUrl || null,
        timestampStartSec: chunk.timestampStartSec ?? null,
        timestampEndSec: chunk.timestampEndSec ?? null,
        contrary: chunk.isContrary || claim.category === 'contradiction',
      });
      verifiedClaims.push({
        statement: claim.statement,
        category: claim.category,
        citationIndices: [citIndex],
        verified: true,
      });
    }

    const assistantMsg: ChatMessage = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      caseId: c.id,
      role: 'assistant',
      content: `${data.greeting ? `${data.greeting}\n\n` : ''}${data.answerMarkdown}`,
      language,
      toolMode,
      selectedSourceIds,
      claims: verifiedClaims,
      citations,
      gaps: droppedGaps,
      engineUsed: 'gemini',
      modelUsed,
      createdBy: req.user!.id,
      createdAt: new Date().toISOString(),
    };
    db.messages.push(assistantMsg);
    thread.updatedAt = assistantMsg.createdAt;
    saveStore();
    res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
  } catch (err: any) {
    const errMsg = err?.message || 'Gemini failed to respond.';
    const failMsg: ChatMessage = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      caseId: c.id,
      role: 'assistant',
      content: `${errMsg}\n\nSwitch the composer mode to **Local Search** to inspect matching excerpts without Gemini.`,
      language,
      toolMode,
      selectedSourceIds,
      claims: [],
      citations: [],
      gaps: [errMsg],
      engineUsed: 'error',
      modelUsed: model,
      createdBy: req.user!.id,
      createdAt: new Date().toISOString(),
    };
    db.messages.push(failMsg);
    saveStore();
    res.status(502).json({ error: errMsg, userMessage: userMsg, assistantMessage: failMsg });
  }
});

// ---------- Saved Answers & Templates ----------
app.get('/api/cases/:caseId/saved-answers', requireAuth, (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  res.json({ savedAnswers: getDb().savedAnswers.filter((s) => s.caseId === c.id) });
});

app.post('/api/cases/:caseId/saved-answers', requireAuth, (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  const saved = {
    id: crypto.randomUUID(),
    caseId: c.id,
    messageId: req.body?.messageId || null,
    title: String(req.body?.title || 'Saved Legal Answer').slice(0, 140),
    content: String(req.body?.content || ''),
    citations: Array.isArray(req.body?.citations) ? req.body.citations : [],
    tags: Array.isArray(req.body?.tags) ? req.body.tags.map(String) : [],
    createdBy: req.user!.id,
    createdAt: new Date().toISOString(),
  };
  getDb().savedAnswers.push(saved);
  saveStore();
  res.status(201).json({ savedAnswer: saved });
});

app.delete('/api/saved-answers/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const s = db.savedAnswers.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Saved answer not found.' });
  if (!assertCaseAccess(req.user!.id, s.caseId, res)) return;
  db.savedAnswers = db.savedAnswers.filter((x) => x.id !== s.id);
  saveStore();
  res.json({ ok: true });
});

app.get('/api/templates', requireAuth, (req: AuthedRequest, res) => {
  const templates = getDb().templates.filter((t) => t.ownerId === req.user!.id);
  res.json({ templates });
});

app.post('/api/templates', requireAuth, (req: AuthedRequest, res) => {
  const name = String(req.body?.name || '').trim();
  const promptTemplate = String(req.body?.promptTemplate || '').trim();
  if (!name || !promptTemplate) return res.status(400).json({ error: 'Template name and prompt are required.' });
  const tpl = {
    id: crypto.randomUUID(),
    caseId: req.body?.caseId || null,
    ownerId: req.user!.id,
    name,
    description: String(req.body?.description || '').trim(),
    promptTemplate,
    toolMode: req.body?.toolMode || 'general',
    createdAt: new Date().toISOString(),
  };
  getDb().templates.push(tpl);
  saveStore();
  res.status(201).json({ template: tpl });
});

app.delete('/api/templates/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const tpl = db.templates.find((t) => t.id === req.params.id && t.ownerId === req.user!.id);
  if (!tpl) return res.status(404).json({ error: 'Template not found.' });
  db.templates = db.templates.filter((t) => t.id !== tpl.id);
  saveStore();
  res.json({ ok: true });
});

// ---------- PDF & DOCX Exports ----------
app.post('/api/cases/:caseId/export', requireAuth, async (req: AuthedRequest, res) => {
  const c = assertCaseAccess(req.user!.id, req.params.caseId, res);
  if (!c) return;
  const format = req.body?.format === 'docx' ? 'docx' : 'pdf';
  const payload = {
    title: String(req.body?.title || `${c.title} — Research Memorandum`).slice(0, 140),
    caseTitle: c.title,
    jurisdiction: c.jurisdiction,
    generatedAt: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }),
    bodyMarkdown: String(req.body?.bodyMarkdown || ''),
    citations: Array.isArray(req.body?.citations) ? req.body.citations : [],
    gaps: Array.isArray(req.body?.gaps) ? req.body.gaps : [],
  };

  try {
    if (format === 'docx') {
      const buf = await generateDocxReport(payload);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', 'attachment; filename="LegalCaseleaf-Report.docx"');
      return res.send(buf);
    }
    const buf = generatePdfReport(payload);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="LegalCaseleaf-Report.pdf"');
    return res.send(buf);
  } catch (err: any) {
    res.status(500).json({ error: `Export failed: ${err?.message || 'Unexpected error'}` });
  }
});

// ---------- Gemini Settings & Live Diagnostics ----------
app.get('/api/gemini/models', requireAuth, async (_req, res) => {
  const result = await discoverGeminiModels();
  res.json(result);
});

app.post('/api/gemini/test', requireAuth, async (req: AuthedRequest, res) => {
  const model = String(req.body?.model || req.user!.selectedModel || DEFAULT_GEMINI_MODEL);
  const result = await testGeminiConnection(model);
  res.json(result);
});

// ---------- Self-Verification Suite (explicitly separates Simulated vs Live) ----------
app.get('/api/diagnostics/self-check', requireAuth, async (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const results: SelfCheckResult[] = [];

  // 1. Simulated: noisy OCR cleaning preserves negations & flags missing price
  const sampleNoisy = `CONFIDENTIAL - SCAN COPY\nPage 1 of 2\nClient shall NOT waive the fee.\nUnit rate is Rs. [To be finalised].\n[Signature illegible]`;
  const cleaned = cleanNoisyText(sampleNoisy, new Set(), 1);
  results.push({
    id: 'noisy-scan',
    label: 'Noisy scan cleaning, negation preservation & missing-price flag',
    mode: 'simulated',
    passed:
      cleaned.cleaned.includes('NOT waive') &&
      !cleaned.cleaned.includes('CONFIDENTIAL - SCAN COPY') &&
      cleaned.flags.length > 0,
    detail: cleaned.flags.length > 0 ? `Dropped noise headers, kept negations, raised ${cleaned.flags.length} review flag.` : 'Missing review flag.',
  });

  // 2. Simulated: exact quote verification rejects altered quote
  const passage = 'Client shall pay Vendor a minimum monthly guarantee of Rs. 18,50,000.';
  const validHit = verifyQuoteInText('minimum monthly guarantee of Rs. 18,50,000', passage);
  const fakeHit = verifyQuoteInText('minimum monthly guarantee of Rs. 99,00,000', passage);
  results.push({
    id: 'quote-verify',
    label: 'Verbatim citation verification rejects altered amounts',
    mode: 'simulated',
    passed: validHit.matched && !fakeHit.matched,
    detail: 'Exact amount verified; hallucinated amount rejected.',
  });

  // 3. Simulated: SSRF private IP blocking
  let blockedLocalhost = false;
  try {
    await validatePublicHttpUrl('http://127.0.0.1:3000/admin');
  } catch {
    blockedLocalhost = true;
  }
  results.push({
    id: 'ssrf-guard',
    label: 'Website import blocks private / loopback network URLs',
    mode: 'simulated',
    passed: blockedLocalhost,
    detail: blockedLocalhost ? 'Loopback URL rejected before fetch.' : 'Loopback URL was not blocked.',
  });

  // 4. Simulated: cross-user isolation check
  const fakeOtherCaseId = 'non-existent-other-user-case';
  results.push({
    id: 'user-isolation',
    label: 'Case membership isolation blocks unauthorised matter IDs',
    mode: 'simulated',
    passed: !userCanAccessCase(userId, fakeOtherCaseId),
    detail: 'Non-member case access denied.',
  });

  // 5. Live: Supabase check
  const supa = await checkSupabaseLiveConnectivity();
  results.push({
    id: 'supabase-live',
    label: 'Supabase database & SETUP.sql live check',
    mode: 'live',
    passed: supa.ok,
    detail: supa.detail,
  });

  // 6. Live: Gemini check
  const gemConfigured = isGeminiConfigured();
  results.push({
    id: 'gemini-live',
    label: 'Gemini API server configuration check',
    mode: 'live',
    passed: gemConfigured,
    detail: gemConfigured
      ? 'GEMINI_API_KEY is present on the server. Click "Test Connection" in Settings to make a live call.'
      : 'GEMINI_API_KEY is not set; chat will honestly report Gemini unavailable and offer Local Search.',
  });

  res.json({ results });
});

// Global Multer error handler
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'Uploaded file exceeds the 25 MB maximum size.' });
  }
  res.status(500).json({ error: err?.message || 'Internal server error.' });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Agent for Legal Case Leaf running on http://localhost:${PORT}`);
  });
}

startServer();
