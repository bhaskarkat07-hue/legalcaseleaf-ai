import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type {
  ChatMessage,
  ChatThread,
  EvidenceChunk,
  IngestionJob,
  LanguageMode,
  LegalCase,
  LegalSource,
  ResearchTemplate,
  SavedAnswer,
  SourcePage,
  UserProfile,
  WebSource,
} from '../src/types';
import { BLOBS_DIR, DATA_DIR, DEFAULT_GEMINI_MODEL } from './config';
import { chunkPagesIntoEvidence, cleanNoisyText, detectSignedStatus } from './documentPipeline';
import { computeSha256, hashPassword } from './security';

interface StoredUser extends UserProfile {
  passwordHash: string;
}

interface WorkspaceDB {
  users: StoredUser[];
  cases: LegalCase[];
  sources: LegalSource[];
  pages: SourcePage[];
  chunks: EvidenceChunk[];
  jobs: IngestionJob[];
  threads: ChatThread[];
  messages: ChatMessage[];
  savedAnswers: SavedAnswer[];
  webSources: WebSource[];
  templates: ResearchTemplate[];
}

const DB_FILE = path.join(DATA_DIR, 'workspace.json');

let db: WorkspaceDB = {
  users: [],
  cases: [],
  sources: [],
  pages: [],
  chunks: [],
  jobs: [],
  threads: [],
  messages: [],
  savedAnswers: [],
  webSources: [],
  templates: [],
};

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(BLOBS_DIR)) fs.mkdirSync(BLOBS_DIR, { recursive: true });
}

export function loadStore() {
  ensureDirs();
  if (fs.existsSync(DB_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      db = {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        cases: Array.isArray(parsed.cases) ? parsed.cases : [],
        sources: Array.isArray(parsed.sources) ? parsed.sources : [],
        pages: Array.isArray(parsed.pages) ? parsed.pages : [],
        chunks: Array.isArray(parsed.chunks) ? parsed.chunks : [],
        jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
        threads: Array.isArray(parsed.threads) ? parsed.threads : [],
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
        savedAnswers: Array.isArray(parsed.savedAnswers) ? parsed.savedAnswers : [],
        webSources: Array.isArray(parsed.webSources) ? parsed.webSources : [],
        templates: Array.isArray(parsed.templates) ? parsed.templates : [],
      };
      return;
    } catch {
      // Fall back to fresh empty store if corrupted
    }
  }
  saveStore();
}

export function saveStore() {
  ensureDirs();
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

export function getDb(): WorkspaceDB {
  return db;
}

export function stripUser(u: StoredUser): UserProfile {
  const { passwordHash: _ignored, ...safe } = u;
  return safe;
}

export function findUserByEmail(email: string): StoredUser | undefined {
  return db.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
}

export function findUserById(id: string): StoredUser | undefined {
  return db.users.find((u) => u.id === id);
}

export function createLocalUser(params: {
  email: string;
  password: string;
  fullName: string;
  roleLabel?: string;
}): UserProfile {
  const existing = findUserByEmail(params.email);
  if (existing) throw new Error('An account with this email already exists.');
  const user: StoredUser = {
    id: crypto.randomUUID(),
    email: params.email.trim().toLowerCase(),
    fullName: params.fullName.trim() || params.email.split('@')[0],
    roleLabel: params.roleLabel || 'Advocate / Law Student',
    preferredLanguage: 'en',
    selectedModel: DEFAULT_GEMINI_MODEL,
    authMode: 'local',
    emailConfirmed: true,
    passwordHash: hashPassword(params.password),
  };
  db.users.push(user);
  seedSampleCaseForUser(user.id);
  saveStore();
  return stripUser(user);
}

export function ensureExternalUser(profile: {
  id: string;
  email: string;
  fullName: string;
  emailConfirmed: boolean;
  authMode: 'supabase' | 'local';
}): UserProfile {
  let existing = db.users.find((u) => u.id === profile.id);
  if (!existing) {
    existing = {
      id: profile.id,
      email: profile.email,
      fullName: profile.fullName,
      roleLabel: 'Advocate / Law Student',
      preferredLanguage: 'en',
      selectedModel: DEFAULT_GEMINI_MODEL,
      authMode: profile.authMode,
      emailConfirmed: profile.emailConfirmed,
      passwordHash: '',
    };
    db.users.push(existing);
    seedSampleCaseForUser(existing.id);
    saveStore();
  }
  return stripUser(existing);
}

export function updateUserPreferences(
  userId: string,
  patch: Partial<{ fullName: string; roleLabel: string; preferredLanguage: LanguageMode; selectedModel: string }>
): UserProfile | null {
  const user = db.users.find((u) => u.id === userId);
  if (!user) return null;
  if (typeof patch.fullName === 'string' && patch.fullName.trim()) user.fullName = patch.fullName.trim();
  if (typeof patch.roleLabel === 'string') user.roleLabel = patch.roleLabel.trim();
  if (patch.preferredLanguage && ['en', 'hi', 'hinglish'].includes(patch.preferredLanguage)) {
    user.preferredLanguage = patch.preferredLanguage;
  }
  if (typeof patch.selectedModel === 'string' && patch.selectedModel.trim()) {
    user.selectedModel = patch.selectedModel.trim();
  }
  saveStore();
  return stripUser(user);
}

export function userCanAccessCase(userId: string, caseId: string): boolean {
  const c = db.cases.find((item) => item.id === caseId);
  if (!c) return false;
  return c.ownerId === userId || c.memberIds.includes(userId);
}

export function seedSampleCaseForUser(userId: string) {
  const alreadyHasSample = db.cases.some((c) => c.ownerId === userId && c.isSample);
  if (alreadyHasSample) return;

  const now = new Date().toISOString();
  const caseId = crypto.randomUUID();

  const sampleCase: LegalCase = {
    id: caseId,
    title: 'Mehta Cold Chain Pvt. Ltd. v. Deccan Freight LLP',
    matterNumber: 'ARB-DEL-2026-041 (Fictional Sample)',
    jurisdiction: 'India — Delhi Arbitration / Commercial',
    courtOrForum: 'Sole Arbitrator, New Delhi (DIAC Rules)',
    description:
      'Fictional sample dispute illustrating contradictory evidence across an executed logistics agreement, an unsigned draft addendum with a missing unit rate, a noisy scanned legal notice, a temperature/invoice spreadsheet, and statutory notes under Indian law.',
    dateFrom: '2024-01-01',
    dateTo: '2026-12-31',
    isSample: true,
    archived: false,
    ownerId: userId,
    memberIds: [userId],
    createdAt: now,
    updatedAt: now,
  };
  db.cases.push(sampleCase);

  const docs: Array<{
    title: string;
    collectionName: string;
    docType: LegalSource['docType'];
    effectiveDate: string;
    filename: string;
    tags: string[];
    rawPages: string[];
    ocrMethod?: SourcePage['ocrMethod'];
    note?: string;
  }> = [
    {
      title: 'Master Cold-Chain Services Agreement (2024)',
      collectionName: 'Executed Contracts',
      docType: 'agreement',
      effectiveDate: '2024-04-01',
      filename: 'master_cold_chain_agreement_2024.txt',
      tags: ['contract', 'signed', 'pricing', 'arbitration'],
      rawPages: [
        `CONFIDENTIAL
MASTER COLD-CHAIN LOGISTICS SERVICES AGREEMENT
Effective Date: 01 April 2024
Parties: Mehta Cold Chain Pvt. Ltd. ("Client", Pune) and Deccan Freight Solutions LLP ("Vendor", Bengaluru).

Clause 4.2 Minimum Monthly Guarantee and Consideration
Client shall pay Vendor a minimum monthly guarantee of Rs. 18,50,000 (Rupees Eighteen Lakh Fifty Thousand only) plus applicable GST for refrigerated transport across the Pune–Delhi–Jaipur corridor. Optional urgent air-freight charters are NOT included in the monthly guarantee and require separate written purchase orders.

Clause 7.1 Temperature Compliance Obligation
Vendor shall maintain cargo chambers at 2°C to 8°C continuously during transit. Provided that temporary excursions not exceeding 20 minutes during customs or toll inspections shall not constitute a material breach.`,
        `Page 2 of 2
Clause 11.4 Termination for Convenience
Either party may terminate this Agreement without cause by giving not less than 90 (ninety) days' prior written notice. Notwithstanding the foregoing, termination during a peak harvest dispatch window (November to January) shall not take effect until active consignments are delivered.

Clause 14.2 Dispute Resolution and Governing Law
This Agreement is governed by the laws of India. Any dispute arising out of or in connection with this Agreement shall be referred to a sole arbitrator under the Arbitration and Conciliation Act, 1996. The seat and venue of arbitration shall be New Delhi.

IN WITNESS WHEREOF, both parties have duly signed and delivered this Agreement on 01 April 2024.`,
      ],
    },
    {
      title: 'Draft Addendum No. 1 — Rate Revision (Unsigned)',
      collectionName: 'Drafts & Negotiations',
      docType: 'agreement',
      effectiveDate: '2025-02-10',
      filename: 'draft_addendum_no1_unsigned.txt',
      tags: ['addendum', 'unsigned', 'missing-price', 'contradiction'],
      rawPages: [
        `DRAFT FOR DISCUSSION ONLY — PENDING SIGNATURE
PROPOSED ADDENDUM NO. 1 TO MASTER AGREEMENT DATED 01 APRIL 2024
Date: 10 February 2025 (NOT EXECUTED)

Clause 2.1 Proposed Unit Rate Adjustment
The revised per-kilometre cold-chain tariff for the Mumbai–Delhi lane is proposed at Rs. [To be finalised] per km, subject to mutual board approval. The minimum monthly guarantee target of Rs. 18,50,000 may be reduced to Rs. 15,00,000 only if monthly dispatch volume drops below 40 trips.

Clause 5.1 Proposed Shortened Notice Period
The parties propose reducing the termination notice period from 90 days to 30 days.
Status: Unsigned draft. No signature block executed by either Mehta Cold Chain Pvt. Ltd. or Deccan Freight Solutions LLP.`,
      ],
    },
    {
      title: 'Scanned Legal Notice & Reply (Noisy OCR Copy)',
      collectionName: 'Notices & Pleadings',
      docType: 'correspondence',
      effectiveDate: '2025-09-18',
      filename: 'scanned_legal_notice_reply_2025.txt',
      tags: ['scan', 'notice', 'force-majeure', 'allegation'],
      rawPages: [
        `CONFIDENTIAL - SCAN COPY
MEHTA COLD CHAIN LEGAL FILE - INTERNAL COPY
Page 1 of 2
LEGAL NOTICE ON BEHALF OF MEHTA COLD CHAIN PVT. LTD.
Date: 18 September 2025
1. Client alleges that Vendor suffered cooling failures on 14 July 2025 and 29 August 2025, spoiling pharmaceutical cargo valued at Rs. 14,25,000 (alleged loss, not yet adjudicated).
2. Client demands immediate credit note of Rs. 14,25,000 and asserts termination effective 30 days from this notice, citing Draft Addendum No. 1.
[Signature illegible]
Printed on 19/09/2025`,
        `MEHTA COLD CHAIN LEGAL FILE - INTERNAL COPY
Page 2 of 2
REPLY NOTICE ON BEHALF OF DECCAN FREIGHT SOLUTIONS LLP
Date: 02 October 2025
1. Respondent denies liability for Rs. 14,25,000 and alleges that highway flooding in Nashik district constituted Force Majeure beyond its control.
2. Respondent states that Draft Addendum No. 1 was never signed and therefore the 90-day notice period under Clause 11.4 of the executed 2024 Agreement continues to govern.
3. Respondent further notes that the unit rate on the Mumbai–Delhi lane was marked Rs. [To be finalised] and no binding invoice rate was agreed for those 3 ad-hoc trips.
Scrawled initial`,
      ],
    },
    {
      title: 'Dispatch & Invoice Variance Ledger (Q2–Q3 2025)',
      collectionName: 'Evidence Records',
      docType: 'spreadsheet',
      effectiveDate: '2025-09-30',
      filename: 'dispatch_variance_ledger_2025.csv',
      tags: ['ledger', 'temperature', 'invoices', 'contradiction'],
      rawPages: [
        `Trip_ID,Date,Corridor,Temp_Peak_C,Excursion_Minutes,Invoiced_INR,Disputed_Status
TR-204,2025-07-14,Pune-Delhi,11.4,48,385000,Alleged spoilage - Client claims credit
TR-211,2025-08-29,Pune-Jaipur,9.2,17,310000,Under 20 min toll exception threshold - Vendor disputes breach
TR-219,2025-09-05,Mumbai-Delhi,4.5,0,TBD,Rate blank - linked to unsigned Addendum No. 1`,
      ],
    },
    {
      title: 'Indian Statutory Reference Note (Student Study Brief)',
      collectionName: 'Statutes & Notes',
      docType: 'legislation',
      effectiveDate: '1996-08-22',
      filename: 'indian_contract_arbitration_note.txt',
      tags: ['legislation', 'student-notes', 'arbitration-act', 'contract-act'],
      rawPages: [
        `REFERENCE NOTE: INDIAN CONTRACT ACT, 1872 & ARBITRATION AND CONCILIATION ACT, 1996

Section 7 of the Arbitration and Conciliation Act, 1996
An arbitration agreement must be in writing and signed by the parties or contained in an exchange of letters/communications providing a record of the agreement.

Section 56 & Section 73 of the Indian Contract Act, 1872
Section 73 governs compensation for loss or damage caused by breach of contract that naturally arose in the usual course of things. Claimed damages must be proved with evidence; mere allegations in a legal notice do not establish liability. Force majeure relief depends first on express contract terms (Section 32) or strict impossibility (Section 56).`,
      ],
    },
  ];

  const sourceIds: string[] = [];

  for (const d of docs) {
    const sourceId = crypto.randomUUID();
    sourceIds.push(sourceId);
    const fullRaw = d.rawPages.join('\n\f\n');
    const repeatedHeaders = new Set(['mehta cold chain legal file - internal copy']);
    const pages: SourcePage[] = d.rawPages.map((rp, i) => {
      const { cleaned, flags, qualityScore } = cleanNoisyText(rp, repeatedHeaders, i + 1);
      return {
        id: `${sourceId}-p${i + 1}`,
        sourceId,
        pageNumber: i + 1,
        rawText: rp,
        cleanedText: cleaned,
        ocrMethod: d.ocrMethod || 'native',
        qualityScore,
        coordinatesAvailable: false,
        regionBoxes: [],
        uncertainItems: flags,
      };
    });

    const uncertainFlags = pages.flatMap((p) => p.uncertainItems);
    const sha256 = computeSha256(fullRaw);
    const source: LegalSource = {
      id: sourceId,
      caseId,
      collectionName: d.collectionName,
      title: d.title,
      docType: d.docType,
      jurisdiction: 'India',
      effectiveDate: d.effectiveDate,
      filename: d.filename,
      mimeType: d.filename.endsWith('.csv') ? 'text/csv' : 'text/plain',
      byteSize: Buffer.byteLength(fullRaw, 'utf8'),
      sha256,
      hasBinary: false,
      tags: d.tags,
      status: 'ready',
      approved: true,
      signedStatus: detectSignedStatus(fullRaw),
      version: 1,
      versionHistory: [
        {
          version: 1,
          sha256,
          changeNote: 'Initial sample evidence seeded for demonstration',
          createdAt: now,
          createdBy: userId,
        },
      ],
      errorMessage: null,
      pageCount: pages.length,
      uncertainFlags,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    };

    db.sources.push(source);
    db.pages.push(...pages);
    const chunks = chunkPagesIntoEvidence({
      sourceId,
      caseId,
      sourceVersion: 1,
      docType: d.docType,
      jurisdiction: 'India',
      effectiveDate: d.effectiveDate,
      pages,
    });
    db.chunks.push(...chunks);
    db.jobs.push({
      id: crypto.randomUUID(),
      caseId,
      sourceId,
      stage: 'ready',
      progress: 100,
      attempts: 1,
      maxAttempts: 3,
      cursorPage: pages.length,
      totalPages: pages.length,
      lastError: null,
      updatedAt: now,
    });
  }

  // Seed one default welcome research thread
  const threadId = crypto.randomUUID();
  db.threads.push({
    id: threadId,
    caseId,
    title: 'Termination notice & missing Mumbai–Delhi rate',
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
  });

  // Seed helpful custom templates for Indian lawyers and students
  db.templates.push(
    {
      id: crypto.randomUUID(),
      caseId: null,
      ownerId: userId,
      name: 'Indian Agreement Red-Flag Check',
      description: 'Audits pricing, notice, arbitration seat, indemnity, provisos, and unsigned addenda.',
      promptTemplate:
        'Review the selected agreement documents for red flags under Indian contract practice: check consideration/missing prices, termination notice period conflicts, exceptions/provisos, arbitration seat and governing law, and whether any addendum is actually signed.',
      toolMode: 'agreement_review',
      createdAt: now,
    },
    {
      id: crypto.randomUUID(),
      caseId: null,
      ownerId: userId,
      name: 'LLB Moot / Exam Case Brief',
      description: 'Converts judgments and case files into Issue, Facts, Arguments, and Statutory Notes.',
      promptTemplate:
        'Prepare a clear student case brief with Facts (distinguishing proved records from allegations), Legal Issues, Applicable Indian Statutes, Claimant vs Respondent Arguments, and Open Uncertainties.',
      toolMode: 'student_explainer',
      createdAt: now,
    }
  );
}
