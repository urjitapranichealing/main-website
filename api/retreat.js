// PUBLIC: the retreat store
//   GET                                                       -> { settings, taking, products }
//   POST { do: 'order', name, phone, email, items, expect }   -> what Razorpay's payment window needs
//   POST { do: 'verify', token, paymentId, signature }        -> { order }   after a payment
//   POST { do: 'check', token }                               -> { order }   e.g. the page was closed while paying
//   POST { do: 'find', phone, no }                            -> { order }
import crypto from 'node:crypto';
import { route, HttpError, clean } from './_lib/http.js';
import { select, insert, update, remove, eq } from './_lib/db.js';
import { razorpay, razorpayReady, keyId, isLive, goodPaymentSignature, syncOrder } from './_lib/razorpay.js';
import { getSettings, getProducts, schedule, sellable, leftOf, taking, normalPhone, orderNo, itemName, forCustomer } from './_lib/shop.js';

const MAX_QTY = 500;           // customers may order as many as they like; this only stops typing mistakes
const NOT_FOUND = 'We could not find this order. Check the mobile number and order number, or message us on WhatsApp.';

async function catalogue() {
  const [settings, products] = await Promise.all([getSettings(), getProducts()]);
  return {
    settings: { ...settings, open: undefined, when: schedule(settings) },
    taking: taking(settings) && razorpayReady(),
    test: razorpayReady() && !isLive(),
    products: products.filter(p => p.shown).map(({ id, cat, name, about, img, opts }) => ({ id, cat, name, about, img, opts })),
  };
}

async function byToken(token) {
  const t = clean(token, 80);
  const [row] = t ? await select('orders', `token=${eq(t)}`) : [];
  if (!row) throw new HttpError(404, NOT_FOUND);
  return row;
}

const actions = {
  async order(body) {
    const cat = await catalogue();
    if (!cat.taking) throw new HttpError(409, razorpayReady() ? 'Retreat orders are closed now.' : 'Online payment is not connected yet.');

    const name = clean(body.name, 80);
    if (!name) throw new HttpError(400, 'Please enter your name.');
    const phone = normalPhone(body.phone);
    const email = clean(body.email, 120);
    if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Please check the email address, or leave it empty.');

    // Names and prices always come from the database, never from the browser.
    const wanted = Array.isArray(body.items) ? body.items.slice(0, 100) : [];
    const items = [];
    for (const w of wanted) {
      const p = cat.products.find(x => x.id === (w && w.id));
      const o = p && p.opts.find(x => x.id === w.opt);
      const qty = Math.floor(Number(w && w.qty));
      if (!(qty >= 1)) continue;
      if (!o || !sellable(o)) {
        throw new HttpError(409, `${p ? (o ? itemName(p, o) : p.name) : 'One product'} is not available any more. Please check your cart.`);
      }
      if (qty > MAX_QTY) throw new HttpError(400, `For more than ${MAX_QTY} of one product, please message us on WhatsApp.`);
      const same = items.filter(i => i.id === p.id && i.opt === o.id).reduce((t, i) => t + i.qty, 0), left = leftOf(o);
      if (left !== null && qty + same > left) throw new HttpError(409, `Only ${left} of ${itemName(p, o)} ${left === 1 ? 'is' : 'are'} left. We changed your cart, please check it.`);
      items.push({ id: p.id, opt: o.id, full: itemName(p, o), qty, price: o.price });
    }
    if (!items.length) throw new HttpError(400, 'Your cart is empty.');
    const total = items.reduce((t, i) => t + i.price * i.qty, 0);
    if (Number(body.expect) !== total) throw new HttpError(409, 'A price changed since you opened this page. Please check your cart again.');

    const hourAgo = new Date(Date.now() - 3600e3).toISOString();
    const recent = await select('orders', `select=id&phone=${eq(phone)}&status=eq.unpaid&created_at=gt.${hourAgo}&limit=20`);
    if (recent.length >= 15) throw new HttpError(429, 'Too many tries with this number. Please wait a while or message us on WhatsApp.');

    const token = crypto.randomBytes(24).toString('base64url');
    const row = await insert('orders', { token, live: isLive(), name, phone, email, items, total });
    let rz;
    try {
      rz = await razorpay('POST', '/orders', {
        amount: total * 100, currency: 'INR', receipt: orderNo(row.id),
        notes: { order: orderNo(row.id), name, phone },
      });
    } catch (e) {
      await remove('orders', `id=${eq(row.id)}&status=eq.unpaid`);
      throw e;
    }
    await update('orders', `id=${eq(row.id)}`, { rzp_order_id: rz.id });
    return { token, key: keyId(), orderId: rz.id, amount: rz.amount, currency: rz.currency, no: orderNo(row.id), name, email, contact: '+' + phone };
  },

  async verify(body) {
    const row = await byToken(body.token);
    if (!goodPaymentSignature(row.rzp_order_id, clean(body.paymentId, 60), body.signature)) {
      throw new HttpError(400, 'We could not confirm this payment. If money was taken, message us on WhatsApp.');
    }
    return { order: forCustomer(await syncOrder(row)) };
  },

  async check(body) {
    const row = await byToken(body.token);
    return { order: forCustomer(row.status === 'unpaid' ? await syncOrder(row) : row) };
  },

  async find(body) {
    const phone = normalPhone(body.phone);
    const id = clean(body.no, 20).replace(/\D/g, '');
    const [row] = id && id.length < 12 ? await select('orders', `id=${eq(id)}&phone=${eq(phone)}&live=is.${isLive()}`) : [];
    if (!row) throw new HttpError(404, NOT_FOUND);
    const now = row.status === 'unpaid' ? await syncOrder(row) : row;
    if (now.status === 'unpaid') throw new HttpError(404, 'This order was not paid, so there is nothing to collect. You can order again.');
    return { order: forCustomer(now) };
  },
};

export default route({
  GET: catalogue,
  async POST(req) {
    const body = req.body || {};
    const fn = Object.hasOwn(actions, body.do) ? actions[body.do] : null;
    if (!fn) throw new HttpError(400, 'Unknown request.');
    return fn(body);
  },
});
