import dotenv from 'dotenv';
import path from 'path';
import type { RuntimeConfig } from '../src/types';

dotenv.config();

export const PORT = Number(process.env.PORT || 3000);
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const BLOBS_DIR = path.resolve(DATA_DIR, 'blobs');

export const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.xlsx',
  '.xls',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.mp3',
  '.wav',
  '.m4a',
  '.mp4',
  '.webm',
]);

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

export const RECOMMENDED_GEMINI_MODELS = [
  { id: 'gemini-helium', label: 'Gemini Helium (Fast Legal Research Default)', tier: 'standard' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (High-Accuracy Analysis)', tier: 'standard' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (Lightweight Extraction)', tier: 'standard' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Deep Multi-Document Synthesis)', tier: 'paid' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (Complex Dispute Reasoning)', tier: 'paid' },
];

function normalizeSupabaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
    return trimmed;
  } catch {
    return trimmed.replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
  }
}

export function getEnvConfig() {
  const supabaseUrl = normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL || '');
  const supabasePublishableKey = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '').trim();
  const supabaseSecretKey = (process.env.SUPABASE_SECRET_KEY || '').trim();
  const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();

  return {
    supabaseUrl,
    supabasePublishableKey,
    supabaseSecretKey,
    geminiApiKey,
  };
}

export function getPublicRuntimeConfig(): RuntimeConfig {
  const { supabaseUrl, supabasePublishableKey, supabaseSecretKey, geminiApiKey } = getEnvConfig();
  const supabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey);
  const supabaseServerConfigured = Boolean(supabaseUrl && supabasePublishableKey && supabaseSecretKey);
  const geminiConfigured = Boolean(geminiApiKey);

  return {
    supabaseUrl: supabaseConfigured ? supabaseUrl : null,
    supabasePublishableKey: supabaseConfigured ? supabasePublishableKey : null,
    supabaseConfigured,
    supabaseServerConfigured,
    geminiConfigured,
    authMode: supabaseConfigured ? 'supabase' : 'local',
    defaultModel: DEFAULT_GEMINI_MODEL,
    maxUploadBytes: MAX_UPLOAD_BYTES,
  };
}
