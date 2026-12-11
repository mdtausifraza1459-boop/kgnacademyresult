import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from './supabase.ts';
import { pickUniqueStudentUsername } from '../lib/studentCredentials.ts';

export async function loadTakenUsernamesLower(sb: SupabaseClient): Promise<Set<string>> {
  const users = await fetchAllRows<{ username: string }>((from, to) =>
    sb.from('users').select('username').range(from, to)
  );
  return new Set(
    users
      .map((u) => String(u.username || '').trim().toLowerCase())
      .filter(Boolean)
  );
}

export async function resolveUniqueStudentUsername(
  sb: SupabaseClient,
  fullName: string,
  admissionNumber: string,
  takenLowerSet?: Set<string>
): Promise<string> {
  const taken = takenLowerSet ?? (await loadTakenUsernamesLower(sb));
  return pickUniqueStudentUsername(fullName, admissionNumber, taken);
}
