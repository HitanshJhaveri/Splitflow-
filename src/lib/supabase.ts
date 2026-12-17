import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { db } from './db';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || import.meta.env.NEXT_PUBLIC_SUPABASE_URL) as string | undefined;
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) as string | undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    })
  : null;

/**
 * Private Invite-Only Registration:
 * Calls the `redeem-invite` Edge Function so public sign-ups can remain
 * completely disabled in Supabase Auth settings.
 */
export async function redeemInviteAndSignUp(params: {
  inviteCode: string;
  fullName: string;
  email: string;
  password: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!navigator.onLine) {
    return { ok: false, error: 'Internet connectivity is required to redeem an invite code.' };
  }
  if (!supabase) {
    return { ok: false, error: 'Supabase is not configured. Running in Local Prototype Mode.' };
  }

  const { data, error } = await supabase.functions.invoke('redeem-invite', {
    body: {
      code: params.inviteCode.trim().toUpperCase(),
      fullName: params.fullName.trim(),
      email: params.email.trim().toLowerCase(),
      password: params.password,
    },
  });

  if (error || !data?.ok) {
    return { ok: false, error: data?.error || error?.message || 'Could not redeem invite code.' };
  }

  const signInRes = await supabase.auth.signInWithPassword({
    email: params.email.trim().toLowerCase(),
    password: params.password,
  });

  if (signInRes.error) {
    return { ok: false, error: signInRes.error.message };
  }

  return { ok: true };
}

/**
 * Flushes queued offline mutations from Dexie to Supabase PostgreSQL
 * using `client_mutation_id` upserts to guarantee idempotency and prevent duplicates.
 */
export async function flushOfflineSyncQueue(): Promise<{ synced: number }> {
  if (!supabase || !navigator.onLine) return { synced: 0 };
  const items = await db.syncQueue.orderBy('createdAt').toArray();
  let synced = 0;

  for (const item of items) {
    if (item.entity === 'expense') {
      const { error } = await supabase
        .from('expenses')
        .upsert(item.payload as Record<string, unknown>, { onConflict: 'client_mutation_id' });
      if (!error) {
        await db.syncQueue.delete(item.id);
        synced++;
      }
    } else if (item.entity === 'settlement') {
      const { error } = await supabase
        .from('settlements')
        .upsert(item.payload as Record<string, unknown>, { onConflict: 'client_mutation_id' });
      if (!error) {
        await db.syncQueue.delete(item.id);
        synced++;
      }
    }
  }
  return { synced };
}
