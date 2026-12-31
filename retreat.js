/* ============================================================
   URJITA: retreat store (urjitapranichealing.com/retreat)
   Products and prices come from the admin. Nothing to edit here.
   ============================================================ */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const view = $('view');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => '₹' + Number(n).toLocaleString('en-IN');

  /* ---------- small memory on this phone: the cart, the name, the last order ---------- */
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem('urjita-retreat-' + k)); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { if (v == null) localStorage.removeItem('urjita-retreat-' + k); else localStorage.setItem('urjita-retreat-' + k, JSON.stringify(v)); } catch (e) { /* private window */ } },
  };
  let cart = store.get('cart', {});            // { 'productId:sizeId': quantity }
  let me = store.get('me', { name: '', phone: '', email: '' });
  let data = null, cat = 'all', picked = {}, lastOrder = null, busy = false, flash = '';

  const WA = (window.URJITA_CONFIG && window.URJITA_CONFIG.whatsapp) || '918446339272';
  const waLink = text => 'https://wa.me/' + WA + (text ? '?text=' + encodeURIComponent(text) : '');
  $('wa').href = waLink();
  if (/^91\d{10}$/.test(WA)) $('wa-n').textContent = '+91 ' + WA.slice(2, 7) + ' ' + WA.slice(7);

  async function api(body) {
    let res, out = {};
    try {
      res = await fetch('/api/retreat', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
      out = await res.json().catch(() => ({}));
    } catch (e) { throw Object.assign(new Error('No internet connection. Please try again.'), { offline: true }); }
    if (!res.ok) throw Object.assign(new Error(out.error || 'Something went wrong. Please try again.'), { status: res.status });
    return out;
  }

  /* ---------- dates and words ---------- */
  // The dates and times come ready in words from the server: see schedule() in api/_lib/shop.js
  const dates = or => (or ? data.settings.when.datesOr : data.settings.when.dates);
  const anyDay = () => (data.settings.when.hours ? ` Collect ${data.settings.when.one ? '' : 'any day '}from ${data.settings.when.hours}.` : '');
  const eachDay = () => (data.settings.when.lines.length ? `<div class="days"><b>Collection times</b>${data.settings.when.lines.map(l => `<div>${esc(l)}</div>`).join('')}</div>` : '');
  const place = () => data.settings.venue || data.settings.city;
  const extra = () => (data.settings.note ? ' ' + data.settings.note.replace(/\.$/, '') + '.' : '');

  const CATS = [['salts', 'Bath salts'], ['aura', 'Aura sprays'], ['vastu', 'Vastu sprays'], ['crystal', 'Crystal sprays'], ['oils', 'Essential oils']];
  const USE = {
    salts: 'After bathing and rinsing off the soap, apply 3 to 4 tablespoons to wet skin. Breathe deeply for 3 minutes, then wash all the salt away with water.',
    aura: 'Hold the bottle 6 to 7 inches away and spray around your body. You can also lightly spray pillows, crystals and personal items, a room or your car.',
    vastu: 'Spray around corners, doorways and entry points. Use it after cleaning, rearranging or moving into a space.',
    crystal: 'Lightly spray on or around your crystals, then let them air dry.',
    oils: 'Apply to the wrists and other pulse points before meditation, relaxation or journaling.',
    foot: 'Dissolve 2 to 3 tablespoons in warm water and soak your feet for 15 to 20 minutes.',
    metaoil: 'Apply to pulse points, the heart centre or forehead before meditation or relaxation.',
  };
  const CARE = 'Do not apply on cuts or wounds, as it may cause irritation or burning. Ask your healthcare provider first if you are pregnant or breastfeeding. ';

  /* ---------- cart ---------- */
  const MAX = 500;
  const canBuy = o => o.price !== null && o.on && o.left !== 0;
  const most = o => Math.min(MAX, o.left == null ? MAX : o.left);              // the most one person can add
  const capped = (o, n) => (o.left != null && n > 0 && n >= o.left ? `only ${o.left} left` : '');
  const sizeOf = key => { const [p, o] = key.split(':'), x = data.products.find(v => v.id === p); return x && x.opts.find(v => v.id === o); };
  /** Forget products that are gone and lower quantities to what is left. */
  function trimCart() {
    for (const k of Object.keys(cart)) { const o = sizeOf(k); if (!o || !canBuy(o)) delete cart[k]; else cart[k] = Math.min(cart[k], most(o)); }
    store.set('cart', cart);
  }
  function lines() {
    const out = [];
    for (const p of data.products) for (const o of p.opts) {
      const key = p.id + ':' + o.id, qty = cart[key];
      if (qty > 0 && canBuy(o)) out.push({ key, p, o, qty, full: o.label ? p.name + ', ' + o.label : p.name });
    }
    return out;
  }
  const total = () => lines().reduce((t, l) => t + l.qty * l.o.price, 0);
  const count = () => lines().reduce((t, l) => t + l.qty, 0);
  function setQty(key, n) {
    n = Math.max(0, Math.min(sizeOf(key) ? most(sizeOf(key)) : 0, Math.floor(Number(n)) || 0));
    if (n) cart[key] = n; else delete cart[key];
    store.set('cart', cart);
  }

  /* ---------- screens ---------- */
  const stepper = (key, qty, small) => `<div class="step${small ? ' s' : ''}"><button type="button" data-q="-1" data-key="${esc(key)}" aria-label="One less">−</button><input type="number" inputmode="numeric" min="0" max="${MAX}" value="${qty}" data-key="${esc(key)}" aria-label="How many"><button type="button" data-q="1" data-key="${esc(key)}" aria-label="One more"${qty >= most(sizeOf(key)) ? ' disabled' : ''}>+</button></div>`;
  const back = (to, text) => `<div><button type="button" class="txt" data-go="${to}">← ${text}</button></div>`;

  function card(p) {
    const priced = p.opts.filter(o => o.price !== null);
    const buy = priced.filter(canBuy);
    const many = priced.length > 1;
    const min = Math.min(...priced.map(o => o.price)), max = Math.max(...priced.map(o => o.price));
    const one = priced[0];
    const key = one && p.id + ':' + one.id;
    let act;
    if (!priced.length) act = '<div class="sold">Coming soon</div>';
    else if (!buy.length) act = '<div class="sold">Sold out</div>';
    else if (many) act = `<button type="button" class="btn line" data-go="product/${esc(p.id)}">Choose</button>`;
    else if (cart[key]) act = stepper(key, cart[key]);
    else act = `<button type="button" class="btn" data-q="1" data-key="${esc(key)}">Add to cart</button>`;
    const price = !priced.length ? '' : many ? (min === max ? money(min) : `${money(min)} to ${money(max)}`) : money(one.price);
    return `<article class="card${buy.length ? '' : ' out'}"><button type="button" class="pic" data-go="product/${esc(p.id)}" aria-label="See ${esc(p.name)}">${p.img ? `<img src="${esc(p.img)}" alt="" loading="lazy" width="480" height="600">` : ''}</button>
      <div class="in"><b>${esc(p.name)}</b><div><span class="price">${price}</span> <span class="unit">${many || !one ? '' : esc([one.label, capped(one, cart[key])].filter(Boolean).join(', '))}</span></div><div class="act">${act}</div></div></article>`;
  }

  const screens = {
    products() {
      const s = data.settings;
      const groups = CATS.map(([id, title]) => ({ id, title, items: data.products.filter(p => p.cat === id) })).filter(g => g.items.length);
      return `<div class="stack" style="gap:22px">
        <section class="hero"><div><h1>Order now, collect at the retreat.</h1><p>${esc(dates())} at ${esc(place())}.${esc(anyDay())}${esc(extra())}</p>${eachDay()}<button type="button" class="txt" data-go="find">Already ordered? Find my order</button></div><img src="/images/retreat/banner.jpg" alt="Urjita bath salts, sprays and oils arranged on garden stones" width="1079" height="674"></section>
        <div class="chips" role="group" aria-label="Product types">${[{ id: 'all', title: 'All' }, ...groups].map(g => `<button type="button" class="chip" data-cat="${g.id}" aria-pressed="${cat === g.id}">${g.title}</button>`).join('')}</div>
        <div class="groups">${groups.filter(g => cat === 'all' || cat === g.id).map(g => `<section class="group${g.items.length < 3 ? ' n' + g.items.length : ''}"><h2>${g.title}</h2><div class="cards">${g.items.map(card).join('')}</div></section>`).join('') || '<p class="soft">No products to show yet.</p>'}</div></div>`;
    },
    product(id) {
      const p = data.products.find(x => x.id === id);
      if (!p) return go('products');
      const o = p.opts.find(x => x.id === picked[id] && canBuy(x)) || p.opts.find(canBuy);
      const key = o && p.id + ':' + o.id, qty = o ? cart[key] || 0 : 0;
      const sizes = p.opts.length > 1
        ? `<div class="sizes" role="group" aria-label="Size or type">${p.opts.map(x => `<button type="button" class="size" data-size="${esc(x.id)}" data-p="${esc(p.id)}" aria-pressed="${x === o}"${canBuy(x) ? '' : ' disabled'}><b>${esc(x.label)}</b><span>${x.price === null ? 'Price coming soon' : canBuy(x) ? money(x.price) : 'Sold out'}</span></button>`).join('')}</div>`
        : `<div><span class="price big">${p.opts[0].price === null ? 'Price coming soon' : money(p.opts[0].price)}</span> <span class="soft">${esc(p.opts[0].label)}</span></div>`;
      const buy = !o ? `<div class="sold">${p.opts.some(x => x.price !== null) ? 'Sold out' : 'Not available now'}</div>`
        : qty ? `${stepper(key, qty)}${capped(o, qty) ? `<p class="soft small">${capped(o, qty)[0].toUpperCase() + capped(o, qty).slice(1)}</p>` : ''}<button type="button" class="btn" data-go="cart">Go to cart</button>`
          : `<button type="button" class="btn" data-q="1" data-key="${esc(key)}">Add to cart, ${money(o.price)}</button>`;
      return `<div class="stack" style="gap:14px">${back('products', 'All products')}<div class="one">${p.img ? `<img src="${esc(p.img)}" alt="${esc(p.name)}">` : ''}<div>
        <h1>${esc(p.name)}</h1><p class="soft">${esc(p.about)}</p>${sizes}${buy}
        <div class="use"><h2>How to use</h2><p>${USE[p.id] || USE[p.cat]}</p></div>
        <p class="soft small">${p.cat === 'salts' ? CARE : ''}Our products support your practice and are not medical treatments.</p></div></div></div>`;
    },
    cart() {
      const ls = lines();
      if (!ls.length) return `<div class="stack narrow"><h1>Your cart</h1><p class="soft">Nothing here yet.</p><div><button type="button" class="btn" data-go="products">See products</button></div></div>`;
      return `<div class="stack narrow"><h1>Your cart</h1>${ls.map(l => `<div class="li"><img src="${esc(l.p.img)}" alt=""><div><b>${esc(l.p.name)}</b><div class="soft">${l.o.label ? esc(l.o.label) + ', ' : ''}${money(l.o.price)} each${capped(l.o, l.qty) ? ', ' + capped(l.o, l.qty) : ''}</div>${stepper(l.key, l.qty, true)}</div><span class="price">${money(l.qty * l.o.price)}</span></div>`).join('')}
        <div class="tot"><b>Total</b><span class="price big">${money(total())}</span></div>
        <button type="button" class="btn" data-go="details">Continue</button><button type="button" class="btn line" data-go="products">Add more products</button></div>`;
    },
    details() {
      if (!count()) return go('cart');
      return `<form class="stack narrow" id="details" novalidate>${back('cart', 'Cart')}<h1>Who is this for?</h1>
        <label class="f">Name<input type="text" id="d-name" autocomplete="name" maxlength="80" value="${esc(me.name)}"></label>
        <label class="f">Mobile number<input type="tel" id="d-phone" autocomplete="tel" maxlength="20" value="${esc(me.phone)}"><small>We message you here about your order.</small></label>
        <label class="f">Email (optional)<input type="email" id="d-email" autocomplete="email" maxlength="120" value="${esc(me.email)}"></label>
        <div class="box"><b>Collect at the retreat</b><div class="soft">${esc(place())}. ${esc(dates(true))}${data.settings.when.hours ? ', ' + esc(data.settings.when.hours) : ''}.${esc(extra())} We do not courier retreat orders.</div>${eachDay()}</div>
        <p class="err" id="d-err" role="alert" hidden></p>
        <button type="submit" class="btn" id="d-pay">Pay ${money(total())}</button>
        <p class="soft small">By paying you agree to our <a href="/policies" target="_blank" rel="noopener">terms, privacy and refund policy</a>.</p></form>`;
    },
    checking() {
      return '<div class="stack narrow"><h1>Checking your payment…</h1><p class="soft">This takes a few seconds. Please keep this page open.</p></div>';
    },
    slow() {
      return `<div class="stack narrow"><h1>We are still waiting for your bank.</h1><p class="soft">If money left your account, your order is safe. Press the button in a minute to check again. Please do not pay a second time.</p><button type="button" class="btn" data-act="again">Check again</button><a class="btn line" href="${esc(waLink('Hello Urjita, I paid for a retreat order but I do not see the confirmation yet.'))}">Message us on WhatsApp</a><div><button type="button" class="txt" data-act="forget">I did not pay. Go back to my cart</button></div></div>`;
    },
    paid() {
      const o = lastOrder;
      if (!o) return go('products');
      const rows = o.items.map(i => `<div class="r"><span>${esc(i.full)} × ${i.qty}</span><span>${money(i.qty * i.price)}</span></div>`).join('');
      if (o.status === 'refunded' || o.status === 'refunding') return `<div class="stack narrow"><h1>This order was refunded.</h1><p class="soft">Order ${esc(o.no)}, ${money(o.total)}. The money goes back to the account you paid from.</p><button type="button" class="btn" data-go="products">See products</button></div>`;
      if (o.done === 4) return `<div class="stack narrow"><h1>You have collected this order.</h1><div class="box">${rows}</div><button type="button" class="btn" data-go="products">See products</button></div>`;
      const steps = ['Paid', 'Confirmed', 'Packed', 'Collected'].map((t, i) => `<div class="r"><span>${t}</span>${i < o.done ? '<span class="done">Done</span>' : '<span class="soft">Waiting</span>'}</div>`).join('');
      const text = `Hello Urjita, I have paid for retreat order ${o.no} (${money(o.total)}). My collection code is ${o.code}.`;
      return `<div class="stack narrow"><h1>${o.done === 3 ? 'Ready to collect' : 'Paid. Your order is in.'}</h1>
        <div class="code"><div>Show this code at the Urjita stall</div><strong>${esc(o.code)}</strong><span>Order ${esc(o.no)}</span></div>
        <p class="soft">Collect it at ${esc(place())} on ${esc(dates(true))}${data.settings.when.hours ? ', any time from ' + esc(data.settings.when.hours) : ''}.${esc(extra())} Take a screenshot of this page so the code is handy.</p>${eachDay()}
        <div class="box">${rows}<div class="r"><b>Paid</b><b>${money(o.total)}</b></div></div><div class="box">${steps}</div>
        <a class="btn" href="${esc(waLink(text))}">Send my order to Urjita on WhatsApp</a>
        <button type="button" class="btn line" data-act="refresh">Check if it is ready</button>
        <div style="text-align:center"><button type="button" class="txt" data-go="products">Order something else</button></div></div>`;
    },
    failed() {
      return `<div class="stack narrow"><h1>The payment did not go through.</h1><p class="soft">No order was placed and your cart is safe. If your bank shows money taken, it normally goes back by itself. Message us if it does not.</p><button type="button" class="btn" data-go="details">Try again</button><button type="button" class="btn line" data-go="cart">Back to cart</button><p>Need help? <a href="${esc(waLink('Hello Urjita, my retreat payment did not go through.'))}">Message us on WhatsApp</a></p></div>`;
    },
    find() {
      return `<form class="stack narrow" id="find" novalidate>${back('products', 'All products')}<h1>Find my order</h1>
        <label class="f">Mobile number you ordered with<input type="tel" id="f-phone" autocomplete="tel" maxlength="20" value="${esc(me.phone)}"></label>
        <label class="f">Order number<input type="text" id="f-no" maxlength="20" placeholder="AR-1001"></label>
        <p class="err" id="f-err" role="alert" hidden></p><button type="submit" class="btn">Find it</button>
        <p class="soft">Your order number was on the page after you paid. Cannot find it? <a href="${esc(waLink('Hello Urjita, I cannot find my retreat order number.'))}">Ask us on WhatsApp</a>.</p></form>`;
    },
    closed() {
      return `<div class="stack narrow"><img src="/images/lotus.png" alt="" style="width:170px;height:auto"><h1>Retreat orders are closed.</h1><p class="soft">Thank you for being part of the ${esc(data.settings.name)}. You can still order from our regular shop.</p><div><a class="btn" href="/shop">Go to the shop</a></div><div><button type="button" class="txt" data-go="find">Find an order I placed</button></div></div>`;
    },
  };

  function route() {
    let [name, arg] = decodeURIComponent(location.hash.slice(1)).split('/');
    if (!Object.hasOwn(screens, name)) name = 'products';
    if (!data.taking && !['find', 'paid', 'checking', 'slow'].includes(name)) name = 'closed';
    return [name, arg];
  }
  function go(to) {
    if (location.hash.slice(1) === to) draw(true); else location.hash = to;
    return '';
  }
  function draw(moved) {
    if (!data) return;
    const [name, arg] = route();
    const html = screens[name](arg);
    if (!html) return;                         // that screen sent us somewhere else
    view.innerHTML = (flash ? `<p class="err narrow" role="alert" style="margin-bottom:18px">${esc(flash)}</p>` : '') + html;
    if (!['details'].includes(name)) flash = '';
    const n = data.taking ? count() : 0;
    $('cart-n').textContent = n;
    $('cart-btn').hidden = !data.taking || !['products', 'product'].includes(name);
    $('bar').hidden = !(n && name === 'products');
    $('bar-text').innerHTML = `${n} item${n === 1 ? '' : 's'}, <b>${money(data.taking ? total() : 0)}</b>`;
    if (moved) { window.scrollTo(0, 0); view.focus({ preventScroll: true }); }
  }
  window.addEventListener('hashchange', () => draw(true));
  const fail = (id, msg) => { const e = $(id); if (e) { e.textContent = msg; e.hidden = false; e.scrollIntoView({ block: 'center' }); } };

  /* ---------- paying ---------- */
  function loadRazorpay() {
    if (window.Razorpay) return Promise.resolve();
    return new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = 'https://checkout.razorpay.com/v1/checkout.js';
      s.onload = ok;
      s.onerror = () => { s.remove(); no(new Error('The payment window could not open. Check your internet connection and try again.')); };
      document.head.appendChild(s);
    });
  }
  function finished(order) {
    lastOrder = order;
    store.set('last', { ...store.get('pending', store.get('last', {})) });
    store.set('pending', null);
    cart = {}; store.set('cart', cart);
    api().then(d => { data = d; }, () => {});          // the quantities left have changed
    go('paid');
  }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  /** Ask our server (which asks Razorpay) until the payment shows up, or give up politely. */
  async function settle(pay, tries, patient) {
    const pending = store.get('pending');
    if (!pending) return go('cart');
    go('checking');
    for (let i = 0; i < tries; i++) {
      if (i) await wait(Math.min(1500 + i * 700, 5000));
      try {
        const out = await api(pay && i < 2 ? { do: 'verify', token: pending.token, ...pay } : { do: 'check', token: pending.token });
        if (out.order.status !== 'unpaid') return finished(out.order);
      } catch (e) { if (e.status === 404) { store.set('pending', null); return go('cart'); } }
    }
    go(pay || patient ? 'slow' : 'failed');
  }

  async function pay(form) {
    if (busy) return;
    me = { name: $('d-name').value.trim(), phone: $('d-phone').value.trim(), email: $('d-email').value.trim() };
    store.set('me', me);
    $('d-err').hidden = true;
    if (!me.name) return fail('d-err', 'Please enter your name.');
    if (me.phone.replace(/\D/g, '').length < 10) return fail('d-err', 'Please enter a 10-digit mobile number.');
    busy = true;
    const btn = $('d-pay'), label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Opening payment…';
    try {
      const [o] = await Promise.all([
        api({ do: 'order', ...me, expect: total(), items: lines().map(l => ({ id: l.p.id, opt: l.o.id, qty: l.qty })) }),
        loadRazorpay(),
      ]);
      store.set('pending', { token: o.token, no: o.no, at: Date.now() });
      let answered = false, tried = false;
      const box = new window.Razorpay({
        key: o.key, order_id: o.orderId, amount: o.amount, currency: o.currency,
        name: 'Urjita Pranic Upchar Kendra', description: 'Retreat order ' + o.no,
        image: location.origin + '/images/urjita-logo.png',
        prefill: { name: o.name, contact: o.contact, email: o.email || undefined },
        theme: { color: '#B2185F' },
        handler: r => { answered = true; settle({ paymentId: r.razorpay_payment_id, signature: r.razorpay_signature }, 8); },
        modal: { ondismiss: () => { if (!answered) settle(null, tried ? 3 : 1); }, confirm_close: true },
      });
      box.on('payment.failed', () => { tried = true; });
      box.open();
    } catch (e) {
      if (e.status === 409) {                  // a price or stock change: load the new list and show the cart
        try { data = await api(); trimCart(); } catch (x) { /* keep the old one */ }
        flash = e.message;
        go(data.taking ? 'cart' : 'closed');
      } else fail('d-err', e.message);
    } finally {
      busy = false;
      if (btn.isConnected) { btn.disabled = false; btn.textContent = label; }
    }
  }

  async function find() {
    if (busy) return;
    $('f-err').hidden = true;
    const phone = $('f-phone').value.trim(), no = $('f-no').value.trim();
    if (!no.replace(/\D/g, '')) return fail('f-err', 'Please enter your order number, such as AR-1001.');
    busy = true;
    try { lastOrder = (await api({ do: 'find', phone, no })).order; store.set('last', { phone, no: lastOrder.no }); go('paid'); }
    catch (e) { fail('f-err', e.message); } finally { busy = false; }
  }
  async function refresh() {
    const l = store.get('last');
    if (!l || busy) return;
    busy = true;
    try { lastOrder = (await api(l.token ? { do: 'check', token: l.token } : { do: 'find', phone: l.phone, no: l.no })).order; draw(); }
    catch (e) { /* keep showing what we have */ } finally { busy = false; }
  }

  /* ---------- clicks ---------- */
  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !data) return;
    const d = b.dataset;
    if (d.go) go(d.go);
    else if (d.cat) { cat = d.cat; draw(); }
    else if (d.size) { picked[d.p] = d.size; draw(); }
    else if (d.q) { setQty(d.key, (cart[d.key] || 0) + Number(d.q)); draw(); const f = view.querySelector(`[data-key="${CSS.escape(d.key)}"][data-q="${d.q}"]`); if (f) f.focus({ preventScroll: true }); }
    else if (d.act === 'again') settle(null, 3, true);
    else if (d.act === 'forget') { store.set('pending', null); go('cart'); }
    else if (d.act === 'refresh') { b.textContent = 'Checking…'; refresh(); }
    else if (b.id === 'cart-btn' || b.id === 'bar-btn') go('cart');
  });
  document.addEventListener('change', e => { if (e.target.dataset && e.target.dataset.key) { setQty(e.target.dataset.key, e.target.value); draw(); } });
  document.addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'details') pay(e.target); if (e.target.id === 'find') find(); });

  /* ---------- start ---------- */
  (async function start() {
    try { data = await api(); } catch (e) {
      view.innerHTML = `<div class="stack narrow"><h1>The store could not open.</h1><p class="soft">${esc(e.message)}</p><div><a class="btn" href="/retreat">Try again</a></div></div>`;
      return;
    }
    const s = data.settings;
    $('r-name').textContent = s.name + ' store';
    $('r-city').textContent = s.city || '';
    document.title = s.name + ' store | Urjita';
    $('test').hidden = !data.test;
    trimCart();
    const [name] = route();
    const pending = store.get('pending');       // the page was closed or reloaded while paying
    if (pending) {
      try {
        const out = await api({ do: 'check', token: pending.token });
        if (out.order.status !== 'unpaid') return finished(out.order);
      } catch (e) { if (e.status === 404) store.set('pending', null); }
      if (['checking', 'slow'].includes(name) && store.get('pending')) return go('slow');
      if (Date.now() - (pending.at || 0) > 3600e3) store.set('pending', null);
    }
    if (name === 'paid') {
      const l = store.get('last');
      try { if (l) lastOrder = (await api(l.token ? { do: 'check', token: l.token } : { do: 'find', phone: l.phone, no: l.no })).order; } catch (e) { /* show products */ }
    } else if (name === 'checking' || name === 'slow' || name === 'failed') { location.hash = 'products'; }
    draw(true);
  })();
})();
