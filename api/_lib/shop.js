// Shared rules for the retreat store: settings, products, phone numbers and what a customer may see.
import { select, eq } from './db.js';
import { HttpError, clean } from './http.js';

export const CATS = ['salts', 'aura', 'vastu', 'crystal', 'oils'];
export const DEFAULTS = {
  name: 'Arhatic Retreat', city: 'Bangalore', first: '', last: '', venue: '', from: '07:00', until: '21:00',
  note: '', closes: '', open: true,
};

export async function getSettings() {
  const [row] = await select('settings', `id=${eq('retreat')}`);
  return { ...DEFAULTS, ...(row ? row.data : {}) };
}

/** Closing times are typed in Indian time. */
export function taking(s) {
  if (!s.open) return false;
  return !s.closes || Date.now() < new Date(s.closes + ':00+05:30').getTime();
}

export const getProducts = () => select('products', 'select=id,cat,name,about,img,shown,position,opts&order=cat,position,name');

/** Any way of typing a mobile number -> digits with country code. Indian numbers can be typed without +91. */
export function normalPhone(input) {
  const raw = clean(input, 30);
  const digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+') && !digits.startsWith('91')) {
    if (digits.length >= 8 && digits.length <= 15) return digits;
  } else {
    const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2)
      : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
    if (/^[6-9]\d{9}$/.test(ten)) return '91' + ten;
  }
  throw new HttpError(400, 'Please enter a 10-digit mobile number. If it is not an Indian number, start with + and the country code.');
}

export const orderNo = id => 'AR-' + id;
export const itemName = (p, o) => (o.label ? `${p.name}, ${o.label}` : p.name);

/** What the customer's own phone may see about their order. */
export function forCustomer(o) {
  const done = { new: 1, confirmed: 2, ready: 3, collected: 4 }[o.status] || 0;
  return {
    no: orderNo(o.id), status: o.status, done, code: ['new', 'confirmed', 'ready'].includes(o.status) ? o.code || '' : '',
    items: o.items.map(({ full, qty, price }) => ({ full, qty, price })), total: o.total,
  };
}
