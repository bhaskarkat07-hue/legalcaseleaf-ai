import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import path from 'path';
import type { DocType, EvidenceChunk, SourcePage, UncertainFlag } from '../src/types';
import { extractTextWithGeminiVision, transcribeMediaWithGemini } from './gemini';
import { computeSha256 } from './security';

const WATERMARK_PATTERNS = [
  /^\s*(confidential|draft|scan(ned)?\s*copy|for\s+internal\s+use\s+only|not\s+for\s+circulation|watermarked?|sample\s+only|copy\s+only)\s*$/i,
  /^\s*page\s+\d+\s*(of|\/)\s*\d+\s*$/i,
  /^\s*[-_=*~]{4,}\s*$/,
  /^\s*(digitally\s+signed\s+by|signature\s*not\s*verified|\[?signature\s+illegible\]?|scrawled\s+initial|stamp\s+indecipherable)\s*.*$/i,
  /^\s*printed\s+on\s+\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}.*$/i,
];

export function classifyDocType(title: string, text: string, ext: string): DocType {
  const sample = `${title}\n${text.slice(0, 1500)}`.toLowerCase();
  if (['.mp3', '.wav', '.m4a', '.mp4', '.webm'].includes(ext)) return 'media';
  if (['.xlsx', '.xls', '.csv'].includes(ext)) return 'spreadsheet';
  if (/(act,?\s*18\d\d|act,?\s*19\d\d|act,?\s*20\d\d|section\s+\d+\s+of\s+the|bare\s+act|gazette|amendment\s+act)/i.test(sample)) {
    return 'legislation';
  }
  if (/(supreme\s+court\s+of\s+india|high\s+court\s+of|judgment|coram|hon'ble|appellant|respondent\s+vs|wp\(c\)|arb\.?\s*p\.?)/i.test(sample)) {
    return 'judgment';
  }
  if (/(agreement|addendum|master\s+service|lease\s+deed|nda|mou|contract|purchase\s+order|sla|indemnity)/i.test(sample)) {
    return 'agreement';
  }
  if (/(dear\s+sir|notice|email|from:|to:|subject:|legal\s+notice)/i.test(sample)) {
    return 'correspondence';
  }
  return 'case_record';
}

export function detectSignedStatus(text: string): 'signed' | 'unsigned' | 'partially_signed' | 'unknown' {
  const lower = text.toLowerCase();
  if (/(unsigned|draft\s+for\s+discussion|not\s+executed|pending\s+signature|for\s+review\s+only|subject\s+to\s+execution)/i.test(lower)) {
    return 'unsigned';
  }
  if (/(signed\s+by\s+one\s+party|counter-?signature\s+pending|awaited)/i.test(lower)) {
    return 'partially_signed';
  }
  if (/(in\s+witness\s+whereof.*signed|executed\s+on|signed\s+and\s+delivered|duly\s+signed)/i.test(lower)) {
    return 'signed';
  }
  return 'unknown';
}

export function cleanNoisyText(
  rawText: string,
  repeatedHeaders: Set<string>,
  pageNumber: number
): { cleaned: string; flags: UncertainFlag[]; qualityScore: number } {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const kept: string[] = [];
  const flags: UncertainFlag[] = [];
  let droppedLines = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (kept.length > 0 && kept[kept.length - 1] !== '') kept.push('');
      continue;
    }

    // Preserve clauses, exceptions, dates, amounts, and negations regardless of brevity
    const hasCriticalLegalToken =
      /(not|never|except|provided|proviso|shall|must|unless|clause|section|rs\.?|inr|₹|\d{4}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i.test(
        trimmed
      );

    if (!hasCriticalLegalToken && WATERMARK_PATTERNS.some((re) => re.test(trimmed))) {
      droppedLines++;
      continue;
    }
    if (!hasCriticalLegalToken && repeatedHeaders.has(trimmed.toLowerCase())) {
      droppedLines++;
      continue;
    }
    // Suppress tiny broken OCR fragments (1-2 punctuation/garbage symbols)
    if (!hasCriticalLegalToken && /^[^a-zA-Z0-9\u0900-\u097F]{1,4}$/.test(trimmed)) {
      droppedLines++;
      continue;
    }

    // Clean inline repeated watermark tokens while preserving legal wording
    const cleanedLine = trimmed
      .replace(/\[?\s*CONFIDENTIAL\s*-\s*SCAN\s*COPY\s*\]?/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    if (!cleanedLine) continue;
    kept.push(cleanedLine);

    // Flag uncertain prices, placeholders, unclear OCR, or signature assumptions
    if (/(to\s+be\s+finalis|to\s+be\s+decided|tbd|tba|\[[^\]]*(price|rate|amount|date|sign)[^\]]*\]|illegible|blurry|indecipherable|unclear)/i.test(cleanedLine)) {
      flags.push({
        field: /price|rate|amount|rs|₹/i.test(cleanedLine) ? 'Missing / uncertain amount' : 'Unclear or placeholder field',
        rawText: cleanedLine.slice(0, 140),
        reason: 'Requires human verification against the original document. Do not assume or fill in values.',
        pageNumber,
      });
    }
    if (/(₹|rs\.?|inr)\s*[_\?xX]{2,}/i.test(cleanedLine)) {
      flags.push({
        field: 'Blurry or blank rupee amount',
        rawText: cleanedLine.slice(0, 140),
        reason: 'Amount characters are missing or unreadable.',
        pageNumber,
      });
    }
    if (/(~|\?{2,}|[#@]{2,}[a-zA-Z])/.test(cleanedLine)) {
      flags.push({
        field: 'Noisy OCR token',
        rawText: cleanedLine.slice(0, 140),
        reason: 'Possible scan artefact detected in party name, number, or text.',
        pageNumber,
      });
    }
  }

  const cleaned = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const totalLines = Math.max(1, lines.filter((l) => l.trim().length > 0).length);
  const noisyRatio = Math.min(0.6, droppedLines / totalLines);
  const ocrArtifactPenalty = Math.min(0.35, flags.length * 0.08);
  const qualityScore = Math.max(0.25, Number((1 - noisyRatio * 0.5 - ocrArtifactPenalty).toFixed(2)));

  return { cleaned, flags, qualityScore };
}

function findRepeatedHeaders(rawPages: string[]): Set<string> {
  if (rawPages.length < 2) return new Set();
  const counts = new Map<string, number>();
  for (const page of rawPages) {
    const uniqueLines = new Set(
      page
        .split('\n')
        .map((l) => l.trim().toLowerCase())
        .filter((l) => l.length > 4 && l.length < 90)
    );
    for (const line of uniqueLines) {
      counts.set(line, (counts.get(line) || 0) + 1);
    }
  }
  const threshold = Math.max(2, Math.ceil(rawPages.length * 0.6));
  const repeated = new Set<string>();
  for (const [line, count] of counts.entries()) {
    if (count >= threshold) repeated.add(line);
  }
  return repeated;
}

export async function extractPagesFromBuffer(params: {
  sourceId: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
  pastedText?: string;
}): Promise<{ pages: SourcePage[]; note?: string }> {
  const ext = path.extname(params.filename).toLowerCase();

  // Pasted / raw text / markdown
  if (params.pastedText || ext === '.txt' || ext === '.md' || ext === '.markdown') {
    const raw = params.pastedText || params.buffer.toString('utf8');
    const rawPages = raw.split(/\f|\n-{5,}\s*page\s+\d+\s*-{5,}\n/i).filter((p) => p.trim().length > 0);
    const list = rawPages.length ? rawPages : [raw];
    const repeated = findRepeatedHeaders(list);
    return {
      pages: list.map((rp, i) => {
        const { cleaned, flags, qualityScore } = cleanNoisyText(rp, repeated, i + 1);
        return {
          id: `${params.sourceId}-p${i + 1}`,
          sourceId: params.sourceId,
          pageNumber: i + 1,
          rawText: rp,
          cleanedText: cleaned,
          ocrMethod: 'native',
          qualityScore,
          coordinatesAvailable: false,
          regionBoxes: [],
          uncertainItems: flags,
        };
      }),
    };
  }

  // DOCX via mammoth
  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer: params.buffer });
    const raw = result.value || '';
    const chunks = raw.split(/\f/).filter((p) => p.trim().length > 0);
    const list = chunks.length ? chunks : [raw];
    const repeated = findRepeatedHeaders(list);
    return {
      pages: list.map((rp, i) => {
        const { cleaned, flags, qualityScore } = cleanNoisyText(rp, repeated, i + 1);
        return {
          id: `${params.sourceId}-p${i + 1}`,
          sourceId: params.sourceId,
          pageNumber: i + 1,
          rawText: rp,
          cleanedText: cleaned,
          ocrMethod: 'native',
          qualityScore,
          coordinatesAvailable: false,
          regionBoxes: [],
          uncertainItems: flags,
        };
      }),
    };
  }

  // Spreadsheets (CSV / XLSX / XLS)
  if (ext === '.csv' || ext === '.xlsx' || ext === '.xls') {
    const wb = XLSX.read(params.buffer, { type: 'buffer' });
    const pages: SourcePage[] = [];
    wb.SheetNames.forEach((sheetName, idx) => {
      const sheet = wb.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(sheet);
      const rawText = `Sheet: ${sheetName}\n${csv}`;
      const { cleaned, flags, qualityScore } = cleanNoisyText(rawText, new Set(), idx + 1);
      pages.push({
        id: `${params.sourceId}-p${idx + 1}`,
        sourceId: params.sourceId,
        pageNumber: idx + 1,
        rawText,
        cleanedText: cleaned,
        ocrMethod: 'native',
        qualityScore,
        coordinatesAvailable: false,
        regionBoxes: [],
        uncertainItems: flags,
      });
    });
    return { pages: pages.length ? pages : [] };
  }

  // PDF via pdfjs-dist legacy build
  if (ext === '.pdf' || params.mimeType === 'application/pdf') {
    try {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const data = new Uint8Array(params.buffer);
      const loadingTask = pdfjs.getDocument({ data, useSystemFonts: true });
      const doc = await loadingTask.promise;
      const rawPages: string[] = [];
      const pageBoxes: Array<Array<{ x: number; y: number; w: number; h: number; text: string }>> = [];

      const maxPages = Math.min(doc.numPages, 60);
      for (let p = 1; p <= maxPages; p++) {
        const page = await doc.getPage(p);
        const vp = page.getViewport({ scale: 1.0 });
        const content = await page.getTextContent();
        const boxes: Array<{ x: number; y: number; w: number; h: number; text: string }> = [];
        const lines: string[] = [];

        for (const item of content.items as any[]) {
          if (typeof item.str === 'string' && item.str.trim()) {
            lines.push(item.str);
            if (Array.isArray(item.transform) && item.transform.length >= 6) {
              const x = item.transform[4] / vp.width;
              const y = 1 - item.transform[5] / vp.height;
              const w = (item.width || 40) / vp.width;
              const h = Math.max(0.015, (item.height || 10) / vp.height);
              boxes.push({ x, y: Math.max(0, y - h), w, h, text: item.str });
            }
          }
        }
        rawPages.push(lines.join(' '));
        pageBoxes.push(boxes.slice(0, 400));
      }

      const repeated = findRepeatedHeaders(rawPages);
      const pages: SourcePage[] = rawPages.map((rp, i) => {
        const { cleaned, flags, qualityScore } = cleanNoisyText(rp, repeated, i + 1);
        const looksScanned = cleaned.trim().length < 40;
        if (looksScanned) {
          flags.push({
            field: 'Scanned / low-text PDF page',
            rawText: cleaned || '(no embedded text layer)',
            reason: 'Page appears scanned or image-only. Upload page image or enable Gemini Vision OCR in Settings.',
            pageNumber: i + 1,
          });
        }
        return {
          id: `${params.sourceId}-p${i + 1}`,
          sourceId: params.sourceId,
          pageNumber: i + 1,
          rawText: rp,
          cleanedText: cleaned || '[Scanned page — native text layer unavailable. Enable Gemini Vision or enter corrected text.]',
          ocrMethod: 'native',
          qualityScore: looksScanned ? 0.2 : qualityScore,
          coordinatesAvailable: pageBoxes[i].length > 0 && !looksScanned,
          regionBoxes: pageBoxes[i],
          uncertainItems: flags,
        };
      });
      return { pages };
    } catch (err: any) {
      return {
        pages: [
          {
            id: `${params.sourceId}-p1`,
            sourceId: params.sourceId,
            pageNumber: 1,
            rawText: '',
            cleanedText: `[Could not extract embedded text from PDF: ${err?.message || 'parse error'}. Use manual text correction or re-upload.]`,
            ocrMethod: 'native',
            qualityScore: 0.2,
            coordinatesAvailable: false,
            regionBoxes: [],
            uncertainItems: [
              {
                field: 'PDF extraction error',
                rawText: params.filename,
                reason: 'Check that the PDF is not password-protected or corrupted.',
                pageNumber: 1,
              },
            ],
          },
        ],
      };
    }
  }

  // Images (PNG / JPG / WEBP) — uses Gemini Vision when available
  if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext) || params.mimeType.startsWith('image/')) {
    const vision = await extractTextWithGeminiVision(
      params.buffer.toString('base64'),
      params.mimeType || 'image/png',
      1
    );
    if (vision) {
      const { cleaned, flags, qualityScore } = cleanNoisyText(vision.text, new Set(), 1);
      return {
        pages: [
          {
            id: `${params.sourceId}-p1`,
            sourceId: params.sourceId,
            pageNumber: 1,
            rawText: vision.text,
            cleanedText: cleaned,
            ocrMethod: 'gemini_vision',
            qualityScore,
            coordinatesAvailable: false,
            regionBoxes: [],
            uncertainItems: [
              ...flags,
              ...vision.uncertainItems.map((u) => ({ ...u, pageNumber: 1 })),
            ],
          },
        ],
      };
    }

    return {
      pages: [
        {
          id: `${params.sourceId}-p1`,
          sourceId: params.sourceId,
          pageNumber: 1,
          rawText: '',
          cleanedText:
            '[Image uploaded. Gemini Vision OCR is unavailable because GEMINI_API_KEY is not configured. Use "Edit Extracted Text" to transcribe key clauses manually or configure Gemini.]',
          ocrMethod: 'native',
          qualityScore: 0.2,
          coordinatesAvailable: false,
          regionBoxes: [],
          uncertainItems: [
            {
              field: 'OCR pending',
              rawText: params.filename,
              reason: 'Image requires Gemini Vision OCR or manual transcription before citations can be verified.',
              pageNumber: 1,
            },
          ],
        },
      ],
    };
  }

  // Audio / Video transcription with timestamps
  if (['.mp3', '.wav', '.m4a', '.mp4', '.webm'].includes(ext) || params.mimeType.startsWith('audio/') || params.mimeType.startsWith('video/')) {
    const segments = await transcribeMediaWithGemini(params.buffer.toString('base64'), params.mimeType || 'audio/mp3');
    if (segments && segments.length > 0) {
      return {
        pages: segments.map((seg, i) => ({
          id: `${params.sourceId}-p${i + 1}`,
          sourceId: params.sourceId,
          pageNumber: i + 1,
          rawText: seg.text,
          cleanedText: seg.text.trim(),
          ocrMethod: 'transcript',
          qualityScore: 0.9,
          coordinatesAvailable: false,
          regionBoxes: [],
          uncertainItems: [],
          timestampStartSec: seg.startSec,
          timestampEndSec: seg.endSec,
        })),
      };
    }
    return {
      pages: [
        {
          id: `${params.sourceId}-p1`,
          sourceId: params.sourceId,
          pageNumber: 1,
          rawText: '',
          cleanedText:
            '[Audio/video uploaded. Automatic transcription requires GEMINI_API_KEY on the server. Paste or edit the transcript manually to index timestamped quotes.]',
          ocrMethod: 'transcript',
          qualityScore: 0.25,
          coordinatesAvailable: false,
          regionBoxes: [],
          uncertainItems: [
            {
              field: 'Transcription pending',
              rawText: params.filename,
              reason: 'Configure Gemini or paste the transcript manually.',
              pageNumber: 1,
            },
          ],
          timestampStartSec: 0,
          timestampEndSec: 0,
        },
      ],
    };
  }

  return { pages: [] };
}

export function chunkPagesIntoEvidence(params: {
  sourceId: string;
  caseId: string;
  sourceVersion: number;
  docType: DocType;
  jurisdiction: string;
  effectiveDate: string | null;
  pages: SourcePage[];
}): EvidenceChunk[] {
  const chunks: EvidenceChunk[] = [];
  let seq = 0;

  for (const page of params.pages) {
    const text = page.cleanedText || '';
    if (!text.trim()) continue;

    // Split on legal clauses/sections or double newlines while keeping provisos attached
    const rawBlocks = text
      .split(/\n(?=(?:Clause|Section|Article|Rule|Para|\d+\.\d+|\d+\.)\s)/i)
      .flatMap((b) => (b.length > 1400 ? splitWithOverlap(b, 1100, 160) : [b]));

    let cursor = 0;
    for (const block of rawBlocks) {
      const cleaned = block.trim();
      if (cleaned.length < 15) continue;
      seq++;
      const foundStart = text.indexOf(cleaned.slice(0, 40), cursor);
      const charStart = foundStart >= 0 ? foundStart : cursor;
      const charEnd = charStart + cleaned.length;
      cursor = Math.max(cursor, charStart + Math.floor(cleaned.length * 0.5));

      const clauseMatch = cleaned.match(/^(Clause\s+[\d.]+|Section\s+[\dA-Za-z()]+|Article\s+\d+|Rule\s+\d+|Para\s+\d+|\d+\.\d+)\b/i);

      chunks.push({
        id: `${params.sourceId}-v${params.sourceVersion}-c${seq}-${computeSha256(cleaned).slice(0, 6)}`,
        sourceId: params.sourceId,
        caseId: params.caseId,
        sourceVersion: params.sourceVersion,
        pageNumber: page.pageNumber,
        clauseLabel: clauseMatch?.[1] || `Page ${page.pageNumber} excerpt`,
        charStart,
        charEnd,
        rawExcerpt: (page.rawText || cleaned).slice(0, 900),
        cleanedText: cleaned,
        docType: params.docType,
        jurisdiction: params.jurisdiction,
        effectiveDate: params.effectiveDate,
        timestampStartSec: page.timestampStartSec ?? null,
        timestampEndSec: page.timestampEndSec ?? null,
      });
    }
  }

  return chunks;
}

function splitWithOverlap(text: string, maxLen: number, overlap: number): string[] {
  const out: string[] = [];
  let start = 0;
  while (start < text.length) {
    const end = Math.min(text.length, start + maxLen);
    out.push(text.slice(start, end));
    if (end >= text.length) break;
    start = Math.max(0, end - overlap);
  }
  return out;
}

export function cosineSimilarity(a?: number[] | null, b?: number[] | null): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (!magA || !magB) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

export function tokenizeQuery(text: string): string[] {
  const stopwords = new Set([
    'the', 'is', 'in', 'of', 'and', 'to', 'a', 'for', 'on', 'with', 'as', 'by', 'at', 'from',
    'what', 'which', 'when', 'where', 'who', 'how', 'are', 'was', 'were', 'be', 'been', 'being',
    'kya', 'hai', 'mein', 'ka', 'ki', 'ke', 'ko', 'se', 'aur', 'par', 'this', 'that', 'these',
    'those', 'about', 'into', 'than', 'then', 'please', 'tell', 'me', 'can', 'you',
  ]);
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F₹.\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stopwords.has(w));
}

export function hybridRetrieveChunks(params: {
  query: string;
  queryEmbedding: number[] | null;
  chunks: EvidenceChunk[];
  allowedSourceIds: Set<string>;
  jurisdiction?: string;
  dateFrom?: string | null;
  dateTo?: string | null;
  limit?: number;
  broadSummary?: boolean;
}): Array<EvidenceChunk & { score: number; keywordScore: number; semanticScore: number; isContrary: boolean }> {
  const terms = tokenizeQuery(params.query);
  const filtered = params.chunks.filter((c) => {
    if (!params.allowedSourceIds.has(c.sourceId)) return false;
    if (params.jurisdiction && !c.jurisdiction.toLowerCase().includes(params.jurisdiction.toLowerCase())) {
      return false;
    }
    if (params.dateFrom && c.effectiveDate && c.effectiveDate < params.dateFrom) return false;
    if (params.dateTo && c.effectiveDate && c.effectiveDate > params.dateTo) return false;
    return true;
  });

  const scored = filtered.map((chunk) => {
    const haystack = `${chunk.clauseLabel} ${chunk.cleanedText}`.toLowerCase();
    let hits = 0;
    for (const term of terms) {
      if (haystack.includes(term)) {
        hits += haystack.includes(` ${term} `) ? 1.2 : 0.8;
      }
    }
    const keywordScore = terms.length > 0 ? Math.min(1, hits / Math.max(1, terms.length)) : 0;
    const semanticScore = params.queryEmbedding ? cosineSimilarity(params.queryEmbedding, chunk.embedding) : 0;

    // Detect contrary / disputing language so opposing evidence surfaces clearly
    const isContrary =
      /(however|notwithstanding|contrary|disputes?|denies?|denied|subject\s+to|except|provided\s+that|unsigned|to\s+be\s+finalis|force\s+majeure|conflict|variance|revised\s+rate)/i.test(
        chunk.cleanedText
      );

    const combined =
      params.queryEmbedding
        ? semanticScore * 0.6 + keywordScore * 0.35 + (isContrary ? 0.05 : 0)
        : keywordScore * 0.9 + (isContrary ? 0.1 : 0);

    return {
      ...chunk,
      keywordScore: Number(keywordScore.toFixed(3)),
      semanticScore: Number(semanticScore.toFixed(3)),
      score: Number(combined.toFixed(3)),
      isContrary,
    };
  });

  // Zero keyword matches alone must NEVER block Gemini or broad summaries!
  scored.sort((a, b) => b.score - a.score);
  const limit = params.limit || (params.broadSummary ? 24 : 12);

  if (params.broadSummary) {
    // Round-robin across sources so summaries cover all selected documents
    const bySource = new Map<string, typeof scored>();
    for (const s of scored) {
      const list = bySource.get(s.sourceId) || [];
      list.push(s);
      bySource.set(s.sourceId, list);
    }
    const balanced: typeof scored = [];
    let round = 0;
    while (balanced.length < limit) {
      let added = false;
      for (const list of bySource.values()) {
        if (list[round]) {
          balanced.push(list[round]);
          added = true;
          if (balanced.length >= limit) break;
        }
      }
      if (!added) break;
      round++;
    }
    return balanced;
  }

  return scored.slice(0, limit);
}

export function normalizeForQuoteCheck(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function verifyQuoteInText(quote: string, fullText: string): { matched: boolean; start: number; end: number } {
  if (!quote || quote.trim().length < 8) return { matched: false, start: 0, end: 0 };
  const direct = fullText.indexOf(quote.trim());
  if (direct >= 0) return { matched: true, start: direct, end: direct + quote.trim().length };

  const normQuote = normalizeForQuoteCheck(quote);
  const normFull = normalizeForQuoteCheck(fullText);
  const normIdx = normFull.indexOf(normQuote);
  if (normIdx >= 0) {
    return { matched: true, start: Math.min(normIdx, Math.max(0, fullText.length - 1)), end: Math.min(fullText.length, normIdx + quote.length) };
  }
  return { matched: false, start: 0, end: 0 };
}
