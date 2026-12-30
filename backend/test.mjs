import { spawn } from 'node:child_process';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const PORT = 3100 + Math.floor(Math.random() * 800), DB = `fl-test-${process.pid}.db`, B = `http://127.0.0.1:${PORT}/api`;
let srv;
before(async () => {
  srv = spawn('node', ['backend/server.js', '--demo'], { env: { ...process.env, PORT, DB_FILE: DB }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { await fetch(B + '/stats'); return; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  throw new Error('server did not start');
});
after(async () => { const exited=new Promise(resolve=>srv.once('exit',resolve)); if(srv.kill())await exited; for (const s of ['', '-wal', '-shm']) fs.rmSync(DB + s, { force: true }); });

const call = async (p, { token, body, method } = {}) => {
  const r = await fetch(B + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
};
const login = async (e) => (await call('/auth/login', { body: { email: e, password: 'Demo@12345' } })).data;
const soon = (h) => new Date(Date.now() + h * 3600e3).toISOString();

test('auth guards and validation', async () => {
  assert.equal((await call('/requests')).status, 401);
  const donor = await login('donor@demo.foodloop.test'), ngo = await login('ngo1@demo.foodloop.test');
  assert.equal((await call('/admin/orgs', { token: donor.token })).status, 403);
  assert.equal((await call('/listings', { token: ngo.token, body: {} })).status, 403);
  assert.equal((await call('/listings', { token: donor.token, body: { title: 'x', quantity: -1, unit: 'kg', pickupAddress: 'a', safeUntil: soon(1) } })).status, 400);
  assert.equal((await call('/auth/login', { body: { email: 'donor@demo.foodloop.test', password: 'wrong' } })).status, 401);
  assert.equal((await call('/auth/register', { body: { name: 'A', email: 'a@b.co', password: 'short', role: 'donor', orgName: 'X' } })).status, 400);
  assert.equal((await call('/auth/register', { body: { name: 'Dup', email: 'donor@demo.foodloop.test', password: 'longenough1', role: 'volunteer' } })).status, 409);
});

test('full donation flow, over-allocation guard, unverified NGO, impact and CSV', async () => {
  const [donor, n1, n2, vol, admin] = await Promise.all(['donor', 'ngo1', 'ngo2', 'volunteer', 'admin'].map((n) => login(`${n}@demo.foodloop.test`)));
  const s0 = (await call('/stats')).data;
  const l = await call('/listings', { token: donor.token, body: { title: '[DEMO] Test rice', quantity: 10, unit: 'kg', pickupAddress: '1 Test Rd', safeUntil: soon(6) } });
  assert.equal(l.status, 201);
  const [a, b] = await Promise.all([n1, n2].map((n) => call(`/listings/${l.data.id}/request`, { token: n.token, body: { quantity: 8 } })));
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  const winner = a.status === 201 ? n1 : n2;
  assert.equal((await call(`/listings/${l.data.id}/request`, { token: winner.token, body: { quantity: 1 } })).status, 409); // duplicate claim
  assert.equal((await call(`/listings/${l.data.id}/cancel`, { token: donor.token, body: {} })).status, 409); // active request blocks cancel
  const r = (await call('/requests', { token: donor.token })).data[0];
  assert.equal(r.pickup_address, null); // private until accepted
  assert.equal((await call(`/requests/${r.id}/decision`, { token: donor.token, body: { accept: true } })).status, 200);
  assert.equal((await call('/requests', { token: winner.token })).data[0].reference_code, null); // code is donor-only
  assert.equal((await call(`/requests/${r.id}/schedule`, { token: winner.token, body: { pickupAt: soon(1), volunteerId: vol.user.id } })).status, 200);
  assert.equal((await call(`/requests/${r.id}/advance`, { token: vol.token, body: { code: 'WRONG' } })).status, 400);
  assert.equal((await call(`/requests/${r.id}/advance`, { token: vol.token, body: { code: r.reference_code } })).status, 200);
  assert.equal((await call(`/requests/${r.id}/advance`, { token: vol.token, body: {} })).status, 200);
  const hist = (await call(`/requests/${r.id}/history`, { token: donor.token })).data.map((h) => h.status);
  assert.deepEqual(hist, ['requested', 'accepted', 'scheduled', 'picked_up', 'delivered']);
  const loser = winner === n1 ? n2 : n1;
  assert.equal((await call(`/requests/${r.id}/history`, { token: loser.token })).status, 404); // the other NGO can't see it
  const s = (await call('/stats')).data; assert.equal(s.completed - s0.completed, 1); assert.equal(s.kg - s0.kg, 8); assert.equal(s.meals - s0.meals, 20); assert.equal(s.demo, true);
  const csv = await call('/admin/report.csv', { token: admin.token }); assert.match(csv.data, /\[DEMO\] Test rice/);
  // reject returns quantity
  const l2 = await call('/listings', { token: donor.token, body: { title: '[DEMO] Soup', quantity: 5, unit: 'portions', pickupAddress: '2 Test Rd', safeUntil: soon(3) } });
  await call(`/listings/${l2.data.id}/request`, { token: n1.token, body: { quantity: 5 } });
  assert.equal((await call('/listings?q=Soup', { token: n2.token })).data.length, 0); // fully claimed, hidden
  const r2 = (await call('/requests', { token: donor.token })).data[0];
  await call(`/requests/${r2.id}/decision`, { token: donor.token, body: { accept: false } });
  assert.equal((await call('/listings?q=Soup', { token: n2.token })).data[0].quantity_available, 5);
});

test('new NGOs must be verified before requesting', async () => {
  const donor = await login('donor@demo.foodloop.test'), admin = await login('admin@demo.foodloop.test');
  assert.equal((await call('/auth/register', { body: { name: 'New NGO', email: 'new@ngo.test', password: 'longenough1', role: 'ngo', orgName: 'New Trust' } })).status, 201);
  const n = (await call('/auth/login', { body: { email: 'new@ngo.test', password: 'longenough1' } })).data;
  const l = await call('/listings', { token: donor.token, body: { title: '[DEMO] Bread', quantity: 3, unit: 'kg', pickupAddress: 'x', safeUntil: soon(2) } });
  assert.equal((await call(`/listings/${l.data.id}/request`, { token: n.token, body: { quantity: 1 } })).status, 403);
  const org = (await call('/admin/orgs', { token: admin.token })).data.find((o) => o.email === 'new@ngo.test');
  assert.equal((await call(`/admin/orgs/${org.id}/verify`, { token: admin.token, body: { status: 'verified' } })).status, 200);
  assert.equal((await call(`/listings/${l.data.id}/request`, { token: n.token, body: { quantity: 1 } })).status, 201);
});

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
test('edit, photo validation, cancel, privacy, notifications', async () => {
  const [donor, n1, n2, admin, vol] = await Promise.all(['donor', 'ngo1', 'ngo2', 'admin', 'volunteer'].map((n) => login(`${n}@demo.foodloop.test`)));
  const base = { title: '[DEMO] Dal', quantity: 10, unit: 'kg', pickupAddress: 'a', safeUntil: soon(4) };
  assert.equal((await call('/listings', { token: donor.token, body: { ...base, photo: 'data:image/png;base64,AAAA' } })).status, 400); // not a real PNG
  assert.equal((await call('/listings', { token: donor.token, body: { ...base, photo: 'data:text/html;base64,AAAA' } })).status, 400); // wrong type
  const l = await call('/listings', { token: donor.token, body: { ...base, photo: PNG } }); assert.equal(l.status, 201);
  const photo = (await call('/listings/mine', { token: donor.token })).data.find((x) => x.id === l.data.id).photo;
  const img = await fetch(`http://localhost:${PORT}/uploads/${photo}`); assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png');
  const rq = await call(`/listings/${l.data.id}/request`, { token: n1.token, body: { quantity: 6 } });
  assert.equal((await call(`/listings/${l.data.id}`, { token: donor.token, method: 'PUT', body: { ...base, quantity: 4 } })).status, 409); // below claimed
  assert.equal((await call(`/listings/${l.data.id}`, { token: donor.token, method: 'PUT', body: { ...base, quantity: 12 } })).status, 200);
  assert.equal((await call(`/listings/${l.data.id}`, { token: n2.token })).data.quantity_available, 6);
  assert.equal((await call(`/requests/${rq.data.id}`, { token: n2.token })).status, 404); // other NGO cannot open it
  assert.equal((await call(`/requests/${rq.data.id}`, { token: n1.token })).data.pickup_address, null); // hidden until accepted
  assert.equal((await call(`/requests/${rq.data.id}/cancel`, { token: n1.token, body: {} })).status, 200);
  assert.equal((await call(`/listings/${l.data.id}`, { token: n2.token })).data.quantity_available, 12); // quantity returned
  assert.equal((await call(`/requests/${rq.data.id}/cancel`, { token: n1.token, body: {} })).status, 409);
  assert.ok((await call('/notifications/count', { token: donor.token })).data.n > 0);
  await call('/notifications/read', { token: donor.token, body: {} });
  assert.equal((await call('/notifications/count', { token: donor.token })).data.n, 0);
  assert.equal((await call(`/listings/${l.data.id}/report`, { token: vol.token, body: { description: 'Smells off' } })).status, 201);
  const rep = (await call('/admin/reports', { token: admin.token })).data.find((r) => r.description === 'Smells off');
  assert.equal(rep.status, 'open');
  assert.equal((await call(`/admin/reports/${rep.id}`, { token: admin.token, body: { status: 'reviewed' } })).status, 200);
  assert.equal((await call('/admin/reports', { token: donor.token })).status, 403);
});

test('profile, password reset, suspension, contact, analytics', async () => {
  const admin = await login('admin@demo.foodloop.test');
  await call('/auth/register', { body: { name: 'Temp Vol', email: 'tmp@user.test', password: 'firstpass1', role: 'volunteer' } });
  let t = (await call('/auth/login', { body: { email: 'tmp@user.test', password: 'firstpass1' } })).data;
  assert.equal((await call('/me', { token: t.token, method: 'PUT', body: { name: 'Temp Renamed', phone: '123' } })).status, 200);
  assert.equal((await call('/me', { token: t.token })).data.name, 'Temp Renamed');
  assert.equal((await call('/me/password', { token: t.token, body: { current: 'nope', password: 'secondpass1' } })).status, 400);
  const f = await call('/auth/forgot', { body: { email: 'tmp@user.test' } }); assert.match(f.data.demoLink, /^#\/reset\//);
  const tok = f.data.demoLink.split('/')[2];
  assert.equal((await call('/auth/reset', { body: { token: tok, password: 'short' } })).status, 400);
  assert.equal((await call('/auth/reset', { body: { token: tok, password: 'resetpass1' } })).status, 200);
  assert.equal((await call('/auth/reset', { body: { token: tok, password: 'resetpass2' } })).status, 400); // single use
  t = (await call('/auth/login', { body: { email: 'tmp@user.test', password: 'resetpass1' } })).data; assert.ok(t.token);
  const uid = (await call('/admin/users', { token: admin.token })).data.find((u) => u.email === 'tmp@user.test').id;
  assert.equal((await call(`/admin/users/${uid}/status`, { token: admin.token, body: { status: 'suspended' } })).status, 200);
  assert.equal((await call('/notifications', { token: t.token })).status, 401); // existing token stops working
  assert.equal((await call('/auth/login', { body: { email: 'tmp@user.test', password: 'resetpass1' } })).status, 401);
  assert.equal((await call(`/admin/users/${uid}/status`, { token: admin.token, body: { status: 'active' } })).status, 200);
  assert.equal((await call('/auth/login', { body: { email: 'tmp@user.test', password: 'resetpass1' } })).status, 200);
  assert.equal((await call('/contact', { body: { name: 'Visitor', email: 'v@x.test', message: 'Hello' } })).status, 201);
  assert.equal((await call('/contact', { body: { name: '', email: 'bad', message: '' } })).status, 400);
  assert.ok((await call('/admin/messages', { token: admin.token })).data.some((m) => m.message === 'Hello'));
  const a = (await call('/admin/analytics', { token: admin.token })).data;
  assert.equal(a.weekly.kg.length, 8); assert.ok(a.byCategory.length > 0); assert.equal(typeof a.successRate, 'number'); assert.ok(a.topDonors.length > 0);
  assert.equal((await call('/admin/analytics', { token: (await login('donor@demo.foodloop.test')).token })).status, 403);
  assert.equal((await call('/stats/weekly')).data.kg.length, 8);
});

import vm from 'node:vm';
test('Screen rendering against the HTTP server and pickup conflict checks', async()=>{
 const base=B.slice(0,-4);
 for(const file of ['/','/app.js','/theme.css','/biryani.png'])assert.ok((await (await fetch(base+file)).arrayBuffer()).byteLength>1000);
 const source=fs.readFileSync('frontend/app.js','utf8').split("addEventListener('hashchange'")[0];
 const root={querySelector:()=>({}),querySelectorAll:()=>[]};
 const env=vm.createContext({URLSearchParams,fetch:(path,opts)=>fetch(base+path,opts),document:{getElementById:()=>root,addEventListener(){},querySelectorAll:()=>[]},location:{hash:''},localStorage:{getItem:k=>env[k]},MutationObserver:class{observe(){}},setInterval(){},setTimeout(){},clearTimeout(){}});
 vm.runInContext(source,env);
 async function screen(path,match,session){
   env.location.hash='#/'+path;env.session=session?.user;env.fl_token=session?.token;root.innerHTML='';
   await vm.runInContext('user=session;route()',env);
   assert.match(root.innerHTML,match,path+' '+root.innerHTML.slice(-150));
 }
 for(const p of ['','about','how','contact','impact','register','login','forgot','reset/sample'])await screen(p,/class="(hd|hero|auth)"/);
 const donor=await login('donor@demo.foodloop.test'),ngo=await login('ngo1@demo.foodloop.test'),vol=await login('volunteer@demo.foodloop.test'),admin=await login('admin@demo.foodloop.test');
 for(const [s,pages] of [[donor,['app','post','listings','requests','onboarding','settings','notifications']],[ngo,['app','explore']],[admin,['app','users','reports','inbox']],[vol,['app']]])for(const p of pages)await screen(p,/<main[^>]*>[\s\S]*?<h2/,s);
 const post=(p,s,body)=>call(p,{token:s.token,body});
 for(let i=0;i<2;i++){
 const food=(await post('/listings',donor,{title:'Rice',quantity:8,unit:'kg',safeUntil:soon(4),area:'Mumbai',instructions:'Gate 8',pickupAddress:'Kitchen'})).data;
 await screen('food/'+food.id,/Preferred pickup/,ngo);
 const req=(await post('/listings/'+food.id+'/request',ngo,{quantity:4,preferred:soon(1)})).data;
 const url='/requests/'+req.id;
 await screen('request/'+req.id,/Preferred pickup/,donor);
 assert.equal((await post(url+'/decision',donor,{accept:true})).status,200);
 await screen('request/'+req.id,/Schedule pickup/,ngo);
 const schedule=h=>post(url+'/schedule',ngo,{volunteerId:vol.user.id,pickupAt:soon(h)});
 assert.equal((await schedule(5)).status,409);
 assert.equal((await schedule(2)).status,i?409:200);
 if(!i){await screen('track/'+req.id,/Gate 8/,ngo);await screen('request/'+req.id,/Confirm pickup/,vol)}
 }
 assert.equal((await call('/admin/analytics?from=2099-01-01',{token:admin.token})).data.delivered,0);
 assert.equal((await call('/admin/proof/1',{token:donor.token})).status,403);
});

