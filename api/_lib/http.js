// Shared request plumbing for every API route.
import { getUser } from './auth.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function friendly(err) {
  const msg = String((err && err.message) || '');
  const name = String((err && err.name) || '');
  if (/token|BLOB_|store/i.test(msg) || /^Blob/.test(name)) {
    return 'Storage is not connected yet. In Vercel, create a Public Blob store and connect it to this project, then redeploy.';
  }
  return 'Something went wrong on the server. Please try again in a minute.';
}

/**
 * route({ GET, POST, ... }, { admin, perm })
 * Wraps handlers with method checks, login checks and consistent JSON errors.
 *   admin: true     the person must be logged in (available as req.user)
 *   perm: 'events'  and must also be allowed to do this
 */
export function route(handlers, { admin = false, perm = '' } = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const fn = handlers[req.method];
      if (!fn) throw new HttpError(405, 'That action is not allowed here.');

      if (admin) {
        req.user = await getUser(req);
        if (!req.user) throw new HttpError(401, 'Your session has ended. Please log in again.');
        if (perm) need(req.user, perm);
        const ct = req.headers['content-type'] || '';
        if (['POST', 'PUT', 'PATCH'].includes(req.method) && !ct.includes('application/json')) {
          throw new HttpError(415, 'Unexpected request format.');
        }
      }

      const out = await fn(req, res);
      if (!res.headersSent) res.status(200).json(out === undefined ? { ok: true } : out);
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error(err);
      res.status(status).json({ error: status >= 500 && !(err instanceof HttpError) ? friendly(err) : err.message });
    }
  };
}

/** Stops the request unless this person is allowed to do it. */
export function need(user, ...perms) {
  if (!perms.some(p => user.can[p])) {
    throw new HttpError(403, perms.includes('refund') ? 'Only the owner can refund an order.' : 'You do not have access to this. Ask the owner to switch it on.');
  }
}

export const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
