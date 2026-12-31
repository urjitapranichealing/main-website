// Talks to the private Supabase database. Only the server uses this file; the key never reaches a browser.
//   SUPABASE_URL         e.g. https://abcd1234.supabase.co
//   SUPABASE_SECRET_KEY  the key that starts with sb_secret_
import { HttpError } from './http.js';

const root = () => String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const key = () => String(process.env.SUPABASE_SECRET_KEY || '').trim();

export const dbReady = () => Boolean(root() && key());

async function call(method, path, body, prefer) {
  if (!dbReady()) {
    throw new HttpError(503, 'The database is not connected yet. In Vercel, add SUPABASE_URL and SUPABASE_SECRET_KEY, then redeploy.');
  }
  const headers = { apikey: key(), Accept: 'application/json' };
  if (key().startsWith('eyJ')) headers.Authorization = 'Bearer ' + key();   // older Supabase keys need this too
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;

  let res;
  try {
    res = await fetch(`${root()}/rest/v1/${path}`, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
  } catch (e) {
    console.error('Database unreachable:', e && e.message);
    throw new HttpError(503, 'The database did not answer. If this keeps happening, open Supabase and check that the project is not paused.');
  }
  const text = await res.text();
  if (!res.ok) {
    let info = {};
    try { info = JSON.parse(text); } catch (e) { /* not JSON */ }
    console.error('Database error', res.status, method, path.split('?')[0], info.code || '', info.message || text.slice(0, 200));
    if (res.status === 401 || res.status === 403) {
      throw new HttpError(503, 'The database refused the key. Check SUPABASE_SECRET_KEY in Vercel, then redeploy.');
    }
    if (res.status >= 502) throw new HttpError(503, 'The database did not answer. If this keeps happening, open Supabase and check that the project is not paused.');
    if (info.code === 'PGRST205' || info.code === 'PGRST202' || info.code === '42P01') {
      throw new HttpError(503, 'The database is empty. Run the file 1-supabase-setup.sql in the Supabase SQL Editor.');
    }
    const err = new Error(info.message || 'Database error');
    err.code = info.code;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

const enc = encodeURIComponent;
export const eq = v => 'eq.' + enc(v);

export const select = (table, query = '') => call('GET', `${table}${query ? '?' + query : ''}`);
export const insert = async (table, row) => (await call('POST', table, row, 'return=representation'))[0];
export const upsert = (table, row) => call('POST', table, row, 'resolution=merge-duplicates,return=minimal');
export const update = (table, query, patch) => call('PATCH', `${table}?${query}`, patch, 'return=representation');
export const remove = (table, query) => call('DELETE', `${table}?${query}`, undefined, 'return=representation');
export const rpc = (fn, args) => call('POST', 'rpc/' + fn, args);

/** One line in the "Recent activity" list. Never stops the real work if it fails. */
export async function note(who, what) {
  try { await call('POST', 'activity', { who, what }, 'return=minimal'); } catch (e) { /* only a note */ }
}
