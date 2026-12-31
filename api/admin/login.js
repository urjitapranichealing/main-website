// POST /api/admin/login  { email, password }
import { route, HttpError, clean } from '../_lib/http.js';
import { startSession } from '../_lib/auth.js';
import { rpc } from '../_lib/db.js';

const pause = ms => new Promise(r => setTimeout(r, ms));

export default route({
  async POST(req, res) {
    const { email, password } = req.body || {};
    if (!clean(email, 200) || !password) throw new HttpError(400, 'Enter your email and password.');
    const out = await rpc('staff_login', { p_email: clean(email, 200), p_pass: String(password).slice(0, 72) });
    if (out.error === 'locked') throw new HttpError(429, 'Too many wrong tries. Please wait 10 minutes and try again.');
    if (out.error) {
      await pause(600);               // slows down guessing
      throw new HttpError(401, 'That email and password do not match. Please try again.');
    }
    startSession(res, out.id, out.session_v);
    return { ok: true };
  },
});
