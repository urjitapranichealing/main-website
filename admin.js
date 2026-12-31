/* ============================================================
   URJITA: admin
   Orders, products, retreat settings, payments, team, account.
   Events and gallery are in admin-content.js.
   The server checks every permission again; hiding a button here is only for tidiness.
   ============================================================ */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => '₹' + Number(n || 0).toLocaleString('en-IN');
  const view = $('view');
  let user = null;

  /* ---------- messages ---------- */
  let timer;
  function toast(msg, bad) {
    const t = $('toast');
    t.textContent = msg; t.classList.toggle('bad', !!bad); t.hidden = false;
    clearTimeout(timer); timer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 3200);
  }
  function busy(on, msg) { $('busy').hidden = !on; if (on) $('busy-msg').textContent = msg || 'Saving…'; }

  /* ---------- talking to the server ---------- */
  async function api(path, method = 'GET', body) {
    const opts = { method, headers: {}, credentials: 'same-origin' };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    let res, data = {};
    try { res = await fetch(path, opts); data = await res.json().catch(() => ({})); }
    catch (e) { throw new Error('Could not reach the website. Check your internet connection.'); }
    if (res.status === 401 && path !== '/api/admin/login') { showLogin('Your session ended. Please log in again.'); throw new Error('Please log in again.'); }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status });
    return data;
  }
  const S = (r, q = '') => '/api/admin/store?r=' + r + q;
  /** Runs one action: shows "Saving…", then a message, or the reason it failed. */
  async function run(msg, fn) {
    busy(true, msg);
    try { return await fn(); } catch (e) { if (user) toast(e.message, true); return null; } finally { busy(false); }
  }

  /* ---------- photos ---------- */
  function upload(dataUrl, folder, onProgress) {
    let xhr;
    const promise = new Promise((resolve, reject) => {
      xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/admin/upload');
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(Math.min(0.97, e.loaded / e.total)); };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) { /* ignore */ }
        if (xhr.status === 401) { showLogin('Your session ended. Please log in again.'); reject(new Error('Please log in again.')); return; }
        if (xhr.status < 200 || xhr.status >= 300 || !data.url) { reject(new Error(data.error || 'Upload failed. Please try again.')); return; }
        onProgress(1); resolve(data.url);
      };
      xhr.onerror = () => reject(new Error('Upload failed. Check your internet connection.'));
      xhr.onabort = () => reject(new Error('cancelled'));
      xhr.send(JSON.stringify({ imageData: dataUrl, folder }));
    });
    promise.abort = () => xhr && xhr.abort();
    return promise;
  }
  const discard = url => { if (url) api('/api/admin/upload?url=' + encodeURIComponent(url), 'DELETE').catch(() => {}); };
  function shrink(file, max = 1600, quality = 0.82) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type)) { reject(new Error('Please choose a photo (JPG or PNG).')); return; }
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This photo format is not supported. Please use a JPG or PNG.')); };
      img.src = url;
    });
  }

  /* ---------- words ---------- */
  const STATUS = { new: 'To confirm', confirmed: 'To pack', ready: 'Ready to collect', collected: 'Handed over', refunding: 'Refund in progress', refunded: 'Refunded', unpaid: 'Not paid' };
  const CATS = [['salts', 'Bath salts'], ['aura', 'Aura sprays'], ['vastu', 'Vastu sprays'], ['crystal', 'Crystal sprays'], ['oils', 'Essential oils']];
  const PERMS = [['view', 'See orders and customer mobile numbers'], ['confirm', 'Confirm orders'], ['pack', 'Mark orders packed'], ['handover', 'Hand over orders at the stall'], ['stock', 'Mark products sold out or back on sale'], ['products', 'Add or edit products and prices'], ['events', 'Edit events and the photo gallery'], ['store', 'Open or close the store'], ['payments', 'See payments and sales'], ['export', 'Download the order list']];
  const pill = s => `<span class="pill st-${s}">${STATUS[s] || s}</span>`;
  const when = iso => iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '';
  const itemsText = o => o.items.map(i => `${i.full} × ${i.qty}`).join('; ');
  const phone = p => (/^91\d{10}$/.test(p) ? '+91 ' + p.slice(2, 7) + ' ' + p.slice(7) : '+' + p);
  const sw = (on, label, attrs) => `<button type="button" class="sw" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" ${attrs}></button>`;
  const chip = (on, label, attrs) => `<button type="button" class="chip" aria-pressed="${!!on}" ${attrs}>${label}</button>`;
  const hour = t => { const [h, m] = t.split(':').map(Number); return ((h % 12) || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? ' am' : ' pm'); };

  /* ---------- log in, log out ---------- */
  function showLogin(msg) {
    user = null; stopRefresh();
    $('shell').hidden = true; $('login').hidden = false; view.innerHTML = '';
    $('l-msg').textContent = msg || ''; $('l-msg').hidden = !msg;
  }
  async function enter(u) {
    user = u;
    $('login').hidden = true; $('shell').hidden = false;
    $('who').textContent = `${u.name}, ${u.role}`;
    window.dispatchEvent(new Event('urjita-login'));
    draw(true);
  }
  $('login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]');
    $('l-msg').hidden = true; btn.disabled = true;
    try {
      await api('/api/admin/login', 'POST', { email: $('l-email').value, password: $('l-pass').value });
      const s = await api('/api/admin/session');
      if (!s.loggedIn) throw new Error('Your browser did not keep the login. Please allow cookies for this website.');
      $('l-pass').value = '';
      enter(s.user);
    } catch (err) { $('l-msg').textContent = err.message; $('l-msg').hidden = false; } finally { btn.disabled = false; }
  });
  $('l-show').addEventListener('change', e => { $('l-pass').type = e.target.checked ? 'text' : 'password'; });
  $('l-forgot').addEventListener('click', () => { $('l-help').hidden = !$('l-help').hidden; });
  $('logout').addEventListener('click', async () => {
    if (window.UrjitaUnsaved && window.UrjitaUnsaved() && !confirm('Some photos or captions are not saved yet. Log out anyway?')) return;
    try { await api('/api/admin/logout', 'POST', {}); } catch (e) { /* ignore */ }
    showLogin('You have logged out.');
  });

  /* ---------- moving around ---------- */
  let toConfirm = 0;
  function menu(now) {
    const c = user.can;
    const on = { order: 'orders', product: 'products' }[now] || now;
    $('nav').innerHTML = [['overview', 'Overview', true], ['orders', 'Orders', c.view, toConfirm], ['handover', 'Hand over', c.handover], ['products', 'Products', c.products || c.stock], ['retreat', 'Retreat settings', c.store], ['payments', 'Payments', c.payments], ['events', 'Events', c.events], ['gallery', 'Gallery', c.events], ['team', 'Team and access', c.team]]
      .filter(n => n[2]).map(([id, label, , n]) => `<button type="button" data-go="${id}"${on === id ? ' aria-current="page"' : ''}><span>${label}</span>${n ? `<i>${n}</i>` : ''}</button>`).join('');
  }
  const go = to => { if (location.hash.slice(1) === to) draw(true); else location.hash = to; };
  let ticket = 0;
  async function draw(moved) {
    if (!user) return;
    stopRefresh();
    let [name, arg] = decodeURIComponent(location.hash.slice(1)).split('/');
    if (!Object.hasOwn(pages, name) && !['events', 'gallery'].includes(name)) name = 'overview';
    const allowed = { orders: user.can.view, order: user.can.view, handover: user.can.handover, products: user.can.products || user.can.stock, product: user.can.products, retreat: user.can.store, payments: user.can.payments, events: user.can.events, gallery: user.can.events, team: user.can.team }[name];
    if (allowed === false) name = 'overview';
    menu(name);
    const mine = ++ticket;
    $('tab-events').hidden = name !== 'events'; $('tab-gallery').hidden = name !== 'gallery';
    view.hidden = name === 'events' || name === 'gallery';
    if (moved) { window.scrollTo(0, 0); $('main').focus({ preventScroll: true }); }
    if (view.hidden) { view.innerHTML = ''; return; }
    if (moved) view.innerHTML = '<p class="soft">Loading…</p>';
    try {
      const html = await pages[name](arg);
      if (mine !== ticket || !user || html == null) return;
      view.innerHTML = html;
      if (after[name]) after[name](arg);
    } catch (e) { if (mine === ticket && user) view.innerHTML = `<p class="note bad" role="alert">${esc(e.message)}</p>`; }
  }
  window.addEventListener('hashchange', () => draw(true));

  /* new orders show up by themselves every 30 seconds */
  let refreshTimer = null;
  function stopRefresh() { clearInterval(refreshTimer); refreshTimer = null; }
  function keepFresh(load) {
    stopRefresh();
    refreshTimer = setInterval(async () => {
      if (document.hidden || !$('busy').hidden || (document.activeElement && document.activeElement.matches('main input, main textarea'))) return;
      try { await load(); } catch (e) { /* try again next time */ }
    }, 30000);
  }

  /* ============================================================ PAGES */
  let orders = [], products = [], settings = null, teamData = null, whoId = null, draft = null, draftPhoto = null;
  let filter = 'all', query = '', pcat = 'all', ask = '';
  const count = () => { toConfirm = orders.filter(o => o.status === 'new').length; };
  async function loadOrders() { orders = (await api(S('orders'))).orders; count(); }

  function ordersTable() {
    const q = query.trim().toLowerCase(), qd = q.replace(/\D/g, '');
    const rows = orders.filter(o => (filter === 'all' ? o.status !== 'unpaid' : o.status === filter)
      && (!q || o.name.toLowerCase().includes(q) || o.no.toLowerCase().includes(q) || (qd.length > 2 && (o.phone.includes(qd) || String(o.id).includes(qd)))));
    if (!rows.length) return `<p class="pad soft">${orders.length ? 'No orders match. Clear the search or choose All.' : 'No orders yet. New orders show up here by themselves.'}</p>`;
    return `<table><thead><tr><th scope="col" style="width:11%">Order</th><th scope="col" style="width:17%">Name</th><th scope="col" style="width:34%">Items</th><th scope="col" class="num" style="width:11%">Total</th><th scope="col" style="width:13%">Ordered</th><th scope="col" style="width:14%">Status</th></tr></thead><tbody>${rows.slice(0, 500).map(o => `<tr><td><button type="button" class="txt" data-go="order/${o.id}">${o.no}</button></td><td data-l="Name">${esc(o.name)}</td><td data-l="Items">${esc(itemsText(o))}</td><td data-l="Total" class="num">${money(o.total)}</td><td data-l="Ordered">${when(o.at)}</td><td data-l="Status">${pill(o.status)}</td></tr>`).join('')}</tbody></table>${rows.length > 500 ? '<p class="pad soft">Showing the newest 500. Search to find older ones.</p>' : ''}`;
  }

  /** The WhatsApp message that fits where the order is now. */
  function message(o) {
    const first = o.name.split(' ')[0], s = settings || {};
    const dates = s.first && s.last ? (s.first.slice(0, 7) === s.last.slice(0, 7) ? `${Number(s.first.slice(8))} to ${short(s.last)}` : `${short(s.first)} to ${short(s.last)}`) : 'the retreat';
    const hours = s.from ? `${hour(s.from)} to ${hour(s.until)}` : 'any time';
    return {
      new: `Hello ${first}, thank you for your order ${o.no}. We have received your payment of ${money(o.total)} and will confirm it soon.\nUrjita`,
      confirmed: `Hello ${first}, your order ${o.no} is confirmed.\nCollect it at the Urjita stall, ${s.venue || 'at the retreat'}, ${dates}, ${hours}.\nYour collection code is ${o.code}.\nUrjita`,
      ready: `Hello ${first}, your order ${o.no} is packed and ready at the Urjita stall, ${s.venue || 'at the retreat'}.\nShow the code ${o.code} any time from ${hours}.\nUrjita`,
      collected: `Hello ${first}, thank you for collecting your order ${o.no}. We hope you enjoy it.\nUrjita`,
      refunded: `Hello ${first}, we have refunded ${money(o.total)} for order ${o.no} to the account you paid from.\nUrjita`,
      unpaid: `Hello ${first}, your payment for order ${o.no} did not go through. You can order again here: ${location.origin}/retreat\nUrjita`,
    }[o.status] || '';
  }
  const short = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const itemBox = o => `<section class="box pad"><h2>Items</h2>${o.items.map(i => `<div class="ln"><span>${esc(i.full)} × ${i.qty}</span><span>${money(i.qty * i.price)}</span></div>`).join('')}<div class="ln"><b>Total</b><b>${money(o.total)}</b></div></section>`;

  const pages = {
    async overview() {
      const d = await api(S('overview'));
      toConfirm = d.counts.new; menu('overview');
      keepFresh(() => draw());
      const c = user.can, warn = [];
      if (!d.payments) warn.push('Razorpay is not connected yet, so nobody can order. Add the Razorpay keys in Vercel.');
      else if (d.test) warn.push('Razorpay is in test mode. Orders here are only for trying things out.');
      const look = [d.noPrice ? `<div class="ln"><span>${d.noPrice} size${d.noPrice > 1 ? 's have' : ' has'} no price yet</span>${c.products ? '<button type="button" class="txt" data-act="missing">Add prices</button>' : ''}</div>` : '', ...d.soldOut.map(x => `<div class="ln"><span>${esc(x)}</span><b style="color:var(--warn)">Sold out</b></div>`)].join('');
      return `<div class="stack" style="gap:24px"><div class="head"><h1>Overview</h1>${c.handover ? '<button type="button" class="btn" data-go="handover">Hand over with a code</button>' : ''}</div>
        ${warn.map(w => `<p class="note warn">${w}</p>`).join('')}
        <div class="box stats"><div><strong>${d.counts.new}</strong>to confirm</div><div><strong>${d.counts.confirmed}</strong>to pack</div><div><strong>${d.counts.ready}</strong>ready to collect</div>${d.sales === null ? '' : `<div><strong>${money(d.sales)}</strong>sales so far</div>`}</div>
        <div class="cols"><div class="a stack">${c.view ? `<section class="box pad"><div class="head"><h2>New orders to confirm</h2><button type="button" class="txt" data-go="orders">All orders</button></div>${d.newOrders.map(o => `<div class="ln" style="flex-wrap:wrap"><div style="flex:1 1 260px"><button type="button" class="txt" style="min-height:0" data-go="order/${o.id}">${esc(o.name)}</button><div class="soft">${o.no}, ${esc(itemsText(o))}</div></div>${c.confirm ? `<button type="button" class="btn g" data-order="${o.id}" data-do="confirm">Confirm order</button>` : ''}</div>`).join('') || '<p class="soft">Every paid order is confirmed.</p>'}</section>` : ''}
          <section class="box pad"><h2>What to prepare</h2><p class="soft" style="margin-bottom:8px">Everything ordered and not packed yet</p>${d.prepare.map(x => `<div class="ln"><span>${esc(x.name)}</span><b>${x.qty}</b></div>`).join('') || '<div class="ln soft">Nothing is waiting.</div>'}</section></div>
        <div class="b stack">${c.store ? `<section class="box pad"><h2>Retreat store</h2><div class="ln" style="border:0">${storeWords(d.open, d.taking)}${sw(d.open, 'Store open', 'data-act="store"')}</div></section>` : ''}
          ${c.products || c.stock ? `<section class="box pad"><h2>Products to look at</h2>${look || '<p class="soft">Everything has a price and is on sale.</p>'}</section>` : ''}</div></div></div>`;
    },

    async orders() {
      await loadOrders(); menu('orders');
      keepFresh(async () => { await loadOrders(); menu('orders'); $('o-table').innerHTML = ordersTable(); });
      return `<div class="stack"><div class="head"><h1>Orders</h1>${user.can.export ? '<button type="button" class="btn g" data-act="csv">Download for Excel</button>' : ''}</div>
        <div class="row"><input type="search" id="o-search" aria-label="Search orders" placeholder="Name, mobile or order number" value="${esc(query)}" style="flex:1 1 260px;max-width:360px">${[['all', 'All'], ['new', 'To confirm'], ['confirmed', 'To pack'], ['ready', 'Ready to collect'], ['collected', 'Handed over'], ['refunded', 'Refunded'], ['unpaid', 'Not paid']].map(([id, t]) => chip(filter === id, t, `data-filter="${id}"`)).join('')}</div>
        <div class="box wrap" id="o-table">${ordersTable()}</div></div>`;
    },

    async order(id) {
      await Promise.all([loadOrders(), settings ? null : api('/api/retreat').then(x => { settings = x.settings; })]);
      const o = orders.find(x => x.id === Number(id));
      menu('order');
      if (!o) return '<div class="stack"><div><button type="button" class="txt" data-go="orders">← Orders</button></div><p>This order is not on the list.</p></div>';
      const c = user.can, paid = ['new', 'confirmed', 'ready', 'collected'].includes(o.status);
      const steps = [];
      if (o.status === 'new' && c.confirm) steps.push(`<button type="button" class="btn" data-order="${o.id}" data-do="confirm">Confirm order</button>`);
      if (o.status === 'confirmed' && c.pack) steps.push(`<button type="button" class="btn" data-order="${o.id}" data-do="pack">Mark packed</button>`);
      if (o.status === 'ready' && c.handover) steps.push(`<button type="button" class="btn" data-order="${o.id}" data-do="collect">Mark handed over</button>`);
      if (['unpaid', 'refunding'].includes(o.status)) steps.push(`<p class="soft">${o.status === 'unpaid' ? 'No money has arrived for this order.' : 'We are not sure yet if Razorpay sent the money back.'}</p><button type="button" class="btn g" data-order="${o.id}" data-do="check">Check with Razorpay</button>`);
      if (['collected', 'refunded'].includes(o.status)) steps.push('<p class="soft">Nothing left to do on this order.</p>');
      if (paid && c.refund) steps.push(ask === 'refund' + o.id
        ? `<div class="ask"><span>Refund ${money(o.total)} to ${esc(o.name)}? Razorpay sends it back to the account they paid from. This cannot be undone.</span><div class="row"><button type="button" class="btn red" data-order="${o.id}" data-do="refund">Refund ${money(o.total)}</button><button type="button" class="btn g" data-ask="">Keep order</button></div></div>`
        : `<button type="button" class="btn g" style="color:var(--bad)" data-ask="refund${o.id}">Refund</button>`);
      if (paid && !c.refund) steps.push('<p class="soft">Only the owner can refund this order.</p>');
      const msg = message(o);
      return `<div class="stack"><div><button type="button" class="txt" data-go="orders">← Orders</button></div>
        <div class="row"><h1>${o.no}, ${esc(o.name)}</h1>${pill(o.status)}</div>
        <div class="cols"><div class="a stack">${itemBox(o)}<section class="box pad hist"><h2>What has happened</h2>${o.log.map(l => `<div class="ln"><span class="when">${when(l.at)}</span><span>${esc(l.what)}</span></div>`).join('') || '<p class="soft">Waiting for payment.</p>'}</section></div>
        <div class="b stack"><section class="box pad stack s"><h2>Next step</h2>${steps.join('') || '<p class="soft">Waiting for the next person.</p>'}</section>
        ${msg ? `<section class="box pad stack s"><h2>Message ${esc(o.name.split(' ')[0])}</h2><textarea class="msg" id="wa-text" rows="6" aria-label="Message">${esc(msg)}</textarea><small>You can change the words before sending.</small><a class="btn wa" id="wa-go" data-phone="${esc(o.phone)}" target="_blank" rel="noopener" href="#">Open WhatsApp with this message</a></section>` : ''}
        <section class="box pad stack s" style="gap:6px"><h2>Customer and payment</h2><a href="tel:+${esc(o.phone)}">${esc(phone(o.phone))}</a>${o.email ? `<span>${esc(o.email)}</span>` : ''}<span class="soft">${o.code ? 'Collection code ' + esc(o.code) : 'No collection code, as it is not paid'}</span><span class="soft">${o.payment ? `Paid by ${esc(o.via)}, ${esc(o.payment)}` : 'No payment received'}</span></section></div></div></div>`;
    },

    async handover() {
      return `<div class="desk stack"><h1>Hand over an order</h1><label class="lb">Collection code<input type="text" id="h-code" inputmode="numeric" autocomplete="off" maxlength="6"><small>Ask for the 4 digits on their phone.</small></label><div id="h-out"></div></div>`;
    },

    async products() {
      products = (await api(S('products'))).products;
      const all = products.flatMap(p => p.opts.map(o => ({ p, o })));
      const missing = all.filter(x => x.o.price === null).length;
      if (pcat === 'missing' && !missing) pcat = 'all';
      const rows = all.filter(x => pcat === 'all' || (pcat === 'missing' ? x.o.price === null : x.p.cat === pcat)).sort((a, b) => CATS.findIndex(c => c[0] === a.p.cat) - CATS.findIndex(c => c[0] === b.p.cat));
      const edit = user.can.products;
      return `<div class="stack"><div class="head"><h1>Products</h1>${edit ? '<button type="button" class="btn" data-go="product/new">Add a product</button>' : ''}</div>
        <div class="row" role="group" aria-label="Product types">${[['all', 'All'], ...CATS, ...(missing ? [['missing', `Needs a price (${missing})`]] : [])].map(([id, t]) => chip(pcat === id, t, `data-pcat="${id}"`)).join('')}</div>
        <div class="box wrap">${rows.length ? `<table><thead><tr><th scope="col" style="width:40%">Product</th><th scope="col" style="width:18%">Size or type</th><th scope="col" class="num" style="width:14%">Price</th><th scope="col" style="width:18%">On sale</th><th scope="col" style="width:10%"></th></tr></thead><tbody>${rows.map(({ p, o }) => {
          const full = o.label ? p.name + ', ' + o.label : p.name;
          return `<tr><td><div class="th">${p.img ? `<img src="${esc(p.img)}" alt="" loading="lazy">` : ''}<span>${esc(p.name)}${p.shown ? '' : '<br><small>Hidden from the store</small>'}</span></div></td><td data-l="Size or type">${esc(o.label) || '–'}</td><td data-l="Price" class="num">${o.price === null ? (edit ? `<button type="button" class="txt" data-go="product/${esc(p.id)}">Add price</button>` : 'Not set') : money(o.price)}</td><td data-l="On sale">${o.price === null ? '<span class="soft">Coming soon</span>' : `<div class="row" style="flex-wrap:nowrap">${sw(o.on, full + ' on sale', `data-sale="${esc(p.id)}" data-opt="${esc(o.id)}"`)}<span style="color:var(--${o.on ? 'ok' : 'warn'})">${o.on ? 'On sale' : 'Sold out'}</span></div>`}</td><td>${edit ? `<button type="button" class="btn g" data-go="product/${esc(p.id)}">Edit</button>` : ''}</td></tr>`;
        }).join('')}</tbody></table>` : '<p class="pad soft">Nothing here.</p>'}</div>
        <p class="soft">People can order as many as they want. Switch a product off if you run out, and the store shows "Sold out". A size without a price shows as "Price coming soon".</p></div>`;
    },

    async product(id) {
      if (!draft || draft.key !== id) {
        products = (await api(S('products'))).products;
        const p = products.find(x => x.id === id);
        if (id !== 'new' && !p) return '<p>This product no longer exists.</p>';
        draft = p ? { ...structuredClone(p), key: id } : { key: 'new', cat: 'salts', name: '', about: '', img: '', shown: true, position: '', opts: [{ label: '', price: null, on: true }] };
        draftPhoto = { original: draft.img, job: null, state: '' };
      }
      const d = draft, first = d.opts.find(o => o.price !== null && o.price !== '');
      return `<div class="stack"><div><button type="button" class="txt" data-go="products">← Products</button></div><h1>${id === 'new' ? 'Add a product' : 'Edit ' + esc((products.find(x => x.id === id) || d).name)}</h1>
        <div class="cols"><form class="box pad2 stack a" id="p-form" novalidate>
          <div class="row w"><label class="lb" style="flex-grow:2">Name<input type="text" data-p="name" maxlength="100" value="${esc(d.name)}"></label><label class="lb">Category<select data-p="cat">${CATS.map(([v, t]) => `<option value="${v}"${d.cat === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label></div>
          <div class="stack s"><b>Sizes or types</b>${d.opts.map((o, i) => `<div class="opt${o.price === null || o.price === '' ? ' no' : ''}"><label class="lb">Size or type<input type="text" data-o="label" data-i="${i}" maxlength="60" placeholder="Leave empty if not needed" value="${esc(o.label)}"></label><label class="lb">Price in rupees<input type="text" inputmode="numeric" data-o="price" data-i="${i}" placeholder="Not set yet" value="${o.price === null ? '' : esc(o.price)}"></label><label class="tick"><input type="checkbox" data-o="on" data-i="${i}"${o.on ? ' checked' : ''}>On sale</label>${d.opts.length > 1 ? `<button type="button" class="txt" data-act="opt-remove" data-i="${i}">Remove</button>` : ''}</div>`).join('')}<div><button type="button" class="btn g" data-act="opt-add">Add a size or type</button></div></div>
          <label class="lb">Short description<textarea data-p="about" rows="2" maxlength="400">${esc(d.about)}</textarea></label>
          <div class="lb">Photo<div class="row">${d.img ? `<img class="shot" src="${esc(d.img)}" alt="">` : '<div class="shot"></div>'}<label class="btn g" for="p-photo">Choose photo</label><input type="file" id="p-photo" accept="image/*" hidden></div><small>Tall photos look best. 1200 × 1500 pixels.</small><span class="state" id="p-state">${esc(draftPhoto.state)}</span></div>
          <label class="tick"><input type="checkbox" data-p="shown"${d.shown ? ' checked' : ''}>Show this product in the retreat store</label>
          <label class="lb" style="max-width:260px">Position in its category<input type="text" inputmode="numeric" data-p="position" placeholder="Last" value="${esc(d.position)}"><small>1 shows first.</small></label>
          <div class="row"><button type="submit" class="btn">Save product</button><button type="button" class="btn g" data-go="products">Cancel</button>${id !== 'new' && ask !== 'product' ? '<button type="button" class="txt red right" data-ask="product">Delete product</button>' : ''}</div>
          ${ask === 'product' ? `<div class="ask"><span>Delete ${esc(d.name)}? This cannot be undone. Old orders keep its name and price. To take it off the store for now, untick "Show this product" instead.</span><div class="row"><button type="button" class="btn red" data-act="product-delete">Delete product</button><button type="button" class="btn g" data-ask="">Keep it</button></div></div>` : ''}</form>
        <div class="pv-card stack s"><b>How customers see it</b><div class="box" style="overflow:hidden">${d.img ? `<img src="${esc(d.img)}" alt="">` : ''}<div style="padding:14px"><b id="pv-name">${esc(d.name) || 'Product name'}</b><div style="font:400 20px Fraunces,serif" id="pv-price">${first ? money(first.price) : 'Price coming soon'}</div></div></div></div></div></div>`;
    },

    async retreat() {
      const d = await api(S('settings')); settings = d.settings;
      const s = d.settings, link = 'urjitapranichealing.com/retreat';
      const times = v => { let h = ''; for (let i = 10; i <= 47; i++) { const t = String(Math.floor(i / 2)).padStart(2, '0') + (i % 2 ? ':30' : ':00'); h += `<option value="${t}"${t === v ? ' selected' : ''}>${hour(t)}</option>`; } return h; };
      return `<div class="stack"><h1>Retreat settings</h1><div class="cols"><form class="box pad2 stack a" id="r-form" novalidate>
        <div class="ln" style="border:0;padding:0"><div>${storeWords(s.open, d.taking)}<br><small>When closed, people see the "orders are closed" screen.</small></div>${sw(s.open, 'Store open', 'data-act="store"')}</div>
        <div class="row w"><label class="lb">Name shown to customers<input type="text" name="name" maxlength="80" value="${esc(s.name)}"></label><label class="lb">City<input type="text" name="city" maxlength="60" value="${esc(s.city)}"></label></div>
        <div class="row w"><label class="lb">First day<input type="date" name="first" value="${esc(s.first)}"></label><label class="lb">Last day<input type="date" name="last" value="${esc(s.last)}"></label></div>
        <label class="lb">Venue<input type="text" name="venue" maxlength="160" value="${esc(s.venue)}"></label>
        <div class="row w"><label class="lb">Collection from<select name="from">${times(s.from)}</select></label><label class="lb">Collection until<select name="until">${times(s.until)}</select></label></div>
        <label class="lb">Collection note<input type="text" name="note" maxlength="160" value="${esc(s.note)}"></label>
        <label class="lb">Stop taking orders by itself on<input type="datetime-local" name="closes" value="${esc(s.closes)}"><small>Indian time. Pre-orders and orders during the retreat both work until then.</small></label>
        <div><button type="submit" class="btn">Save settings</button></div></form>
        <section class="box pad2 stack s b"><h2>Share the store</h2><img src="/images/retreat/retreat-qr.png" alt="QR code for ${link}" width="210" height="210"><span>${link}</span><div class="row"><button type="button" class="btn g" data-act="copy">Copy link</button><a class="btn g" href="/images/retreat/retreat-qr.png" download="urjita-retreat-qr.png">Download QR code</a></div><small>Print the code for the stall, or send the link in the retreat's WhatsApp group. The public website does not link here.</small></section></div></div>`;
    },

    async payments() {
      const d = await api(S('payments'));
      const row = d.orders.map(o => `<tr><td><button type="button" class="txt" data-go="order/${o.id}">${o.no}</button></td><td data-l="Name">${esc(o.name)}</td><td data-l="Payment ID" style="overflow-wrap:anywhere">${esc(o.payment) || 'None'}</td><td data-l="Paid by">${esc(o.via) || '–'}</td><td data-l="Amount" class="num">${money(o.total)}</td><td data-l="Status">${o.status === 'unpaid' ? `<button type="button" class="txt" data-order="${o.id}" data-do="check">Not paid. Check again</button>` : `<b style="color:var(--${o.status.startsWith('refund') ? 'soft' : 'ok'})">${o.status.startsWith('refund') ? STATUS[o.status] : 'Received'}</b>`}</td></tr>`).join('');
      const good = (ok, a, b, small) => `<div style="flex:1 1 220px"><b style="color:var(--${ok ? 'ok' : 'bad'})">${ok ? a : b}</b><br><small>${small}</small></div>`;
      return `<div class="stack"><h1>Payments</h1><section class="box pad row" style="gap:16px 40px;align-items:flex-start">
        ${good(d.connected, 'Razorpay is connected', 'Razorpay is not connected', d.connected ? 'Keys are kept on the server, never shown here' : 'Add the keys in Vercel, then redeploy')}
        ${d.connected ? `<div style="flex:1 1 220px"><b>${d.live ? 'Live mode' : 'Test mode'}</b><br><small>${d.live ? 'Real money. Test orders are hidden.' : 'No real money moves until you use the live keys.'}</small></div>` : ''}
        ${good(d.hookSecret && d.lastHook, 'Payment messages arriving', d.hookSecret ? 'No payment message yet' : 'Payment messages not set up', d.lastHook ? 'Last one ' + when(d.lastHook) : 'Follow the webhook step in the setup guide')}</section>
        <div class="box wrap">${row ? `<table><thead><tr><th scope="col" style="width:12%">Order</th><th scope="col" style="width:20%">Name</th><th scope="col" style="width:26%">Razorpay payment ID</th><th scope="col" style="width:12%">Paid by</th><th scope="col" class="num" style="width:12%">Amount</th><th scope="col" style="width:18%">Status</th></tr></thead><tbody>${row}</tbody></table>` : '<p class="pad soft">No payments yet.</p>'}</div>
        <p class="soft">Payouts to your bank stay in your Razorpay dashboard.</p></div>`;
    },

    async team() {
      if (!teamData) teamData = await api(S('team'));
      return teamHtml();
    },

    async account() {
      return `<div class="stack" style="max-width:640px"><h1>My account</h1>
        <form class="box pad2 stack" id="pw-form" novalidate><h2>Change my password</h2><label class="lb">Current password<input type="password" name="old" autocomplete="current-password"></label><label class="lb">New password<input type="password" name="password" autocomplete="new-password"><small>At least 12 characters. Three or four unrelated words work well.</small></label><label class="lb">New password again<input type="password" name="again" autocomplete="new-password"></label><div><button type="submit" class="btn">Save new password</button></div></form>
        <form class="box pad2 stack" id="me-form" novalidate><h2>Change my name or login email</h2><label class="lb">Name<input type="text" name="name" maxlength="80" value="${esc(user.name)}"></label><label class="lb">Login email<input type="email" name="email" maxlength="120" value="${esc(user.email)}"></label><label class="lb">Current password<input type="password" name="old" autocomplete="current-password"></label><div><button type="submit" class="btn">Save details</button></div></form></div>`;
    },
  };
  const storeWords = (open, taking) => `<span>${taking ? 'Store is open for orders' : open ? 'Orders have ended. Check the closing time' : 'Store is closed'}</span>`;

  function teamHtml() {
    const ps = teamData.people, w = ps.find(p => p.id === whoId) || ps.find(p => p.role === 'manager') || ps[0];
    whoId = w.id;
    const manager = w.role === 'manager', self = w.email === user.email;
    const change = w.role !== 'owner' && (user.role === 'owner' || manager);
    const n = p => PERMS.filter(([k]) => p.perms && p.perms[k]).length;
    return `<div class="stack" style="gap:24px"><h1>Team and access</h1>
      <form class="box pad stack s" id="t-form" novalidate><h2>Add a person</h2><div class="row w"><label class="lb">Name<input type="text" name="name" maxlength="80"></label><label class="lb">Login ID (their email)<input type="email" name="email" maxlength="120" placeholder="name@gmail.com" autocomplete="off"></label><label class="lb" style="flex-basis:130px">Role<select name="role"><option value="manager">Manager</option>${user.role === 'owner' ? '<option value="admin">Admin</option>' : ''}</select></label></div>
        <div class="row w" style="align-items:flex-end"><label class="lb">Password<input type="text" name="password" autocomplete="off" placeholder="At least 12 characters"></label><button type="button" class="btn g" data-act="make" data-for="t-form">Make a strong one</button><button type="submit" class="btn">Add person</button></div><small>Copy the password and give it to them. You cannot see it again after saving, but you can always set a new one.</small></form>
      <div class="cols"><div class="box b" style="overflow:hidden">${ps.map(p => `<button type="button" class="person" aria-pressed="${p.id === w.id}" data-who="${esc(p.id)}"><span><b>${esc(p.name)}</b><span>${esc(p.email)}</span><span>${p.role === 'owner' ? 'Everything, including refunds' : p.role === 'admin' ? 'Everything except refunds' : `${n(p)} of ${PERMS.length} things switched on`}</span><span>${p.last_seen ? 'Last logged in ' + when(p.last_seen) : 'Has not logged in yet'}</span></span><span class="pill role" style="color:#4A3340;display:inline-block;font-size:14px">${p.role[0].toUpperCase() + p.role.slice(1)}</span></button>`).join('')}</div>
      <section class="box pad a"><h2>What ${esc(w.name)} can do</h2><p class="soft" style="margin-bottom:8px">${manager ? 'Switch on only what they need. It applies straight away.' : w.role === 'admin' ? 'An admin runs everything day to day and sets what managers can do.' : 'The owner can do everything. This cannot be switched off.'}</p>
        ${PERMS.map(([k, label]) => `<div class="ln"><span>${label}</span>${manager ? sw(w.perms[k], label, `data-perm="${k}"`) : '<span class="soft">Yes</span>'}</div>`).join('')}<div class="ln"><span>Refund a payment</span><span class="soft">${w.role === 'owner' ? 'Yes' : 'Owner only'}</span></div>
        ${change ? `<form class="stack s" id="d-form" novalidate style="padding-top:16px;border-top:1px solid var(--line-l)"><b>Name and login email</b><div class="row w" style="align-items:flex-end"><label class="lb">Name<input type="text" name="name" maxlength="80" value="${esc(w.name)}"></label><label class="lb">Login email<input type="email" name="email" maxlength="120" value="${esc(w.email)}"></label><button type="submit" class="btn g">Save details</button></div></form>
        <form class="stack s" id="n-form" novalidate style="padding-top:16px"><b>Set a new password</b><div class="row w" style="align-items:flex-end"><label class="lb">New password<input type="text" name="password" autocomplete="off" placeholder="At least 12 characters"></label><button type="button" class="btn g" data-act="make" data-for="n-form">Make a strong one</button><button type="submit" class="btn g">Save password</button></div></form>
        <div style="padding-top:12px">${ask === 'person' ? `<div class="ask"><span>Remove ${esc(w.name)}? They are logged out straight away and cannot log in again.</span><div class="row"><button type="button" class="btn red" data-act="person-remove">Remove access</button><button type="button" class="btn g" data-ask="">Keep them</button></div></div>` : '<button type="button" class="txt red" data-ask="person">Remove access</button>'}</div>` : self ? '<div style="padding-top:12px"><button type="button" class="txt" data-go="account">Change my password</button></div>' : ''}</section></div>
      <section class="stack s"><h2>Recent activity</h2><div class="box pad hist" style="padding-top:6px;padding-bottom:6px">${teamData.activity.map((a, i) => `<div class="ln"${i ? '' : ' style="border:0"'}><span class="when">${when(a.at)}</span><span>${esc(a.who)} ${esc(a.what)}</span></div>`).join('') || '<p class="soft">Nothing yet.</p>'}</div></section></div>`;
  }

  /* ---------- things to do once a page is on screen ---------- */
  const after = {
    order() { const t = $('wa-text'); if (t) waHref(); },
    handover() { $('h-code').focus(); },
  };
  const waHref = () => { const a = $('wa-go'); a.href = 'https://wa.me/' + a.dataset.phone + '?text=' + encodeURIComponent($('wa-text').value); };

  /* ---------- hand over by code ---------- */
  let codeTicket = 0;
  async function lookup(code) {
    const mine = ++codeTicket, out = $('h-out');
    if (code.length < 4) { out.innerHTML = ''; return; }
    let o;
    try { o = (await api(S('code', '&code=' + code))).order; } catch (e) { if (mine === codeTicket && $('h-out')) out.innerHTML = `<p class="note bad">${esc(e.message)}</p>`; return; }
    if (mine !== codeTicket || !$('h-out')) return;
    if (!o) { out.innerHTML = '<p class="note bad" role="status">No paid order has this code. Check the digits, or look the person up in Orders.</p>'; return; }
    const ok = ['new', 'confirmed', 'ready'].includes(o.status);
    out.innerHTML = `<div class="box pad stack s"><div class="head"><div><h2>${esc(o.name)}</h2><small>${o.no}, ${money(o.total)}</small></div>${pill(o.status)}</div><div>${o.items.map(i => `<div class="ln" style="font-size:18px"><span>${esc(i.full)}</span><b>× ${i.qty}</b></div>`).join('')}</div>${ok ? `<p class="soft">Ask their name before you give it.</p><button type="button" class="btn" data-act="hand" data-id="${o.id}">Handed over</button>` : `<p class="note${o.status === 'collected' ? '' : ' bad'}" role="status">${o.status === 'collected' ? 'Already handed over. Do not give it again.' : 'This order was refunded. Do not give it.'}</p>`}</div>`;
  }

  /* ============================================================ CLICKS */
  const DONE = { confirm: 'confirmed', pack: 'packed', collect: 'handed over', refund: 'refunded' };
  document.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b || !user) return;
    const d = b.dataset;
    if (d.go) { if (d.go.startsWith('product')) dropDraft(); ask = ''; go(d.go); return; }
    if (d.ask !== undefined) { ask = d.ask; if (location.hash.startsWith('#product/')) readDraft(); repaint(); return; }
    if (d.filter) { filter = d.filter; document.querySelectorAll('[data-filter]').forEach(x => x.setAttribute('aria-pressed', x === b)); $('o-table').innerHTML = ordersTable(); return; }
    if (d.pcat) { pcat = d.pcat; draw(); return; }
    if (d.who) { whoId = d.who; ask = ''; view.innerHTML = teamHtml(); return; }

    if (d.do) {
      const out = await run(d.do === 'refund' ? 'Refunding…' : d.do === 'check' ? 'Asking Razorpay…' : 'Saving…', () => api(S('orders'), 'POST', { id: Number(d.order), act: d.do }));
      ask = '';
      if (out) {
        const o = out.order;
        toast(d.do === 'check' ? (o.status === 'unpaid' ? `${o.no} is still not paid.` : `${o.no}: ${STATUS[o.status].toLowerCase()}.`) : `${o.no} ${DONE[d.do]}.${['confirm', 'pack'].includes(d.do) && user.can.view ? ' You can message them on WhatsApp now.' : ''}`);
      }
      draw(); return;
    }
    if (d.sale) {
      const on = b.getAttribute('aria-checked') !== 'true';
      if (await run('Saving…', () => api(S('products'), 'PATCH', { id: d.sale, opt: d.opt, on }))) toast(on ? 'Back on sale.' : 'Marked sold out.');
      draw(); return;
    }
    if (d.perm) {
      const w = teamData.people.find(p => p.id === whoId);
      const out = await run('Saving…', () => api(S('team'), 'PATCH', { id: w.id, perms: { ...w.perms, [d.perm]: !w.perms[d.perm] } }));
      if (out) teamData = out;
      view.innerHTML = teamHtml(); return;
    }
    switch (d.act) {
      case 'missing': pcat = 'missing'; go('products'); break;
      case 'store': {
        const open = b.getAttribute('aria-checked') !== 'true';
        if (await run('Saving…', () => api(S('settings'), 'PUT', { open }))) toast(open ? 'Store open.' : 'Store closed. Customers see the closed screen.');
        draw(); break;
      }
      case 'csv': {
        const out = await run('Preparing the list…', () => api(S('csv')));
        if (!out) break;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([out.csv], { type: 'text/csv;charset=utf-8' }));
        a.download = 'urjita-retreat-orders.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        break;
      }
      case 'copy': try { await navigator.clipboard.writeText('https://urjitapranichealing.com/retreat'); toast('Link copied.'); } catch (x) { toast('Could not copy. Press and hold the link to copy it.', true); } break;
      case 'hand': {
        const out = await run('Saving…', () => api(S('orders'), 'POST', { id: Number(d.id), act: 'collect' }));
        if (out) { toast(`${out.order.no} handed over.`); $('h-code').value = ''; $('h-out').innerHTML = `<p class="note" role="status">${out.order.no} for ${esc(out.order.name)} is handed over. Type the next code.</p>`; $('h-code').focus(); } else lookup($('h-code').value);
        break;
      }
      case 'opt-add': readDraft(); draft.opts.push({ label: '', price: null, on: true }); repaint(); break;
      case 'opt-remove': readDraft(); draft.opts.splice(Number(d.i), 1); repaint(); break;
      case 'product-delete': {
        const name = draft.name;
        if (await run('Deleting…', () => api(S('products', '&id=' + encodeURIComponent(draft.id)), 'DELETE'))) { draft = null; ask = ''; toast(name + ' deleted.'); go('products'); }
        break;
      }
      case 'make': {
        const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789', out = [];
        while (out.length < 16) { const n = crypto.getRandomValues(new Uint8Array(1))[0]; if (n < 224) out.push(a[n % 56]); }
        $(d.for).elements.password.value = out.join('').replace(/(.{4})(?=.)/g, '$1-'); break;
      }
      case 'person-remove': {
        const w = teamData.people.find(p => p.id === whoId);
        const out = await run('Removing…', () => api(S('team', '&id=' + w.id), 'DELETE'));
        if (out) { teamData = out; whoId = null; toast(w.name + ' can no longer log in.'); }
        ask = ''; view.innerHTML = teamHtml(); break;
      }
    }
  });
  async function repaint() { const y = window.scrollY; await draw(); window.scrollTo(0, y); }

  document.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'o-search') { query = t.value; $('o-table').innerHTML = ordersTable(); }
    if (t.id === 'h-code') { t.value = t.value.replace(/\D/g, ''); lookup(t.value); }
    if (t.id === 'wa-text') waHref();
    if (t.dataset.o === 'price') t.value = t.value.replace(/\D/g, '').slice(0, 6);
    if (t.closest && t.closest('#p-form')) {
      readDraft();
      const f = draft.opts.find(o => o.price !== null);
      $('pv-name').textContent = draft.name || 'Product name'; $('pv-price').textContent = f ? money(f.price) : 'Price coming soon';
    }
  });

  /* ---------- product form ---------- */
  function readDraft() {
    const f = $('p-form');
    if (!f || !draft) return;
    f.querySelectorAll('[data-p]').forEach(i => { draft[i.dataset.p] = i.type === 'checkbox' ? i.checked : i.value; });
    f.querySelectorAll('[data-o]').forEach(i => {
      const o = draft.opts[Number(i.dataset.i)];
      if (o) o[i.dataset.o] = i.type === 'checkbox' ? i.checked : i.dataset.o === 'price' ? (i.value === '' ? null : Number(i.value)) : i.value;
    });
  }
  function dropDraft() {
    if (draft && draftPhoto) { if (draftPhoto.job) draftPhoto.job.abort(); if (draft.img !== draftPhoto.original && /^https:/.test(draft.img)) discard(draft.img); }
    draft = null;
  }
  document.addEventListener('change', async e => {
    if (e.target.id !== 'p-photo') return;
    const file = e.target.files[0], d = draft, ph = draftPhoto;
    if (!file) return;
    const say = t => { ph.state = t; if (draft === d && $('p-state')) $('p-state').textContent = t; };
    try {
      say('Preparing photo…');
      const small = await shrink(file, 1500);
      if (ph.job) ph.job.abort();
      ph.job = upload(small, 'products', p => say(p < 1 ? `Uploading… ${Math.round(p * 100)}%` : 'Finishing…'));
      const url = await ph.job;
      ph.job = null;
      if (draft !== d) { discard(url); return; }
      readDraft();
      if (d.img !== ph.original) discard(d.img);
      d.img = url; ph.state = 'Uploaded. Press Save product to keep it.';
      repaint();
    } catch (err) { ph.job = null; if (err.message !== 'cancelled') { say(err.message); toast(err.message, true); } }
  });

  /* ---------- forms ---------- */
  document.addEventListener('submit', async e => {
    const f = e.target;
    if (!user || f.id === 'event-form') return;
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    if (f.id === 'p-form') {
      readDraft();
      if (draftPhoto.job) { toast('Please wait for the photo to finish uploading.', true); return; }
      const out = await run('Saving…', () => api(S('products'), 'POST', { product: draft }));
      if (out) { toast(draft.name + ' saved.'); draft = null; ask = ''; go('products'); }
    }
    if (f.id === 'r-form') { if (await run('Saving…', () => api(S('settings'), 'PUT', { settings: v }))) { toast('Settings saved.'); draw(); } }
    if (f.id === 't-form') {
      const out = await run('Adding…', () => api(S('team'), 'POST', { person: v }));
      if (out) { teamData = out; whoId = out.id; view.innerHTML = teamHtml(); toast(v.name + ' can log in now.'); }
    }
    if (f.id === 'n-form') { const out = await run('Saving…', () => api(S('team'), 'PATCH', { id: whoId, password: v.password })); if (out) { teamData = out; toast('New password saved. Give it to them.'); } }
    if (f.id === 'd-form') { const out = await run('Saving…', () => api(S('team'), 'PATCH', { id: whoId, name: v.name, email: v.email })); if (out) { teamData = out; view.innerHTML = teamHtml(); toast('Details saved.'); } }
    if (f.id === 'pw-form') {
      if (v.password !== v.again) { toast('The two new passwords are not the same.', true); return; }
      if (await run('Saving…', () => api(S('password'), 'POST', { old: v.old, password: v.password }))) { f.reset(); toast('Your new password is saved.'); }
    }
    if (f.id === 'me-form') { const out = await run('Saving…', () => api(S('me'), 'POST', v)); if (out) { user.name = out.name; user.email = out.email; $('who').textContent = `${user.name}, ${user.role}`; f.elements.old.value = ''; toast('Your details are saved.'); } }
  });
  window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#team')) teamData = null; if (!location.hash.startsWith('#product/')) dropDraft(); ask = ''; });

  window.UrjitaAdmin = { $, esc, api, toast, busy, upload, discard, shrink, sw };
  /* ---------- start ---------- */
  window.addEventListener('load', () => api('/api/admin/session').then(s => (s.loggedIn ? enter(s.user) : showLogin())).catch(e => showLogin(e.message)));
})();
