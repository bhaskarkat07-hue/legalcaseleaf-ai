export type LanguageMode = 'en' | 'hi' | 'hinglish';

export type ResearchToolMode =
  | 'general'
  | 'agreement_review'
  | 'legal_risks'
  | 'student_explainer'
  | 'timeline'
  | 'opposing_arguments';

export type DocType =
  | 'agreement'
  | 'legislation'
  | 'judgment'
  | 'case_record'
  | 'correspondence'
  | 'spreadsheet'
  | 'media'
  | 'web_snapshot'
  | 'note';

export type SourceStatus =
  | 'queued'
  | 'extracting'
  | 'cleaning'
  | 'indexing'
  | 'ready'
  | 'failed'
  | 'disabled';

export type SignedStatus = 'signed' | 'unsigned' | 'partially_signed' | 'unknown';

export type NavSection =
  | 'research'
  | 'history'
  | 'saved'
  | 'knowledge'
  | 'cases'
  | 'web'
  | 'reports'
  | 'settings';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  roleLabel: string;
  preferredLanguage: LanguageMode;
  selectedModel: string;
  authMode: 'supabase' | 'local';
  emailConfirmed: boolean;
}

export interface LegalCase {
  id: string;
  title: string;
  matterNumber: string;
  jurisdiction: string;
  courtOrForum: string;
  description: string;
  dateFrom: string | null;
  dateTo: string | null;
  isSample: boolean;
  archived: boolean;
  ownerId: string;
  memberIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface UncertainFlag {
  field: string;
  rawText: string;
  reason: string;
  pageNumber: number;
}

export interface SourcePage {
  id: string;
  sourceId: string;
  pageNumber: number;
  rawText: string;
  cleanedText: string;
  ocrMethod: 'native' | 'gemini_vision' | 'manual' | 'transcript' | 'web_snapshot';
  qualityScore: number;
  coordinatesAvailable: boolean;
  regionBoxes: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    text: string;
  }>;
  uncertainItems: UncertainFlag[];
  timestampStartSec?: number | null;
  timestampEndSec?: number | null;
}

export interface SourceVersion {
  version: number;
  sha256: string;
  changeNote: string;
  createdAt: string;
  createdBy: string;
}

export interface LegalSource {
  id: string;
  caseId: string;
  collectionName: string;
  title: string;
  docType: DocType;
  jurisdiction: string;
  effectiveDate: string | null;
  filename: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
  hasBinary: boolean;
  tags: string[];
  status: SourceStatus;
  approved: boolean;
  signedStatus: SignedStatus;
  version: number;
  versionHistory: SourceVersion[];
  errorMessage: string | null;
  pageCount: number;
  uncertainFlags: UncertainFlag[];
  webUrl?: string | null;
  duplicateOfId?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  job?: IngestionJob | null;
}

export interface IngestionJob {
  id: string;
  caseId: string;
  sourceId: string;
  stage: 'queued' | 'extracting' | 'cleaning' | 'indexing' | 'ready' | 'failed';
  progress: number;
  attempts: number;
  maxAttempts: number;
  cursorPage: number;
  totalPages: number;
  lastError: string | null;
  updatedAt: string;
}

export interface EvidenceChunk {
  id: string;
  sourceId: string;
  caseId: string;
  sourceVersion: number;
  pageNumber: number;
  clauseLabel: string;
  charStart: number;
  charEnd: number;
  rawExcerpt: string;
  cleanedText: string;
  docType: DocType;
  jurisdiction: string;
  effectiveDate: string | null;
  timestampStartSec?: number | null;
  timestampEndSec?: number | null;
  embedding?: number[] | null;
}

export interface VerifiedCitation {
  index: number;
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  sourceVersion: number;
  docType: DocType;
  pageNumber: number;
  clauseLabel: string;
  quote: string;
  charStart: number;
  charEnd: number;
  verified: boolean;
  precisionNote: string;
  webUrl?: string | null;
  timestampStartSec?: number | null;
  timestampEndSec?: number | null;
  contrary?: boolean;
}

export interface StructuredClaim {
  statement: string;
  category: 'finding' | 'obligation' | 'allegation' | 'optional' | 'target' | 'proposal' | 'uncertainty' | 'contradiction';
  citationIndices: number[];
  verified: boolean;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  caseId: string;
  role: 'user' | 'assistant';
  content: string;
  language: LanguageMode;
  toolMode: ResearchToolMode;
  selectedSourceIds: string[];
  claims: StructuredClaim[];
  citations: VerifiedCitation[];
  gaps: string[];
  engineUsed: 'gemini' | 'local_search' | 'error';
  modelUsed?: string | null;
  createdBy: string;
  createdAt: string;
}

export interface ChatThread {
  id: string;
  caseId: string;
  title: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface SavedAnswer {
  id: string;
  caseId: string;
  messageId: string | null;
  title: string;
  content: string;
  citations: VerifiedCitation[];
  tags: string[];
  createdBy: string;
  createdAt: string;
}

export interface WebSource {
  id: string;
  caseId: string;
  sourceId: string | null;
  url: string;
  sitemapUrl: string | null;
  title: string;
  approved: boolean;
  refreshSchedule: 'manual' | 'daily' | 'weekly';
  lastFetchedAt: string | null;
  lastSha256: string | null;
  previousSnapshot: string | null;
  currentSnapshot: string | null;
  diffSummary: string | null;
  createdBy: string;
  createdAt: string;
}

export interface ResearchTemplate {
  id: string;
  caseId: string | null;
  ownerId: string;
  name: string;
  description: string;
  promptTemplate: string;
  toolMode: ResearchToolMode;
  createdAt: string;
}

export interface RuntimeConfig {
  supabaseUrl: string | null;
  supabasePublishableKey: string | null;
  supabaseConfigured: boolean;
  supabaseServerConfigured: boolean;
  geminiConfigured: boolean;
  authMode: 'supabase' | 'local';
  defaultModel: string;
  maxUploadBytes: number;
}

export interface SelfCheckResult {
  id: string;
  label: string;
  mode: 'simulated' | 'live';
  passed: boolean;
  detail: string;
}
