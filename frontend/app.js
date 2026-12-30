const CATS = ['Cooked meals', 'Bakery', 'Fruit & vegetables', 'Packaged food', 'Dairy'];
const SEQ = ['requested', 'accepted', 'scheduled', 'picked_up', 'delivered'];
const LEAF = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/></svg>';
const NAV = {
  donor: [['app', 'Dashboard'], ['post', 'Post food'], ['listings', 'My listings'], ['requests', 'Requests'], ['onboarding', 'Organization'], ['notifications', 'Notifications'], ['settings', 'Settings']],
  ngo: [['app', 'Dashboard'], ['explore', 'Explore food'], ['onboarding', 'Organization'], ['notifications', 'Notifications'], ['settings', 'Settings']],
  volunteer: [['app', 'My tasks'], ['notifications', 'Notifications'], ['settings', 'Settings']],
  admin: [['app', 'Dashboard'], ['users', 'Users & NGOs'], ['reports', 'Reports'], ['inbox', 'Inbox'], ['notifications', 'Notifications'], ['settings', 'Settings']],
};
const root = document.getElementById('app');
function theme(){document.documentElement.classList.toggle('dark',localStorage.getItem('fl_theme')==='dark')}
if(typeof document.documentElement!=='undefined')theme();
let user = JSON.parse(localStorage.getItem('fl_user') || 'null'), flt = { q: '', category: '', sort: 'soon' }, cur = '';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (d) => new Date(d).toLocaleString();
const local = (d) => new Date(+new Date(d) - new Date(d).getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
const logout = () => { localStorage.removeItem('fl_user');localStorage.removeItem('fl_token'); user = null; location.hash = '#/login'; };
async function api(path, body, method) {
  const t = localStorage.getItem('fl_token');
  const r = await fetch('/api' + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(t && { Authorization: 'Bearer ' + t }) }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && t) logout();
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
}
function toast(m, ok = true) { const t = document.getElementById('toast'); t.textContent = m; t.className = 'toast' + (ok ? '' : ' bad'); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3500); }

const badge = (s) => `<span class="bd" data-status="${esc(s)}">${esc(String(s).replace('_', ' '))}</span>`;
const fld = (n, l, t = 'text', req = 0, x = '') => `<label class="f">${l}<input name="${n}" type="${t}" ${req ? 'required' : ''} ${x}></label>`;
const sel = (n, l, o, v) => `<label class="f">${l}<select name="${n}">${o.map((x) => { const [a, b] = [].concat(x); return `<option value="${esc(a)}"${a === v ? ' selected' : ''}>${esc(b ?? a)}</option>`; }).join('')}</select></label>`;
const list = (rows, empty, fn) => (rows.length ? `<div class="col">${rows.map((x) => fn(x)).join('')}</div>` : `<p class="card m">${empty}</p>`);
const H = (t) => `<h2 class="h2">${t}</h2>`;
const stat = (n, l, suffix = '') => `<div class="card"><p class="st"><span data-n="${Math.round(n)}">0</span>${suffix}</p><p class="m">${l}</p></div>`;
const row = (main, sub, right, img) => `<div class="card r"><div class="r g8" style="justify-content:flex-start;flex-wrap:nowrap">${img ? `<img class="sm" alt="" src="/uploads/${esc(img)}">` : ''}<div><p style="font-weight:500">${main}</p>${sub ? `<p class="m">${sub}</p>` : ''}</div></div><div class="r g8">${right}</div></div>`;
const bars = (vals, labels, unit) => { const max = Math.max(...vals, 1), bw = 480 / vals.length; return `<svg viewBox="0 0 480 190" role="img" aria-label="Bar chart of ${unit}: ${labels.map((l, i) => `${esc(l)} ${vals[i]}`).join(', ')}" style="width:100%;height:auto">${vals.map((v, i) => { const h = Math.round((v / max) * 125); return `<g><rect class="bar" x="${i * bw + bw * 0.2}" y="${150 - h}" width="${bw * 0.6}" height="${h}" rx="6" fill="#22C55E" style="animation-delay:${i * 60}ms"/><text x="${i * bw + bw / 2}" y="${143 - h}" text-anchor="middle" font-size="12" fill="#166534">${v || ''}</text><text x="${i * bw + bw / 2}" y="172" text-anchor="middle" font-size="11" fill="#475569">${esc(labels[i])}</text></g>`; }).join('')}<line x1="0" x2="480" y1="150" y2="150" stroke="#BBF7D0"/></svg>`; };
const timeline = (h) => { const last = h.at(-1)?.status, rest = ['rejected', 'delivered', 'cancelled'].includes(last) ? [] : SEQ.slice(SEQ.indexOf(last) + 1); const step = (s, w, on) => `<div class="r g8" style="justify-content:flex-start;align-items:flex-start;flex-wrap:nowrap"><span class="dot${on ? '' : ' off'}"></span><div><p style="font-weight:500;text-transform:capitalize">${esc(s.replace('_', ' '))}</p><p class="m">${w}</p></div></div>`; return `<div class="col" style="gap:16px">${h.map((x) => step(x.status, fmt(x.created_at), 1)).join('')}${rest.map((s) => step(s, 'Waiting', 0)).join('')}</div>`; };
function count() {
  document.querySelectorAll('[data-n]').forEach((el) => {
    const t = +el.dataset.n;
    if (!t || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = t.toLocaleString(); return; }
    let t0; const step = (ts) => { t0 ??= ts; const p = Math.min((ts - t0) / 800, 1); el.textContent = Math.round(t * p).toLocaleString(); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}
const readPhoto = (f) => new Promise((ok, no) => {
  if (!f || !f.size) return ok(undefined);
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return no(new Error('Photo must be a JPG, PNG or WebP image'));
  if (f.size > 1.2e6) return no(new Error('Photo must be under 1.2 MB'));
  const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('Could not read the photo')); r.readAsDataURL(f);
});

// ---------- shells ----------
const menuButton = '<button class="menu-toggle" type="button" aria-label="Navigation menu" aria-expanded="false" aria-controls="navigation"><svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/><path d="m5 5 14 14M5 19 19 5"/></svg></button>';
function toggleMenu(btn,open){
 btn.setAttribute('aria-expanded',String(open));
 document.getElementById('navigation').classList.toggle('expanded',open);
}
document.addEventListener('click',e=>{
 const btn=root.querySelector('.menu-toggle');
 if(!btn)return;
 if(btn.contains(e.target))toggleMenu(btn,btn.getAttribute('aria-expanded')!=='true');
 else if(btn.getAttribute('aria-expanded')==='true')toggleMenu(btn,false);
});
document.addEventListener('keydown',e=>{
 const btn=root.querySelector('.menu-toggle[aria-expanded="true"]');
 if(e.key==='Escape' && btn){toggleMenu(btn,false);btn.focus()}
});
const pub = (c) => `<header class="w r pad"><a class="brand" href="#/" style="text-decoration:none">${LEAF} FoodLoop</a>${menuButton}<nav id="navigation" aria-label="Main" class="r g8 pubnav"><a href="#/">Home</a><a href="#/about">About</a><a href="#/how">How it works</a><a href="#/impact">Impact</a><a href="#/contact">Contact</a>${user ? '<a class="btn" href="#/app">Open dashboard</a>' : '<a class="btn gh" href="#/login">Log in</a><a class="btn" href="#/register">Join FoodLoop</a>'}</nav></header><main class="w rise">${c}</main><footer class="w pad m">FoodLoop &nbsp; · &nbsp; <a href="#/how">How it works</a> &nbsp; · &nbsp; <a href="#/contact">Get support</a></footer>`;
const shell = (c, unread) => `<div class="shell"><aside><div class="p16"><a class="brand wh" href="#/">${LEAF} FoodLoop</a>${menuButton}<p class="who">${esc(user.name)}<br><span class="cap">${user.role === 'ngo' ? 'NGO' : user.role}</span></p></div><nav id="navigation" aria-label="Dashboard">${NAV[user.role].map(([s, l]) => `<a class="nv ${cur === s ? 'on' : ''}" href="#/${s}">${l}${s === 'notifications' && unread ? ` <span class="bd" style="background:#fff;margin-left:4px">${unread}</span>` : ''}</a>`).join('')}<button class="nv" data-act="logout">Log out</button></nav></aside><main class="rise">${c}</main></div>`;
const authBox = (title, body, foot) => { root.innerHTML = `<div class="auth"><form class="card col auth-box rise" data-form="${cur}"><a class="brand" href="#/">${LEAF} FoodLoop</a><h1 class="h2" style="margin:0">${title}</h1>${body}${foot ? `<p class="m">${foot}</p>` : ''}</form></div>`; };

// ---------- public pages ----------
const meal=l=>`<article class="card meal">${l.photo?'<img alt="" src="/uploads/'+esc(l.photo)+'">':l.title.includes('biryani')?'<img alt="" src="/biryani.png">':''}<span class="eyebrow">${esc(l.category)}</span><h3 style="margin:0">${esc(l.title)}</h3><p>${l.quantity_available} ${esc(l.unit)} available · ${esc(l.area||l.donor||'Local pickup')}</p><p class="m">Use by ${fmt(l.safe_until)}</p><strong data-expiry="${esc(l.safe_until)}"></strong><a class="btn gh" href="#/${user?'food/'+l.id:'login'}">${user?'View details':'Log in to view'} →</a></article>`;
async function home() {
  let s = null; try { s = await api('/stats'); } catch {}
  const featured=await api('/featured').catch(()=>[]);
  root.innerHTML = pub(`<section class="hero"><div><span class="eyebrow">Community food rescue</span><h1>Rescue food.<br><em>Feed hope<b>.</b></em></h1>
  <p class="lead">Share extra meals from your kitchen with local NGOs. Volunteers collect the food and deliver it where it’s needed.</p>
  <div class="r"><a class="btn" href="#/${user?(user.role==='donor'?'post':'app'):'register'}">${user && user.role!=='donor'?'Dashboard':'Donate food'} &nbsp; →</a><a class="btn gh" href="#/${user?(user.role==='ngo'?'explore':'how'):'register/ngo'}">${user && user.role!=='ngo'?'How it works':'Find food'}</a></div></div>
  <figure class="plate"><img src="/biryani.png" alt="Vegetable biryani with fresh coriander and raita"><figcaption>${LEAF}<div>Vegetable biryani<small>One dish, many shared meals</small></div></figcaption></figure></section>
  ${s ? `<div class="g3 impact">${stat(s.completed, 'Donations delivered')}${stat(s.kg, 'Kilograms rescued')}${stat(s.meals, 'Estimated meals')}</div>${s.demo ? '<p class="m" style="margin-top:12px">These totals include demo data.</p>' : ''}` : '<p class="m">Live numbers are unavailable right now.</p>'}
  ${featured.length?H('Available now')+'<div class="foodgrid">'+featured.map(meal).join('')+'</div>':''}
  ${H('How FoodLoop works')}<div class="g3">${[['Donors', 'Post surplus with a safe-use deadline and allergen notes.'], ['NGOs', 'Get verified, claim a share and schedule collection.'], ['Volunteers', 'Pick up and deliver with a confirmation code.']].map(([t, d]) => `<div class="card"><p style="font-weight:600;color:#166534">${t}</p><p class="m" style="margin-top:6px">${d}</p></div>`).join('')}</div>`);
  count();
}
const about = () => { root.innerHTML = pub(`<h1 class="hd">Surplus food, handled with care.</h1><p class="lead">FoodLoop connects kitchens with extra food to NGOs that feed people, and volunteers who carry it between them. Every claim is tracked from request to delivery.</p>
  <div class="g2">${[['Safety first', 'Every listing has a safe-use deadline, allergen notes and storage details. Anyone can report a problem and admins review it.'], ['Verified NGOs', 'NGOs cannot request food until an admin has checked their registration details.'], ['No double claims', 'Quantities are locked when requested, so two NGOs never take the same food.'], ['Honest numbers', 'Impact counts delivered donations only. Meals are an estimate at 400 g each.']].map(([t, d]) => `<div class="card"><p style="font-weight:600;color:#166534">${t}</p><p class="m" style="margin-top:6px">${d}</p></div>`).join('')}</div>`); };
const how = () => { root.innerHTML = pub(`<h1 class="hd">From surplus to supper in four steps.</h1><div class="g2" style="margin-top:28px">${[['Donor posts food', 'Quantity, safe-use time, allergens, storage and pickup address, with an optional photo.'], ['NGO requests a share', 'A verified NGO claims the quantity it can collect. The donor accepts or rejects.'], ['Pickup is scheduled', 'The NGO picks a time and assigns a volunteer. Everyone gets a notification.'], ['Volunteer delivers', 'The donor gives a pickup code at handover. The volunteer confirms pickup, then delivery.']].map(([t, d], i) => `<div class="card r" style="justify-content:flex-start;align-items:flex-start;flex-wrap:nowrap"><span class="bd" style="font-size:16px;padding:4px 12px">${i + 1}</span><div><p style="font-weight:600;color:#166534">${t}</p><p class="m" style="margin-top:4px">${d}</p></div></div>`).join('')}</div>`); };
async function impact() {
  const [s, w] = await Promise.all([api('/stats'), api('/stats/weekly')]);
  root.innerHTML = pub(`<h1 class="hd">Counted only when it is delivered.</h1><div class="g3" style="margin-top:28px">${stat(s.completed, 'Donations delivered')}${stat(s.kg, 'Kilograms rescued')}${stat(s.meals, 'Estimated meals')}</div>
  <div class="card" style="margin-top:16px"><p style="font-weight:600;margin-bottom:8px">Kilograms rescued per week (last 8 weeks)</p>${bars(w.kg, w.labels, 'kilograms rescued')}</div><p class="m" style="margin-top:12px">Meals are estimated at 400 g per meal. ${s.demo ? 'Figures include demo data.' : ''}</p>`); count();
}
const contact = () => { root.innerHTML = pub(`<h1 class="hd">Talk to the FoodLoop team.</h1><div class="g2" style="margin-top:28px"><form class="card col" data-form="contact">${fld('name', 'Name', 'text', 1)}${fld('email', 'Email', 'email', 1)}<label class="f">Message<input name="message" required></label><button class="btn">Send message</button></form><div class="card"><p style="font-weight:600;color:#166534">Contact support</p><p class="m" style="margin-top:8px">Include your request number if you need help with a pickup.<br>Messages sent here are saved for the admin inbox.</p></div></div>`); };
function authPage(kind) {
  const reg = kind === 'register';
  authBox(reg ? 'Create account' : 'Log in', `${reg ? sel('role', 'I am a', ['donor', 'ngo', 'volunteer']) + fld('name', 'Your name', 'text', 1) : ''}${fld('email', 'Email', 'email', 1)}${fld('password', reg ? 'Password (8+ characters)' : 'Password', 'password', 1, reg ? 'minlength="8"' : '')}
  ${reg ? `<div id="org" class="col">${fld('orgName', 'Organization name', 'text', 1)}${fld('address', 'Organization address')}</div><p class="am" id="note" hidden>NGO accounts can request food after an admin verifies them. Add your registration number under Organization after you log in.</p>` : ''}
  <button class="btn">${reg ? 'Create account' : 'Log in'}</button>${reg ? '' : '<a class="m" href="#/forgot">Forgot password?</a>'}`, reg ? 'Already registered? <a href="#/login">Log in</a>' : 'New here? <a href="#/register">Create an account</a>');
  if (reg) { const r = root.querySelector('[name=role]'); const upd = () => { root.querySelector('#org').hidden = r.value === 'volunteer'; root.querySelector('[name=orgName]').required = r.value !== 'volunteer'; root.querySelector('#note').hidden = r.value !== 'ngo'; }; if(location.hash.endsWith('/ngo'))r.value='ngo'; r.onchange = upd; upd(); }
}
const forgot = () => authBox('Forgot password', `${fld('email', 'Email', 'email', 1)}<div id="resetnote"></div><button class="btn">Request reset link</button>`, '<a href="#/login">Back to log in</a>');
const reset = (token) => authBox('Reset password', `<input type="hidden" name="token" value="${esc(token)}">${fld('password', 'New password (8+ characters)', 'password', 1, 'minlength="8"')}<button class="btn">Save new password</button>`, '<a href="#/login">Back to log in</a>');

// ---------- shared request pieces ----------
const reqRow = (r) => { const d = user.role === 'donor', n = user.role === 'ngo';
  return row(`${d ? esc(r.ngo) + ' wants ' : ''}${r.quantity} ${esc(r.unit)} of ${esc(r.title)}`, [d && ['accepted', 'scheduled'].includes(r.status) ? `Pickup code: <b>${esc(r.reference_code)}</b>` : '', r.pickup_at ? `Pickup ${fmt(r.pickup_at)}${r.volunteer ? ' with ' + esc(r.volunteer) : ''}` : ''].filter(Boolean).join(' · '),
    `${badge(r.status)}${d && r.status === 'requested' ? `<button class="btn" data-act="decide" data-id="${r.id}" data-accept="1">Accept</button><button class="btn gh" data-act="decide" data-id="${r.id}">Reject</button>` : ''}${n && ['requested', 'accepted'].includes(r.status) ? `<button class="btn gh" data-act="cancelreq" data-id="${r.id}">Cancel</button>` : ''}<a class="btn gh" href="#/request/${r.id}">Details</a>`); };
const scheduleForm = (id, vols) => `<form class="r g8" data-form="schedule" data-id="${id}" style="justify-content:flex-start"><input name="pickupAt" type="datetime-local" required aria-label="Pickup time" style="padding:9px;border:1px solid #BBF7D0;border-radius:8px"><select name="volunteerId" required aria-label="Volunteer" style="padding:9px;border:1px solid #BBF7D0;border-radius:8px"><option value="">Choose volunteer</option>${vols.map((v) => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select><button class="btn">Schedule pickup</button></form>`;
const advanceForm = (id, status) => `<form class="r g8" data-form="advance" data-id="${id}" data-status="${status}" style="justify-content:flex-start">${status === 'scheduled' ? '<input name="code" required placeholder="Pickup code" aria-label="Pickup code" style="padding:9px;border:1px solid #BBF7D0;border-radius:8px">' : ''}<button class="btn">${status === 'scheduled' ? 'Confirm pickup' : 'Mark delivered'}</button></form>`;

// ---------- donor ----------
async function donorDash() {
  const [m, r] = await Promise.all([api('/listings/mine'), api('/requests')]);
  return `${H('Welcome, ' + esc(user.name))}<div class="g3">${stat(m.filter((l) => l.status === 'available').length, 'Active listings')}${stat(r.filter((x) => x.status === 'requested').length, 'Requests awaiting you')}${stat(r.filter((x) => x.status === 'delivered').length, 'Deliveries completed')}</div>${H('Latest requests')}${list(r.slice(0, 3), 'No requests yet. Post food and NGOs will find it.', reqRow)}<p style="margin-top:16px"><a class="btn" href="#/post">Post surplus food</a></p>`;
}
async function post(id) {
  const l = id ? (await api('/listings/mine')).find((x) => String(x.id) === id) : null;
  if (id && !l) throw new Error('Listing not found');
  const v = (k) => (l ? esc(l[k]) : '');
  return `${H(l ? 'Edit listing' : 'Post surplus food')}<form class="card g2" data-form="save" data-id="${id || ''}">${fld('title', 'Food name', 'text', 1, `value="${v('title')}"`)}${sel('category', 'Category', CATS, l?.category)}${fld('quantity', 'Quantity', 'number', 1, `min="0.1" step="0.1" value="${l ? l.quantity_total : ''}"`)}${sel('unit', 'Unit', ['kg', 'portions'], l?.unit)}
  ${fld('safeUntil', 'Safe to eat until', 'datetime-local', 1, `value="${l ? local(l.safe_until) : ''}"`)}${fld('allergens', 'Known allergens', 'text', 0, `value="${v('allergens')}"`)}${fld('storage', 'Storage details', 'text', 0, `value="${v('storage_notes')}"`)}${fld('pickupAddress', 'Pickup address', 'text', 1, `value="${v('pickup_address')}"`)}
  ${fld('prepared','Prepared at','datetime-local',0,l?.prepared?'value="'+local(l.prepared)+'"':'')}${fld('area','Public pickup area','text',0,'value="'+v('area')+'"')}${fld('instructions','Private pickup instructions','text',0,'value="'+v('instructions')+'"')}
  <label class="f span2">Food photo (JPG, PNG or WebP, up to 1.2 MB)<input name="photo" type="file" accept="image/png,image/jpeg,image/webp"></label>${l?.photo ? `<img class="thumb span2" alt="Current photo" src="/uploads/${esc(l.photo)}">` : ''}<button class="btn span2">${l ? 'Save changes' : 'Publish listing'}</button></form>`;
}
async function listings() {
  const m = await api('/listings/mine');
  return `<div class="r"><h2 class="h2" style="margin:0">My food listings</h2><a class="btn" href="#/post">New listing</a></div><div style="margin-top:12px">${list(m, 'No listings yet. Post your first surplus food.', (l) => row(esc(l.title), `${l.quantity_available} of ${l.quantity_total} ${esc(l.unit)} left · safe until ${fmt(l.safe_until)}`, `${badge(l.status)}${l.status === 'available' ? `<a class="btn gh" href="#/post/${l.id}">Edit</a><button class="btn gh" data-act="cancel" data-id="${l.id}">Cancel</button>` : ''}`, l.photo))}</div>`;
}
async function requests() { const r = await api('/requests'); return `${H('Donation requests')}${list(r, 'No requests yet. NGOs will appear here when they claim your food.', reqRow)}`; }

// ---------- NGO ----------
async function ngoDash() {
  const r = await api('/requests');
  return `${user.verified ? '' : '<p class="am" style="margin-bottom:16px">Your NGO is waiting for admin verification. Add your registration details under Organization. You can browse food now and request it once verified.</p>'}${H('Welcome, ' + esc(user.name))}<div class="g3">${stat(r.filter((x) => ['requested', 'accepted', 'scheduled', 'picked_up'].includes(x.status)).length, 'Active requests')}${stat(r.filter((x) => x.status === 'delivered').length, 'Deliveries received')}<div class="card"><p class="st" style="font-size:22px">${user.verified ? 'Verified' : 'Pending'}</p><p class="m">Organization status</p></div></div>${H('My requests')}${list(r, "You haven't requested any food yet.", reqRow)}<p style="margin-top:16px"><a class="btn" href="#/explore">Explore available food</a></p>`;
}
async function explore() {
  const food = (await api('/listings?' + new URLSearchParams(flt))).filter(l=>(!flt.area||l.area?.toLowerCase().includes(flt.area.toLowerCase()))&&l.quantity_available>=Number(flt.min||0)&&(!flt.before||Date.parse(l.safe_until)<=Date.parse(flt.before)));
  return `${H('Available food')}<form class="r g8" data-form="filter" style="justify-content:flex-start;margin-bottom:16px">${fld('q', 'Search', 'search', 0, `value="${esc(flt.q)}"`)}${sel('category', 'Category', [['', 'All categories'], ...CATS], flt.category)}${fld('area','Pickup area','search',0,'value="'+esc(flt.area)+'"')}${fld('min','Min. quantity','number',0,'min="0" step=".1" value="'+esc(flt.min)+'"')}${fld('before','Use by','datetime-local',0,'value="'+esc(flt.before)+'"')}${sel('sort', 'Sort', [['soon', 'Expiring soonest'], ['qty', 'Largest quantity']], flt.sort)}<button class="btn" style="align-self:flex-end">Apply</button></form>
  ${food.length?'<div class="foodgrid">'+food.map(meal).join('')+'</div>':'No matches. Try a different area or deadline.'}`;
}
async function food(id) {
  const l = await api('/listings/' + id), canAsk = user.role === 'ngo' && l.status === 'available' && l.quantity_available > 0;
  return `${H('Food details')}<div class="g2"><div class="card col">${l.photo ? `<img class="thumb" alt="" src="/uploads/${esc(l.photo)}">` : ''}<div class="r"><p style="font-weight:600">${esc(l.title)}</p>${badge(l.status)}</div><p class="m">From ${esc(l.donor)} · ${esc(l.category)}<br>${l.quantity_available} of ${l.quantity_total} ${esc(l.unit)} left · safe until ${fmt(l.safe_until)}<br>Allergens: ${esc(l.allergens || 'None listed')}<br>Area: ${esc(l.area||'Not specified')}<br>Prepared: ${l.prepared?fmt(l.prepared):'Not specified'}<br>Storage: ${esc(l.storage_notes || 'Not specified')}</p><p class="am">The pickup address is shared after the donor accepts your request.</p></div>
  <div class="col">${canAsk ? `<form class="card col" data-form="request" data-id="${l.id}"><p style="font-weight:600">Request this food</p>${fld('quantity', 'Quantity you can collect', 'number', 1, `min="0.1" step="0.1" max="${l.quantity_available}"`)}${fld('preferred','Preferred pickup','datetime-local')}<button class="btn">Send request</button></form>` : ''}
  ${user.role !== 'admin' ? `<form class="card col" data-form="report" data-id="${l.id}"><p style="font-weight:600">Report a safety problem</p>${fld('description', 'What is wrong?', 'text', 1)}<button class="btn gh">Send report</button></form>` : ''}</div></div>`;
}

// ---------- volunteer ----------
async function volDash() {
  const t = await api('/requests');
  return `${H('My pickup tasks')}${list(t, 'No tasks assigned yet. An NGO will assign you when food is ready.', (x) => `<div class="card col"><div class="r"><p style="font-weight:500">${x.quantity} ${esc(x.unit)} of ${esc(x.title)} for ${esc(x.ngo)}</p><div class="r g8">${badge(x.status)}<a class="btn gh" href="#/request/${x.id}">Details</a></div></div><p class="m">Pickup at ${esc(x.pickup_address)} · ${x.pickup_at ? fmt(x.pickup_at) : ''}</p>${['scheduled', 'picked_up'].includes(x.status) ? advanceForm(x.id, x.status) : ''}</div>`)}`;
}

// ---------- request details / tracking / task ----------
const messages=rows=>rows.map(x=>`<p><b>${esc(x.name)}</b> <small>${esc(x.role)} · ${fmt(x.created_at)}</small><br>${esc(x.message)}</p>`).join('')||'<p class="m">No messages yet. Coordinate the handover here.</p>';
async function request(id) {
  const r = await api('/requests/' + id), vols = user.role === 'ngo' && r.status === 'accepted' ? await api('/volunteers') : [];
  const act = [];
  if (user.role === 'donor' && r.status === 'requested') act.push(`<div class="r g8" style="justify-content:flex-start"><button class="btn" data-act="decide" data-id="${r.id}" data-accept="1">Accept</button><button class="btn gh" data-act="decide" data-id="${r.id}">Reject</button></div>`);
  if (user.role === 'ngo' && r.status === 'accepted') act.push(scheduleForm(r.id, vols));
  if (user.role === 'ngo' && ['requested', 'accepted'].includes(r.status)) act.push(`<div><button class="btn gh" data-act="cancelreq" data-id="${r.id}">Cancel request</button></div>`);
  if (user.role === 'volunteer' && ['scheduled', 'picked_up'].includes(r.status)) act.push(advanceForm(r.id, r.status));
  return `${H(user.role==='volunteer'?'Volunteer task':user.role==='ngo'?(r.status==='accepted'?'Schedule pickup':'Pickup and delivery tracking'):'Donation details')}<div class="g2"><div class="card col">${r.photo ? `<img class="thumb" alt="" src="/uploads/${esc(r.photo)}">` : ''}<div class="r"><p style="font-weight:600">${esc(r.title)}</p>${badge(r.status)}</div><p class="m">${r.quantity} ${esc(r.unit)} · from ${esc(r.donor)} to ${esc(r.ngo)}</p>
  ${r.reason?'<p>Declined: '+esc(r.reason)+'</p>':''}${r.preferred?'<p>Preferred pickup: '+fmt(r.preferred)+'</p>':''}${r.instructions?'<p>'+esc(r.instructions)+'</p>':''}
  ${r.status==='delivered'?'<button class="btn gh" data-act="print">Print delivery receipt</button>':''}
  ${r.pickup_address ? `<p class="m">Pickup: <a target="_blank" rel="noreferrer" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.pickup_address)}">${esc(r.pickup_address)}</a></p>` : '<p class="am">The pickup address appears after the donor accepts.</p>'}${r.pickup_at ? `<p class="m">Scheduled ${fmt(r.pickup_at)}${r.volunteer ? ' with ' + esc(r.volunteer) : ''}</p>` : ''}
  ${r.reference_code ? `<div><p class="m" style="margin-bottom:6px">Pickup confirmation code. Give it to the volunteer at handover.</p><div class="code">${esc(r.reference_code)}</div></div>` : ''}${act.join('')}</div>
  <div class="card"><p style="font-weight:600;margin-bottom:12px">Status history</p>${timeline(r.history)}</div></div>
  ${user.role==='admin'?'':`<form class="card col" data-form="chat" data-id="${r.id}" data-status="${esc(r.status)}" style="margin-top:18px"><b>Pickup chat · #${r.id}</b><div class="col" id="thread">${messages(await api('/requests/'+r.id+'/chat'))}</div><label class="f">Message the pickup team<input name="message" maxlength="500" required></label><button class="btn">Send message</button></form>`}`;
}

// ---------- settings / organization / notifications ----------
async function onboarding() {
  const me = await api('/me'), o = me.org || {}, v = (k) => esc(o[k] || '');
  return `${H('Organization and verification')}<p class="${o.verification_status === 'verified' ? 'bd' : 'am'}" style="display:inline-block;margin-bottom:16px">${o.verification_status === 'verified' ? 'Verified' : o.verification_status === 'rejected' ? 'Rejected. Update your details and save to apply again.' : user.role === 'ngo' ? 'Pending admin review' : 'No verification needed for donors'}</p>
  <form class="card g2" data-form="org">${fld('name', 'Organization name', 'text', 1, `value="${v('name')}"`)}${sel('type', 'Type', ['restaurant', 'canteen', 'hotel', 'caterer', 'event organizer', 'ngo'], o.type)}${fld('regNumber', 'Registration number' + (user.role === 'ngo' ? ' (required)' : ''), 'text', 0, `value="${v('reg_number')}"`)}${fld('phone', 'Phone', 'tel', 0, `value="${v('phone')}"`)}${fld('address', 'Address', 'text', 0, `value="${v('address')}"`)}${fld('description', 'What you do', 'text', 0, `value="${v('description')}"`)}<label class="f span2">Verification document (private image, up to 1.2 MB)<input type="file" name="proof" accept="image/png,image/jpeg,image/webp"></label><button class="btn span2">Save organization</button></form>`;
}
async function settings() {
  const me = await api('/me');
  return `${H('Profile settings')}<button class="btn gh" style="margin-bottom:20px" data-act="theme">Toggle light / dark mode</button><div class="g2"><form class="card col" data-form="profile">${fld('name', 'Name', 'text', 1, `value="${esc(me.name)}"`)}<label class="f">Email<input value="${esc(me.email)}" disabled></label>${fld('phone', 'Phone', 'tel', 0, `value="${esc(me.phone || '')}"`)}<button class="btn">Save profile</button></form>
  <form class="card col" data-form="password">${fld('current', 'Current password', 'password', 1)}${fld('password', 'New password (8+ characters)', 'password', 1, 'minlength="8"')}<button class="btn">Change password</button></form></div>`;
}
async function notifs() {
  const n = await api('/notifications'); const body = list(n, 'Nothing new yet. Updates about your requests and pickups appear here.', (x) => `<div class="card ${x.is_read ? '' : 'unread'}">${esc(x.message)}<p class="m">${fmt(x.created_at)}</p></div>`);
  if (n.some((x) => !x.is_read)) api('/notifications/read', {}).catch(() => {});
  return `<div class="r"><h2 class="h2" style="margin:0">Notifications</h2></div><div style="margin-top:12px">${body}</div>`;
}

// ---------- admin ----------
const orgBtns = (o) => `${o.vs !== 'verified' ? `<button class="btn" data-act="verify" data-id="${o.org_id}" data-status="verified">Verify</button>` : ''}${o.vs !== 'rejected' ? `<button class="btn gh" data-act="verify" data-id="${o.org_id}" data-status="rejected">Reject</button>` : ''}`;
async function adminDash() {
  const [a, users, rep, log] = await Promise.all([api('/admin/analytics'), api('/admin/users'), api('/admin/reports'), api('/admin/audit')]);
  const pending = users.filter((u) => u.role === 'ngo' && u.vs === 'pending');
  return `${H('Platform overview')}<div class="g3">${stat(a.delivered, 'Donations delivered')}${stat(a.kg, 'Kilograms rescued')}${stat(rep.filter((x) => x.status === 'open').length, 'Open safety reports')}</div>${H('NGOs awaiting verification')}${list(pending, 'No NGOs are waiting.', (u) => row(esc(u.org), esc(u.email), `${badge(u.vs)}${orgBtns(u)}`))}${H('Recent activity')}${list(log, 'No admin activity yet.', (x) => `<div class="card m">${esc(x.name || 'System')} · ${esc(x.action.replace(/_/g, ' '))} · ${fmt(x.created_at)}</div>`)}`;
}
async function users() {
  const u = await api('/admin/users');
  return `${H('Users and NGOs')}<label class="f">Search users<input id="usersearch" type="search" style="margin-bottom:16px"></label>${list(u, 'No users yet.', (x) => row(esc(x.name), `${esc(x.role)} · ${esc(x.email)}${x.org ? ' · ' + esc(x.org) : ''}`, `${esc(x.reg_number)}${x.has_proof?'<button class="btn gh" data-act="proof" data-id="'+x.org_id+'">View proof</button>':''}${badge(x.status)}${x.role === 'ngo' ? badge('org ' + x.vs) + orgBtns(x) : ''}${x.role !== 'admin' ? `<button class="btn gh" data-act="userstatus" data-id="${x.id}" data-status="${x.status === 'active' ? 'suspended' : 'active'}">${x.status === 'active' ? 'Suspend' : 'Reactivate'}</button>` : ''}`))}`;
}
async function reports() {
  const a = await api('/admin/analytics?'+new URLSearchParams(dates));
  return `<div class="r"><h2 class="h2" style="margin:0">Reports and analytics</h2><button class="btn" data-act="csv">Download CSV</button></div><form class="r card" style="margin-top:18px" data-form="dates">${fld('from','Requests from','date',0,'value="'+esc(dates.from)+'"')}${fld('to','Through','date',0,'value="'+esc(dates.to)+'"')}<button class="btn">Apply dates</button><span>${a.cancelled} cancelled</span></form><div class="g3" style="margin-top:12px">${stat(a.delivered, 'Donations delivered')}${stat(a.kg, 'Kilograms rescued')}${a.successRate === null ? '<div class="card"><p class="st">n/a</p><p class="m">Pickup success rate (no accepted requests yet)</p></div>' : stat(a.successRate, 'Pickup success rate (delivered of accepted)', '%')}</div>
  <div class="g2" style="margin-top:16px"><div class="card"><p style="font-weight:600;margin-bottom:8px">Last 8 weeks · all deliveries (kg)</p>${bars(a.weekly.kg, a.weekly.labels, 'kilograms per week')}</div><div class="card"><p style="font-weight:600;margin-bottom:8px">Kilograms by category</p>${a.byCategory.length ? bars(a.byCategory.map((c) => c.kg), a.byCategory.map((c) => c.category.split(' ')[0]), 'kilograms by category') : '<p class="m">No delivered donations yet.</p>'}</div></div>
  ${H('Top donors')}${list(a.topDonors, 'No delivered donations yet.', (d) => row(esc(d.name), '', `<b>${d.kg} kg</b>`))}`;
}
async function inbox() {
  const [rep, msg] = await Promise.all([api('/admin/reports'), api('/admin/messages')]);
  return `${H('Safety reports')}${list(rep, 'No safety reports.', (x) => row(`${esc(x.title)}`, `${esc(x.description)} · from ${esc(x.reporter)} · ${fmt(x.created_at)}`, `${badge(x.status)}${x.status === 'open' ? `<button class="btn" data-act="reportstatus" data-id="${x.id}" data-status="reviewed">Mark reviewed</button>` : ''}${x.status !== 'closed' ? `<button class="btn gh" data-act="reportstatus" data-id="${x.id}" data-status="closed">Close</button>` : ''}`))}${H('Contact messages')}${list(msg, 'No messages yet.', (m) => row(`${esc(m.name)} <span class="m">${esc(m.email)}</span>`, `${esc(m.message)} · ${fmt(m.created_at)}`, ''))}`;
}

// ---------- routing ----------
const PUBLIC = { '': home, about, how, impact, contact, forgot, reset, login: () => authPage('login'), register: () => authPage('register') };
const PAGES = { app: () => ({ donor: donorDash, ngo: ngoDash, volunteer: volDash, admin: adminDash }[user.role])(), post, listings, requests, explore, food, request, track: request, onboarding, settings, notifications: notifs, users, reports, inbox };
async function route() {
  const [, seg = '', arg] = (location.hash.slice(1) || '/').split('/'); cur = seg; if(arg && !['reset','register'].includes(seg)&& !/^\d+$/.test(arg)){location.hash='#/';return}
  try {
    if (Object.hasOwn(PUBLIC, seg)) return await PUBLIC[seg](arg);
    if (!user) { location.hash = '#/login'; return; }
    root.innerHTML = '<div class="shell"><main><div class="sk"></div></main></div>';
    try {
      const [html, un] = await Promise.all([(Object.hasOwn(PAGES, seg) ? PAGES[seg] : PAGES.app)(arg), api('/notifications/count').catch(() => ({ n: 0 }))]);
      root.innerHTML = shell(html, un.n); count();
    } catch (e) { root.innerHTML = shell(`<p class="am">${esc(e.message)}</p>`, 0); }
  } catch (e) { toast(e.message, false); }
}
const done = (msg, hash) => { toast(msg); if (hash && location.hash !== hash) location.hash = hash; else route(); };
let dates={};
async function refreshChat(){
 const form=root.querySelector('form[data-form="chat"]');if(!form||document.hidden)return;
 const path='/requests/'+form.dataset.id;
 const [rows,r]=await Promise.all([api(path+'/chat'),api(path)]);
 if(!form.isConnected)return;
 if(r.status!==form.dataset.status&&!form.elements.message.value&&!form.closest('main').querySelector('form:focus-within'))return route();
 form.querySelector('#thread').innerHTML=messages(rows)
}
setInterval(()=>refreshChat().catch(()=>{}),8000);
const forms = {
  chat:async(d,el)=>{await api('/requests/'+el.dataset.id+'/chat',d);el.reset();await refreshChat()},
  dates:async d=>{if(d.from&&d.to&&d.from>d.to)throw Error('Start date must precede end date');dates=d;await route()},
  login: async (d) => { const r = await api('/auth/login', d); localStorage.setItem('fl_token', r.token); localStorage.setItem('fl_user', JSON.stringify(r.user)); user = r.user; location.hash = '#/app'; },
  register: async (d) => { await api('/auth/register', d); toast('Account created. Log in to continue.'); location.hash = '#/login'; },
  forgot: async (d) => { const r = await api('/auth/forgot', d); document.getElementById('resetnote').innerHTML = r.demoLink ? `<p class="am">Prototype only: no email is sent. <a href="${esc(r.demoLink)}">Open your reset link</a>.</p>` : '<p class="am">If registered, contact the local server operator for your one-time reset link.</p>'; },
  reset: async (d) => { await api('/auth/reset', d); toast('Password changed. Log in with the new one.'); location.hash = '#/login'; },
  contact: async (d, el) => { await api('/contact', d); el.reset(); toast('Message sent. Thank you.'); },
  save: async (d, el) => { const photo = await readPhoto(el.photo.files[0]); delete d.photo; if (photo) d.photo = photo; if(d.prepared)d.prepared=new Date(d.prepared).toISOString(); d.safeUntil = new Date(d.safeUntil).toISOString(); const id = el.dataset.id; await api(id ? '/listings/' + id : '/listings', d, id ? 'PUT' : 'POST'); done(id ? 'Listing updated' : 'Listing published', '#/listings'); },
  filter: async (d) => { flt = d; await route(); },
  request: async (d, el) => { const r = await api(`/listings/${el.dataset.id}/request`, { quantity: Number(d.quantity),preferred:d.preferred?new Date(d.preferred).toISOString():null }); done('Request sent to the donor', '#/request/' + r.id); },
  report: async (d, el) => { await api(`/listings/${el.dataset.id}/report`, d); el.reset(); toast('Report sent to the admins'); },
  schedule: async (d, el) => { await api(`/requests/${el.dataset.id}/schedule`, { pickupAt: new Date(d.pickupAt).toISOString(), volunteerId: Number(d.volunteerId) }); done('Pickup scheduled'); },
  advance: async (d, el) => { await api(`/requests/${el.dataset.id}/advance`, { code: d.code || '' }); done(el.dataset.status === 'scheduled' ? 'Pickup confirmed' : 'Marked as delivered'); },
  profile: async (d) => { await api('/me', d, 'PUT'); user = { ...user, name: d.name }; localStorage.setItem('fl_user', JSON.stringify(user)); done('Profile saved'); },
  org: async (d,el) => { d.proof=await readPhoto(el.proof.files[0]);await api('/org', d, 'PUT');if(user.role==='ngo'){user.verified=false;localStorage.setItem('fl_user',JSON.stringify(user))} done('Organization saved'); },
  password: async (d, el) => { await api('/me/password', d); el.reset(); logout();toast('Password changed. Sign in again'); },
};
const acts = {
  theme:()=>{localStorage.setItem('fl_theme',localStorage.getItem('fl_theme')==='dark'?'light':'dark');theme()},
  print:()=>window.print(),
  proof:async b=>{const {proof}=await api('/admin/proof/'+b.id);if(!proof)return;const dialog=document.createElement('dialog');dialog.innerHTML='<form method="dialog"><button class="btn">Close</button></form><img style="max-width:78vw;max-height:72vh" alt="Organization document">';dialog.querySelector('img').src=proof;document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal()},
  logout,
  decide: async (b) => { const reason=b.accept==='1'?'':prompt('Reason for declining this request');if(reason===null)return;await api(`/requests/${b.id}/decision`, { accept: b.accept === '1',reason }); done(b.accept === '1' ? 'Request accepted' : 'Request rejected'); },
  cancelreq: async (b) => { await api(`/requests/${b.id}/cancel`, {}); done('Request cancelled'); },
  cancel: async (b) => { await api(`/listings/${b.id}/cancel`, {}); done('Listing cancelled'); },
  verify: async (b) => { await api(`/admin/orgs/${b.id}/verify`, { status: b.status }); done(`Organization ${b.status}`); },
  userstatus: async (b) => { await api(`/admin/users/${b.id}/status`, { status: b.status }); done(`User ${b.status}`); },
  reportstatus: async (b) => { await api(`/admin/reports/${b.id}`, { status: b.status }); done(`Report ${b.status}`); },
  csv: async () => { const r = await fetch('/api/admin/report.csv?'+new URLSearchParams(dates), { headers: { Authorization: 'Bearer ' + localStorage.getItem('fl_token') } }); if (!r.ok) throw new Error('Download failed'); const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'foodloop-report.csv'; a.click(); URL.revokeObjectURL(a.href); },
};
document.addEventListener('submit', async (e) => { const n = e.target.dataset.form; if (!n) return; e.preventDefault(); try { await forms[n](Object.fromEntries(new FormData(e.target)), e.target); } catch (x) { toast(x.message, false); } });
document.addEventListener('click', async (e) => { const b = e.target.closest('[data-act]'); if (!b) return; try { await acts[b.dataset.act](b.dataset); } catch (x) { toast(x.message, false); } });
document.addEventListener('input',e=>{if(e.target.id==='usersearch')root.querySelectorAll('main .card').forEach(row=>row.hidden=!row.textContent.toLowerCase().includes(e.target.value.toLowerCase()))});
function timers(){document.querySelectorAll('[data-expiry]').forEach(e=>{const n=Math.ceil((Date.parse(e.dataset.expiry)-Date.now())/60000);e.textContent=n>0?Math.floor(n/60)+'h '+n%60+'m left':'Expired';e.style.color=n<60?'#b54708':'#047857'})}
new MutationObserver(()=>{timers();root.querySelectorAll('input[type=password]:not([data-toggle])').forEach(i=>{i.dataset.toggle='1';const b=document.createElement('button');b.type='button';b.className='btn gh';b.textContent='Show password';b.onclick=()=>{i.type=i.type==='password'?'text':'password';b.textContent=i.type==='text'?'Hide password':'Show password'};i.parentNode.after(b)})}).observe(root,{childList:true});
setInterval(timers,30000);
setInterval(async()=>{if(!user||document.hidden||!root.querySelector('aside'))return;try{const {n}=await api('/notifications/count');const link=root.querySelector('a[href="#/notifications"]');if(link)link.textContent='Notifications'+(n?' ('+n+')':'');}catch{}},12000);
addEventListener('hashchange',()=>{window.scrollTo(0,0);route()});route();
