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
  const s = { ...DEFAULTS, ...(row ? row.data : {}) };
  if (!Array.isArray(s.days)) s.days = everyDay(s);
  return s;
}

/** Settings saved before version 3 had one pair of times for all days. Turn them into a list of days. */
function everyDay(s) {
  const out = [];
  if (!s.first || !s.last) return out;
  for (let d = Date.parse(s.first + 'T00:00:00Z'); d <= Date.parse(s.last + 'T00:00:00Z') && out.length < 31; d += 864e5) {
    out.push({ date: new Date(d).toISOString().slice(0, 10), slots: [[s.from, s.until]] });
  }
  return out;
}

const clock = t => { const [h, m] = t.split(':').map(Number); return ((h % 12) || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? ' am' : ' pm'); };
const joined = (list, word) => (list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ` ${word} ` + list[list.length - 1]);
const times = slots => joined(slots.map(([a, b]) => `${clock(a)} to ${clock(b)}`), 'and');

/**
 * The collection days and times in words, used on the store page and in WhatsApp messages.
 *   dates "29, 30 and 31 January 2027"   datesOr "29, 30 or 31 January 2027"
 *   hours "7 am to 9 pm" when every day is the same, otherwise '' and `lines` has one line for each day
 */
export function schedule(s) {
  const days = s.days.filter(d => d.slots.length);
  const at = d => new Date(d.date + 'T00:00:00Z');
  const month = d => at(d).toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' });
  const year = d => d.date.slice(0, 4);
  const say = word => {
    // days of one month share its name: "30 and 31 January", then "1 February 2027"
    const groups = [];
    days.forEach(d => { const k = d.date.slice(0, 7), g = groups[groups.length - 1]; if (g && g.k === k) g.days.push(d); else groups.push({ k, days: [d] }); });
    const lastYear = days.length ? year(days[days.length - 1]) : '';
    if (groups.length === 1) return `${joined(groups[0].days.map(d => String(at(d).getUTCDate())), word)} ${month(days[0])} ${lastYear}`;
    return joined(days.map((d, i) => `${at(d).getUTCDate()} ${month(d)}${year(d) !== lastYear || i === days.length - 1 ? ' ' + year(d) : ''}`), word);
  };
  const first = days.length ? JSON.stringify(days[0].slots) : '';
  const same = days.every(d => JSON.stringify(d.slots) === first);
  return {
    dates: say('and'), datesOr: say('or'), one: days.length === 1,
    hours: days.length && same ? times(days[0].slots) : '',
    lines: same ? [] : days.map(d => `${at(d).getUTCDate()} ${month(d)}: ${times(d.slots)}`),
  };
}

/** Closing times are typed in Indian time. */
export function taking(s) {
  if (!s.open) return false;
  return !s.closes || Date.now() < new Date(s.closes + ':00+05:30').getTime();
}

export const getProducts = () => select('products', 'select=id,cat,name,about,img,shown,position,opts,updated_at&order=cat,position,name');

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

/** Is this size for sale right now? No quantity set means it keeps selling without a limit. */
export const leftOf = o => (o.left === null || o.left === undefined ? null : Number(o.left));
export const sellable = o => o.price !== null && o.on !== false && leftOf(o) !== 0;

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
