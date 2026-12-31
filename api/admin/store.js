// ADMIN: everything about the retreat store. One address, chosen with ?r=
//   orders    GET list                    POST { id, act }          view / confirm / pack / handover / refund
//   code      GET ?code=1234              the order with this collection code (handover)
//   csv       GET                         the order list as a spreadsheet (export)
//   overview  GET
//   products  GET, POST { product }, PATCH { id, opt, on }, DELETE ?id=
//   settings  GET, PUT { settings } or { open }
//   payments  GET
//   team      GET, POST { person }, PATCH { id, perms | password | name + email }, DELETE ?id=
//   password  POST { old, password }      change your own password
//   me        POST { old, name, email }   change your own name or login email
import crypto from 'node:crypto';
import { route, HttpError, need, clean } from '../_lib/http.js';
import { PERMS, startSession } from '../_lib/auth.js';
import { select, insert, update, remove, upsert, rpc, eq, note } from '../_lib/db.js';
import { isOwnedImage, removeImage } from '../_lib/store.js';
import { razorpay, razorpayReady, webhookReady, isLive, syncOrder } from '../_lib/razorpay.js';
import { CATS, getSettings, getProducts, taking, orderNo } from '../_lib/shop.js';

const PAID = ['new', 'confirmed', 'ready', 'collected'];
const LIST = 'id,status,code,name,phone,email,items,total,via,rzp_payment_id,rzp_refund_id,log,created_at,paid_at';
const mode = () => `live=is.${isLive()}`;           // test orders disappear from view when the live keys go in

function shape(o, user) {
  const full = user.can.view;
  return {
    id: o.id, no: orderNo(o.id), status: o.status, name: o.name,
    items: o.items.map(({ full: name, qty, price }) => ({ full: name, qty, price })), total: o.total,
    at: o.paid_at || o.created_at,
    ...(full ? { phone: o.phone, email: o.email, code: o.code || '', via: o.via, payment: o.rzp_payment_id || '', log: o.log } : {}),
  };
}

async function orderById(id) {
  const n = Number(id);
  const [o] = Number.isSafeInteger(n) && n > 0 ? await select('orders', `id=${eq(n)}`) : [];
  if (!o) throw new HttpError(404, 'That order does not exist.');
  return o;
}

async function listOrders(extra = '') {
  // unpaid tries older than two days are left out, so the list stays useful
  const since = new Date(Date.now() - 2 * 86400e3).toISOString();
  const out = [];
  for (let from = 0; from < 20000; from += 1000) {     // the database hands out 1,000 rows at a time
    const page = await select('orders', `select=${LIST}&${mode()}&or=(status.neq.unpaid,created_at.gt.${since})${extra}&order=id.desc&limit=1000&offset=${from}`);
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

async function move(o, from, to, what, user) {
  const [row] = await rpc('order_move', { p_id: o.id, p_from: from, p_to: to, p_what: `${what} by ${user.name}` });
  if (!row) throw new HttpError(409, 'Someone else changed this order a moment ago. The latest version is shown now.');
  await note(user.name, `${what.toLowerCase()} ${orderNo(o.id)}`);
  return row;
}

async function refund(o, user) {
  if (!PAID.includes(o.status)) throw new HttpError(409, 'This order cannot be refunded.');
  const [locked] = await rpc('order_move', { p_id: o.id, p_from: [o.status], p_to: 'refunding', p_what: '' });
  if (!locked) throw new HttpError(409, 'Someone else changed this order a moment ago. Please look at it again.');
  let failure = null, done = null;
  try {
    done = await razorpay('POST', `/payments/${encodeURIComponent(o.rzp_payment_id)}/refund`, {
      amount: o.total * 100, notes: { order: orderNo(o.id), by: user.name },
    });
  } catch (e) { failure = e; }
  if (failure) {
    // It may still have gone through (for example, a slow answer), so ask before giving up.
    let p = null;
    try { p = await razorpay('GET', `/payments/${encodeURIComponent(o.rzp_payment_id)}`); } catch (e) { /* cannot tell */ }
    if (!p) throw new HttpError(502, 'Razorpay did not answer, so we cannot tell if the refund went through. Press "Check with Razorpay" in a minute.');
    if (Number(p.amount_refunded || 0) < o.total * 100) {
      await rpc('order_move', { p_id: o.id, p_from: ['refunding'], p_to: o.status, p_what: `Refund did not go through (${user.name})` });
      throw failure;
    }
  }
  const [row] = await rpc('order_move', {
    p_id: o.id, p_from: ['refunding', o.status], p_to: 'refunded', p_what: `₹${o.total} refunded by ${user.name}`, p_refund: done ? done.id : null,
  });
  await note(user.name, `refunded ${orderNo(o.id)}`);
  return row || orderById(o.id);
}

/** Used when an order looks unpaid, or a refund got stuck half way. */
async function recheck(o, user) {
  const row = await syncOrder(o);
  if (row.status === 'refunding') {
    const [back] = await rpc('order_move', { p_id: o.id, p_from: ['refunding'], p_to: o.prev_status || 'new', p_what: `Refund did not go through (checked by ${user.name})` });
    return back || row;
  }
  return row;
}

const csvCell = v => {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;              // stops a spreadsheet from running it as a formula
  return '"' + s.replace(/"/g, '""') + '"';
};
const inIndia = iso => iso ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) : '';
const STATUS = { unpaid: 'Not paid', new: 'To confirm', confirmed: 'To pack', ready: 'Ready to collect', collected: 'Handed over', refunding: 'Refund in progress', refunded: 'Refunded' };

function cleanProduct(input, id) {
  const p = input || {};
  const name = clean(p.name, 100);
  if (!name) throw new HttpError(400, 'Give the product a name.');
  if (!CATS.includes(p.cat)) throw new HttpError(400, 'Choose a category.');
  const used = new Set();
  const opts = (Array.isArray(p.opts) ? p.opts : []).slice(0, 12).map(o => {
    const label = clean(o && o.label, 60);
    const empty = !o || o.price === null || o.price === undefined || o.price === '';
    const price = empty ? null : Number(o.price);
    if (price !== null && !(Number.isInteger(price) && price >= 1 && price <= 100000)) {
      throw new HttpError(400, 'Prices must be whole rupees between 1 and 1,00,000. Leave the box empty if there is no price yet.');
    }
    let key = clean(o && o.id, 40).replace(/[^a-z0-9-]/gi, '') || crypto.randomBytes(4).toString('hex');
    while (used.has(key)) key = crypto.randomBytes(4).toString('hex');
    used.add(key);
    return { id: key, label, price, on: !(o && o.on === false) };
  });
  if (!opts.length) throw new HttpError(400, 'Add at least one size or price.');
  if (opts.length > 1 && opts.some(o => !o.label)) throw new HttpError(400, 'Give every size or type a name, such as 50 ml.');
  if (new Set(opts.map(o => o.label.toLowerCase())).size !== opts.length) throw new HttpError(400, 'Two sizes have the same name.');
  const img = clean(p.img, 600);
  if (img && !/^\/images\/[\w./-]+$/.test(img) && !isOwnedImage(img, 'products')) throw new HttpError(400, 'Please upload the photo again.');
  return { id, name, cat: p.cat, about: clean(p.about, 400), img, shown: p.shown !== false, opts, updated_at: new Date().toISOString() };
}

async function saveProduct(input, user) {
  const all = await getProducts();
  const before = input && input.id ? all.find(x => x.id === input.id) : null;
  if (input && input.id && !before) throw new HttpError(404, 'That product no longer exists. Refresh the page.');
  const id = before ? before.id : 'p' + crypto.randomBytes(5).toString('hex');
  const p = cleanProduct(input, id);
  const same = all.filter(x => x.cat === p.cat && x.id !== id);
  const at = Math.min(same.length, Math.max(0, (Math.floor(Number(input.position)) || same.length + 1) - 1));
  same.splice(at, 0, { id });
  p.position = at + 1;
  await upsert('products', p);
  for (let i = 0; i < same.length; i++) {
    const old = all.find(x => x.id === same[i].id);
    if (same[i].id !== id && old.position !== i + 1) await update('products', `id=${eq(old.id)}`, { position: i + 1 });
  }
  if (before && before.img !== p.img) await removeImage(before.img);
  await note(user.name, `${before ? 'changed' : 'added'} ${p.name}`);
  return { products: await getProducts(), id };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function cleanSettings(s, now) {
  const out = { ...now, name: clean(s.name, 80), city: clean(s.city, 60), venue: clean(s.venue, 160), note: clean(s.note, 160),
    first: clean(s.first, 10), last: clean(s.last, 10), from: clean(s.from, 5), until: clean(s.until, 5), closes: clean(s.closes, 16) };
  if (!out.name) throw new HttpError(400, 'Give the retreat a name.');
  if (!DATE.test(out.first) || !DATE.test(out.last)) throw new HttpError(400, 'Choose the first and last day.');
  if (out.last < out.first) throw new HttpError(400, 'The last day cannot be before the first day.');
  if (!TIME.test(out.from) || !TIME.test(out.until) || out.until <= out.from) throw new HttpError(400, 'Check the collection times.');
  if (out.closes && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(out.closes)) throw new HttpError(400, 'Check the closing date and time.');
  return out;
}

const teamFields = 'select=id,name,email,role,perms,last_seen&order=created_at';
async function team() {
  const [people, activity] = await Promise.all([select('staff', teamFields), select('activity', 'select=at,who,what&order=id.desc&limit=30')]);
  const rank = { owner: 0, admin: 1, manager: 2 };
  return { people: people.sort((a, b) => rank[a.role] - rank[b.role]), activity };
}
const cleanPerms = p => Object.fromEntries(PERMS.map(k => [k, Boolean(p && p[k])]));
function goodPassword(v) {
  const s = String(v || '');
  if (s.length < 12) throw new HttpError(400, 'Use a password of at least 12 characters.');
  if (Buffer.byteLength(s) > 72) throw new HttpError(400, 'That password is too long. Use up to 72 characters.');
  return s;
}
function nameAndEmail(n, e) {
  const name = clean(n, 80), email = clean(e, 120).toLowerCase();
  if (!name) throw new HttpError(400, 'Enter a name.');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Enter a full email address, such as name@gmail.com.');
  return { name, email };
}
const sameEmail = e => (e.code === '23505' ? new HttpError(400, 'This email already has a login.') : e);
async function saveDetails(id, details) {
  try { await update('staff', `id=${eq(id)}`, details); } catch (e) { throw sameEmail(e); }
}
/** The owner can change everyone else. An admin can change managers only. */
async function personToChange(id, user) {
  const [p] = /^[0-9a-f-]{36}$/i.test(String(id || '')) ? await select('staff', `select=id,name,email,role&id=${eq(id)}`) : [];
  if (!p) throw new HttpError(404, 'That person is not on the list any more.');
  if (p.role === 'owner') throw new HttpError(403, 'The owner cannot be changed here. Use "Change my password" for your own password.');
  if (user.role !== 'owner' && p.role !== 'manager') throw new HttpError(403, 'Only the owner can change an admin.');
  return p;
}

const get = {
  async orders(req, user) {
    need(user, 'view');
    return { orders: (await listOrders()).map(o => shape(o, user)) };
  },
  async code(req, user) {
    need(user, 'handover');
    const code = clean(req.query.code, 8);
    const [o] = /^\d{4,6}$/.test(code) ? await select('orders', `code=${eq(code)}&${mode()}`) : [];
    return { order: o ? shape(o, user) : null };
  },
  async csv(req, user) {
    need(user, 'export');
    const rows = (await listOrders()).filter(o => o.status !== 'unpaid');
    const head = ['Order', 'Status', 'Name', 'Mobile', 'Email', 'Items', 'Total (Rs)', 'Paid by', 'Razorpay payment', 'Code', 'Paid on'];
    const lines = [head, ...rows.map(o => [orderNo(o.id), STATUS[o.status], o.name, "'+" + o.phone, o.email,
      o.items.map(i => `${i.full} x ${i.qty}`).join('; '), o.total, o.via, o.rzp_payment_id, o.code, inIndia(o.paid_at)])];
    await note(user.name, 'downloaded the order list');
    return { csv: '\ufeff' + lines.map(l => l.map(csvCell).join(',')).join('\r\n') };
  },
  async overview(req, user) {
    const [orders, products, s] = await Promise.all([listOrders('&status=neq.unpaid'), getProducts(), getSettings()]);
    const n = st => orders.filter(o => o.status === st).length;
    const need2 = {};
    orders.filter(o => o.status === 'new' || o.status === 'confirmed').forEach(o => o.items.forEach(i => { need2[i.full] = (need2[i.full] || 0) + i.qty; }));
    const sizes = products.filter(p => p.shown).flatMap(p => p.opts.map(o => ({ full: o.label ? `${p.name}, ${o.label}` : p.name, ...o })));
    return {
      counts: { new: n('new'), confirmed: n('confirmed'), ready: n('ready') },
      sales: user.can.payments ? orders.filter(o => PAID.includes(o.status)).reduce((t, o) => t + o.total, 0) : null,
      newOrders: user.can.view ? orders.filter(o => o.status === 'new').slice(0, 20).map(o => shape(o, user)) : [],
      prepare: Object.entries(need2).map(([name, qty]) => ({ name, qty })).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name)),
      noPrice: sizes.filter(o => o.price === null).length,
      soldOut: sizes.filter(o => o.price !== null && !o.on).map(o => o.full),
      open: s.open, taking: taking(s), payments: razorpayReady(), test: razorpayReady() && !isLive(),
    };
  },
  async products(req, user) {
    need(user, 'products', 'stock');
    return { products: await getProducts() };
  },
  async settings(req, user) {
    need(user, 'store');
    const s = await getSettings();
    return { settings: s, taking: taking(s) };
  },
  async payments(req, user) {
    need(user, 'payments');
    const [hook] = await select('settings', `id=${eq('hook')}`);
    return {
      connected: razorpayReady(), live: isLive(), hookSecret: webhookReady(), lastHook: hook ? hook.data.at : null,
      orders: (await listOrders()).map(o => ({ id: o.id, no: orderNo(o.id), name: o.name, status: o.status, total: o.total, via: o.via, payment: o.rzp_payment_id || '', at: o.paid_at || o.created_at })),
    };
  },
  async team(req, user) {
    need(user, 'team');
    return team();
  },
};

const post = {
  async orders(req, user) {
    const { id, act } = req.body || {};
    const perm = { confirm: 'confirm', pack: 'pack', collect: 'handover', refund: 'refund' }[act];
    if (act === 'check') need(user, 'view', 'payments'); else if (perm) need(user, perm); else throw new HttpError(400, 'Unknown action.');
    const o = await orderById(id);
    let row;
    if (act === 'confirm') row = await move(o, ['new'], 'confirmed', 'Confirmed', user);
    if (act === 'pack') row = await move(o, ['confirmed'], 'ready', 'Packed', user);
    if (act === 'collect') row = await move(o, ['new', 'confirmed', 'ready'], 'collected', 'Handed over', user);
    if (act === 'refund') row = await refund(o, user);
    if (act === 'check') row = await recheck(o, user);
    return { order: shape(row, user) };
  },
  async products(req, user) {
    need(user, 'products');
    return saveProduct((req.body || {}).product, user);
  },
  async team(req, user) {
    need(user, 'team');
    const p = (req.body || {}).person || {};
    const { name, email } = nameAndEmail(p.name, p.email);
    const role = p.role === 'admin' ? 'admin' : 'manager';
    if (role === 'admin' && user.role !== 'owner') throw new HttpError(403, 'Only the owner can add an admin.');
    const pass = goodPassword(p.password);
    let id;
    try {
      id = await rpc('staff_add', { p_name: name, p_email: email, p_role: role, p_pass: pass, p_perms: role === 'admin' ? {} : cleanPerms({ view: true, confirm: true, pack: true, handover: true }) });
    } catch (e) {
      throw sameEmail(e);
    }
    await note(user.name, `added ${name} as ${role}`);
    return { ...(await team()), id };
  },
  async me(req, user) {
    const { old, name, email } = req.body || {};
    const next = nameAndEmail(name, email);
    if (!(await rpc('staff_check', { p_id: user.id, p_pass: String(old || '').slice(0, 72) }))) {
      await new Promise(r => setTimeout(r, 600));
      throw new HttpError(400, 'Your current password is not right.');
    }
    await saveDetails(user.id, next);
    await note(next.name, 'changed their own name or login email');
    return next;
  },
  async password(req, user, res) {
    const { old, password } = req.body || {};
    const next = goodPassword(password);
    if (!(await rpc('staff_check', { p_id: user.id, p_pass: String(old || '').slice(0, 72) }))) {
      await new Promise(r => setTimeout(r, 600));
      throw new HttpError(400, 'Your current password is not right.');
    }
    const version = await rpc('staff_set_password', { p_id: user.id, p_pass: next });
    startSession(res, user.id, version);          // stay logged in here; every other device is logged out
    await note(user.name, 'changed their own password');
    return { ok: true };
  },
};

const pick = (table, req) => {
  const r = String((req.query && req.query.r) || '');
  if (!Object.hasOwn(table, r)) throw new HttpError(404, 'Unknown request.');
  return table[r];
};

export default route({
  GET: req => pick(get, req)(req, req.user),
  POST: (req, res) => pick(post, req)(req, req.user, res),

  PUT: req => pick({
    async settings(rq, user) {
      need(user, 'store');
      const now = await getSettings();
      const body = rq.body || {};
      const next = typeof body.open === 'boolean' ? { ...now, open: body.open } : cleanSettings(body.settings || {}, now);
      await upsert('settings', { id: 'retreat', data: next, updated_at: new Date().toISOString() });
      await note(user.name, typeof body.open === 'boolean' ? `${body.open ? 'opened' : 'closed'} the retreat store` : 'changed the retreat settings');
      return { settings: next, taking: taking(next) };
    },
  }, req)(req, req.user),

  PATCH: req => pick({
    async products(rq, user) {
      need(user, 'stock', 'products');
      const { id, opt, on } = rq.body || {};
      const [p] = await select('products', `id=${eq(String(id))}`);
      const o = p && p.opts.find(x => x.id === opt);
      if (!o) throw new HttpError(404, 'That product no longer exists. Refresh the page.');
      o.on = Boolean(on);
      await update('products', `id=${eq(p.id)}`, { opts: p.opts });
      await note(user.name, `marked ${o.label ? p.name + ', ' + o.label : p.name} ${on ? 'on sale' : 'sold out'}`);
      return { products: await getProducts() };
    },
    async team(rq, user) {
      need(user, 'team');
      const { id, perms, password, name, email } = rq.body || {};
      const p = await personToChange(id, user);
      if (password !== undefined) {
        await rpc('staff_set_password', { p_id: p.id, p_pass: goodPassword(password) });
        await note(user.name, `set a new password for ${p.name}`);
      } else if (perms && p.role === 'manager') {
        await update('staff', `id=${eq(p.id)}`, { perms: cleanPerms(perms) });
        await note(user.name, `changed what ${p.name} can do`);
      } else if (name !== undefined) {
        await saveDetails(p.id, nameAndEmail(name, email));
        await note(user.name, `changed the details of ${p.name}`);
      }
      return team();
    },
  }, req)(req, req.user),

  DELETE: req => pick({
    async products(rq, user) {
      need(user, 'products');
      const [gone] = await remove('products', `id=${eq(String(rq.query.id))}`);
      if (gone) { await removeImage(gone.img); await note(user.name, `deleted ${gone.name}`); }
      return { products: await getProducts() };
    },
    async team(rq, user) {
      need(user, 'team');
      const p = await personToChange(rq.query.id, user);
      await remove('staff', `id=${eq(p.id)}`);
      await note(user.name, `removed ${p.name}`);
      return team();
    },
  }, req)(req, req.user),
}, { admin: true });
