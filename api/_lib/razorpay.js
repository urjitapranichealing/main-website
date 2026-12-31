// Talks to Razorpay from the server. The secret never reaches a browser.
//   RAZORPAY_KEY_ID          rzp_test_... or rzp_live_...
//   RAZORPAY_KEY_SECRET
//   RAZORPAY_WEBHOOK_SECRET  a password you make up and type in both Razorpay and Vercel
import crypto from 'node:crypto';
import { HttpError } from './http.js';
import { select, rpc, eq } from './db.js';

const env = n => String(process.env[n] || '').trim();
const BASE = process.env.URJITA_DEV_RAZORPAY || 'https://api.razorpay.com';   // the first is for local testing only

export const keyId = () => env('RAZORPAY_KEY_ID');
export const isLive = () => keyId().startsWith('rzp_live_');
export const razorpayReady = () => Boolean(keyId() && env('RAZORPAY_KEY_SECRET'));
export const webhookReady = () => Boolean(env('RAZORPAY_WEBHOOK_SECRET'));

export async function razorpay(method, path, body) {
  if (!razorpayReady()) throw new HttpError(503, 'Online payment is not connected yet. In Vercel, add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, then redeploy.');
  let res;
  try {
    res = await fetch(BASE + '/v1' + path, {
      method,
      headers: {
        Authorization: 'Basic ' + Buffer.from(keyId() + ':' + env('RAZORPAY_KEY_SECRET')).toString('base64'),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    console.error('Razorpay unreachable:', e && e.message);
    throw new HttpError(502, 'Razorpay did not answer. Please try again in a minute.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const why = (data.error && data.error.description) || 'Unknown reason';
    console.error('Razorpay error', res.status, method, path, why);
    if (res.status === 401) throw new HttpError(503, 'Razorpay refused the keys. Check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Vercel, then redeploy.');
    throw new HttpError(502, 'Razorpay said: ' + why);
  }
  return data;
}

function sameHmac(text, secret, given) {
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(text).digest('hex'));
  const got = Buffer.from(String(given || ''));
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}
export const goodPaymentSignature = (orderId, paymentId, sig) =>
  razorpayReady() && sameHmac(`${orderId}|${paymentId}`, env('RAZORPAY_KEY_SECRET'), sig);
export const goodWebhookSignature = (raw, sig) =>
  webhookReady() && sameHmac(raw, env('RAZORPAY_WEBHOOK_SECRET'), sig);

const METHODS = { upi: 'UPI', card: 'card', netbanking: 'netbanking', wallet: 'wallet', emi: 'EMI', paylater: 'pay later' };

/**
 * Asks Razorpay what really happened to an order and updates our copy. This is the ONLY place an order
 * becomes paid, so a browser can never mark its own order as paid. Safe to call any number of times.
 */
export async function syncOrder(order) {
  if (!order || !order.rzp_order_id) return order;
  const { items = [] } = await razorpay('GET', `/orders/${encodeURIComponent(order.rzp_order_id)}/payments`);

  let paid = items.find(p => p.status === 'captured' || p.status === 'refunded');
  if (!paid) {
    const waiting = items.find(p => p.status === 'authorized');
    if (waiting && waiting.amount === order.total * 100) {
      try {
        paid = await razorpay('POST', `/payments/${encodeURIComponent(waiting.id)}/capture`, { amount: waiting.amount, currency: waiting.currency });
      } catch (e) {
        paid = await razorpay('GET', `/payments/${encodeURIComponent(waiting.id)}`);   // it may have been captured a moment ago
        if (paid.status !== 'captured') return order;
      }
    }
  }
  if (!paid || paid.amount !== order.total * 100) return order;

  let row = order;
  if (order.status === 'unpaid') {
    [row] = await rpc('order_paid', { p_rzp_order: order.rzp_order_id, p_payment: paid.id, p_via: METHODS[paid.method] || paid.method || 'Razorpay' });
  }
  const refunded = paid.status === 'refunded' || Number(paid.amount_refunded || 0) >= paid.amount;
  if (refunded && row.status !== 'refunded') {
    const [moved] = await rpc('order_move', {
      p_id: row.id, p_from: ['new', 'confirmed', 'ready', 'collected', 'refunding'], p_to: 'refunded', p_what: 'Refunded through Razorpay',
    });
    row = moved || row;
  }
  return row;
}

export async function orderByRazorpayId(id) {
  const [row] = await select('orders', `rzp_order_id=${eq(id)}`);
  return row || null;
}
