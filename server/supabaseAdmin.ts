import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getEnvConfig } from './config';

let adminClient: SupabaseClient | null = null;
let publicClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  const { supabaseUrl, supabaseSecretKey } = getEnvConfig();
  if (!supabaseUrl || !supabaseSecretKey) return null;
  if (!adminClient) {
    adminClient = createClient(supabaseUrl, supabaseSecretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return adminClient;
}

export function getSupabasePublic(): SupabaseClient | null {
  const { supabaseUrl, supabasePublishableKey } = getEnvConfig();
  if (!supabaseUrl || !supabasePublishableKey) return null;
  if (!publicClient) {
    publicClient = createClient(supabaseUrl, supabasePublishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return publicClient;
}

export async function verifySupabaseAccessToken(token: string): Promise<{
  id: string;
  email: string;
  fullName: string;
  emailConfirmed: boolean;
} | null> {
  const client = getSupabaseAdmin() || getSupabasePublic();
  if (!client) return null;
  try {
    const { data, error } = await client.auth.getUser(token);
    if (error || !data?.user) return null;
    return {
      id: data.user.id,
      email: data.user.email || '',
      fullName: (data.user.user_metadata as any)?.full_name || data.user.email?.split('@')[0] || 'Counsel',
      emailConfirmed: Boolean(data.user.email_confirmed_at),
    };
  } catch {
    return null;
  }
}

export async function checkSupabaseLiveConnectivity(): Promise<{
  configured: boolean;
  ok: boolean;
  detail: string;
}> {
  const admin = getSupabaseAdmin();
  const { supabaseUrl, supabasePublishableKey } = getEnvConfig();
  if (!supabaseUrl || !supabasePublishableKey) {
    return {
      configured: false,
      ok: false,
      detail: 'Supabase variables are not set; running in isolated Local Workspace mode.',
    };
  }
  if (!admin) {
    return {
      configured: true,
      ok: false,
      detail: 'Public Supabase URL/key are set, but SUPABASE_SECRET_KEY is missing on the server.',
    };
  }
  try {
    const { error } = await admin.from('cases').select('id').limit(1);
    if (error) {
      return {
        configured: true,
        ok: false,
        detail: `Connected to Supabase, but schema check returned: ${error.message}. Run SETUP.sql in SQL Editor.`,
      };
    }
    return {
      configured: true,
      ok: true,
      detail: 'Live Supabase connection and SETUP.sql schema verified.',
    };
  } catch (err: any) {
    return {
      configured: true,
      ok: false,
      detail: `Supabase check failed: ${err?.message || 'Network error'}`,
    };
  }
}
