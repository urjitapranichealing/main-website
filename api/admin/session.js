// GET /api/admin/session  ->  { loggedIn, user }
import { route } from '../_lib/http.js';
import { getUser } from '../_lib/auth.js';

export default route({
  async GET(req) {
    const u = await getUser(req);
    return u ? { loggedIn: true, user: { name: u.name, email: u.email, role: u.role, can: u.can } } : { loggedIn: false };
  },
});
