// Razorpay calls this address by itself after every payment, even if the customer closed the page.
// Address to type in Razorpay: https://urjitapranichealing.com/api/payment-hook
// We only use the message as a nudge: syncOrder() then asks Razorpay what really happened.
import { goodWebhookSignature, webhookReady, orderByRazorpayId, syncOrder } from './_lib/razorpay.js';
import { upsert } from './_lib/db.js';

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export function GET() {
  return reply(200, { ok: true, ready: webhookReady() });
}

export async function POST(request) {
  const raw = await request.text();                         // the signature covers the exact text, so read it unparsed
  if (!goodWebhookSignature(raw, request.headers.get('x-razorpay-signature'))) return reply(400, { error: 'Bad signature' });
  try {
    const msg = JSON.parse(raw);
    const p = msg.payload || {};
    const orderId = (p.payment && p.payment.entity && p.payment.entity.order_id) || (p.order && p.order.entity && p.order.entity.id);
    const order = orderId ? await orderByRazorpayId(orderId) : null;   // payments from the other Razorpay store page are ignored
    if (order) await syncOrder(order);
    await upsert('settings', { id: 'hook', data: { at: new Date().toISOString(), event: String(msg.event || '') } });
    return reply(200, { ok: true });
  } catch (e) {
    console.error('Payment message failed:', e && e.message);
    return reply(500, { error: 'Please send this again' });   // Razorpay tries again later
  }
}
