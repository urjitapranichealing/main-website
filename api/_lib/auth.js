// Logins for the admin. People and their (one-way scrambled) passwords live in Supabase.
// The browser only holds a signed, HttpOnly cookie. Permissions are read fresh on every request,
// so removing a person or switching something off works straight away.
import crypto from 'node:crypto';
import { select, eq, dbReady } from './db.js';

const COOKIE = 'urjita_admin';
const TTL_SECONDS = 12 * 60 * 60; // 12 hours

export const PERMS = ['view', 'confirm', 'pack', 'handover', 'stock', 'products', 'events', 'store', 'payments', 'export'];

const secret = () => crypto.createHash('sha256').update('urjita-session-v2|' + (process.env.SUPABASE_SECRET_KEY || '')).digest();
const sign = value => crypto.createHmac('sha256', secret()).update(value).digest('base64url');

export function startSession(res, id, version) {
  const body = [id, version, Math.floor(Date.now() / 1000) + TTL_SECONDS].join('.');
  res.setHeader('Set-Cookie',
    `${COOKIE}=${body}.${sign(body)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${TTL_SECONDS}`);
}

export function endSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`);
}

/** The logged-in person, or null. */
export async function getUser(req) {
  if (!dbReady()) return null;
  const pair = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(COOKIE + '='));
  if (!pair) return null;
  const parts = pair.slice(COOKIE.length + 1).split('.');
  if (parts.length !== 4) return null;
  const [id, version, expires, sig] = parts;
  const expected = Buffer.from(sign([id, version, expires].join('.')));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  if (!(Number(expires) > Date.now() / 1000)) return null;

  const [row] = await select('staff', `select=id,name,email,role,perms,session_v&id=${eq(id)}`);
  if (!row || row.session_v !== Number(version)) return null;
  const can = {};
  for (const p of PERMS) can[p] = row.role !== 'manager' || Boolean(row.perms && row.perms[p]);
  can.refund = row.role === 'owner';
  can.team = row.role !== 'manager';
  return { id: row.id, name: row.name, email: row.email, role: row.role, version: row.session_v, can };
}
