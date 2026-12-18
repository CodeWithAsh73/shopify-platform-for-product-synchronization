import { createClient } from '@supabase/supabase-js';
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const supabase = url && key ? createClient(url, key) : null;
export const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000/api/v1';
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const session = await supabase?.auth.getSession();
  const token = session?.data.session?.access_token;
  if (!token) throw new Error('Please sign in again.');
  const response = await fetch(apiBase + path, {
    ...options, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...options.headers },
    cache: 'no-store',
  });
  const body = await response.json() as T & { message?: string };
  if (!response.ok) throw new Error(body.message ?? 'Request failed.');
  return body;
}
export type Organization = { id: string; name: string; slug: string; baseCurrency: string; role: string; _count?: { members: number } };

