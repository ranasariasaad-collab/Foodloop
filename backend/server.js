import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const PORT = process.env.PORT || 3000;
const hosted = process.env.RENDER === 'true' || process.env.NODE_ENV === 'production';
if (hosted && (process.argv.includes('--demo') || process.env.DEMO_RESET==='1')) throw Error('Demo access is not available on a public server');
const dataDir=process.env.DATA_DIR;
if(dataDir)fs.mkdirSync(dataDir,{recursive:true});
const SECRET = process.env.SECRET || crypto.randomBytes(32).toString('hex'); // set SECRET to keep logins across restarts
const db = new DatabaseSync(process.env.DB_FILE || path.join(dataDir||'.', process.argv.includes('--demo')?'demo.db':'foodloop.db'));
db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
db.exec(fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
for (const [t, c, d] of [['food_listings','prepared','TEXT'],['food_listings','instructions','TEXT'],['food_listings','area','TEXT'],['donation_requests','preferred','TEXT'],['donation_requests','reason','TEXT'],['organizations','proof','TEXT'],['users','session_version','INTEGER DEFAULT 0'],['users', 'phone', 'TEXT'], ['organizations', 'reg_number', 'TEXT'], ['organizations', 'phone', 'TEXT'], ['organizations', 'description', 'TEXT'], ['food_listings', 'photo', 'TEXT']])
  if (!db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`);
const UP = dataDir ? pathToFileURL(path.resolve(dataDir,'uploads')+path.sep) : new URL('../uploads/', import.meta.url); fs.mkdirSync(UP, { recursive: true });
if(hosted && db.prepare("SELECT id FROM users WHERE email LIKE '%@demo.foodloop.test'").get())throw Error('Refusing to serve demo database');
const DEMO = process.argv.includes('--demo') || process.env.DEMO_RESET === '1'; // demo mode returns password-reset links in the response (no email is sent)

const all = (s, ...p) => db.prepare(s).all(...p), get = (s, ...p) => db.prepare(s).get(...p), run = (s, ...p) => db.prepare(s).run(...p);
const tx = (fn) => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
const now = () => new Date().toISOString();
const fail = (status, message) => Object.assign(new Error(message), { status });
const hash = (pw) => { const s = crypto.randomBytes(16); return s.toString('hex') + ':' + crypto.scryptSync(pw, s, 64).toString('hex'); };
const check = (pw, h) => { const [s, k] = h.split(':'); return crypto.timingSafeEqual(crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64), Buffer.from(k, 'hex')); };
const mac = (b) => crypto.createHmac('sha256', SECRET).update(b).digest('base64url');
const sign = (o) => { const b = Buffer.from(JSON.stringify(o)).toString('base64url'); return `${b}.${mac(b)}`; };
const unsign = (t) => { const [b, s] = (t || '').split('.'); if (!s || s !== mac(b)) return null; const o = JSON.parse(Buffer.from(b, 'base64url')); return o.exp > Date.now() ? o : null; };
const notify = (uid, m) => run('INSERT INTO notifications(user_id,message,created_at) VALUES(?,?,?)', uid, m, now());
const track = (rid, s) => run('INSERT INTO delivery_tracking(request_id,status,created_at) VALUES(?,?,?)', rid, s, now());
const ACTIVE = "('requested','accepted','scheduled','picked_up')";
const audit = (uid, a, e, id) => run('INSERT INTO audit_logs(user_id,action,entity,entity_id,created_at) VALUES(?,?,?,?,?)', uid, a, e, id ?? null, now());
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const EMAIL = /^\S+@\S+\.\S+$/;
function savePhoto(data) {
  if (!data) return null;
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data);
  if (!m) throw fail(400, 'Photo must be a JPG, PNG or WebP image');
  const buf = Buffer.from(m[2], 'base64'), sig = buf.subarray(0, 12).toString('latin1');
  if (buf.length > 1.5e6) throw fail(400, 'Photo must be under 1.5 MB');
  const ok = (m[1] === 'png' && buf[0] === 0x89 && sig.slice(1, 4) === 'PNG') || (m[1] === 'jpeg' && buf[0] === 0xff && buf[1] === 0xd8) || (m[1] === 'webp' && sig.slice(0, 4) === 'RIFF' && sig.slice(8, 12) === 'WEBP');
  if (!ok) throw fail(400, 'That file is not a valid image');
  const name = crypto.randomBytes(8).toString('hex') + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
  fs.writeFileSync(new URL(name, UP), buf);
  return name;
}
function weekly() {
  const kg = Array(8).fill(0);
  for (const r of all('SELECT kg,created_at FROM impact_records WHERE created_at>=?', new Date(Date.now() - 56 * 864e5).toISOString())) { const w = Math.floor((Date.now() - Date.parse(r.created_at)) / (7 * 864e5)); if (w >= 0 && w < 8) kg[7 - w] += r.kg; }
  return { labels: kg.map((_, i) => new Date(Date.now() - (7 - i) * 7 * 864e5).toISOString().slice(5, 10)), kg: kg.map((v) => Math.round(v * 10) / 10) };
}

function extra(b){
 if(b.prepared && !(Date.parse(b.prepared)<=Date.now())) throw fail(400,'Preparation time must be in the past');
 return [b.prepared||null,String(b.instructions||'').slice(0,400),String(b.area||'').trim().slice(0,80)]
}
if(!DEMO && process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD && !get("SELECT id FROM users WHERE role='admin'")){
 if(!EMAIL.test(process.env.ADMIN_EMAIL)||process.env.ADMIN_PASSWORD.length<12)throw Error('Provide an admin email and password of 12+ characters');
 run("INSERT INTO users(name,email,password_hash,role,created_at) VALUES(?,?,?,?,?)",'Administrator',process.env.ADMIN_EMAIL.toLowerCase(),hash(process.env.ADMIN_PASSWORD),'admin',now());
}
db.exec('CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY,request_id INTEGER REFERENCES donation_requests(id),author INTEGER REFERENCES users(id),message TEXT NOT NULL,created_at TEXT NOT NULL)');
const routes = [];
const R = (m, p, roles, fn) => routes.push([m, new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), roles, fn]); // roles: null = public, [] = any signed-in user

R('POST', '/api/auth/register', null, (c) => {
  const b = c.body; c.code = 201;
  const { name, email, password, role, orgName, orgType, address } = b;
  if (!['donor', 'ngo', 'volunteer'].includes(role)) throw fail(400, 'Choose donor, NGO or volunteer');
  if (!name?.trim() || !/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 8) throw fail(400, 'Enter your name, a valid email and a password of at least 8 characters');
  if (role !== 'volunteer' && !orgName?.trim()) throw fail(400, 'Organization name is required');
  try {
    tx(() => {
      const r = run('INSERT INTO users(name,email,password_hash,role,created_at) VALUES(?,?,?,?,?)', name.trim(), email.toLowerCase(), hash(password), role, now());
      if (role !== 'volunteer') run('INSERT INTO organizations(user_id,name,type,address,verification_status,created_at) VALUES(?,?,?,?,?,?)', r.lastInsertRowid, orgName.trim(), orgType || role, address || null, role === 'ngo' ? 'pending' : 'verified', now());
    });
  } catch (e) { throw /UNIQUE/.test(e.message) ? fail(409, 'That email is already registered') : e; }
  return { ok: true };
});

R('POST', '/api/auth/login', null, ({ body: b }) => {
  const u = get('SELECT u.*, o.verification_status vs FROM users u LEFT JOIN organizations o ON o.user_id=u.id WHERE u.email=?', (b.email || '').toLowerCase());
  if (!u || u.status !== 'active' || !check(String(b.password || ''), u.password_hash)) throw fail(401, 'Email or password is incorrect');
  return { token: sign({ id: u.id, version:u.session_version, role: u.role, name: u.name, exp: Date.now() + 8 * 3600e3 }), user: { id: u.id, name: u.name, role: u.role, verified: u.role === 'ngo' ? u.vs === 'verified' : true } };
});

R('POST', '/api/listings', ['donor'], (c) => {
  const b = c.body, qty = Number(b.quantity);
  if (!b.title?.trim() || !(qty > 0) || !['kg', 'portions'].includes(b.unit) || !b.pickupAddress?.trim() || !(Date.parse(b.safeUntil) > Date.now())) throw fail(400, 'Title, quantity, unit, pickup address and a future safe-use time are required');
  c.code = 201;
  return { id: Number(run('INSERT INTO food_listings(donor_id,title,category,quantity_total,quantity_available,unit,safe_until,allergens,storage_notes,pickup_address,created_at,photo,prepared,instructions,area) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', c.user.id, b.title.trim(), b.category || 'Cooked meals', qty, qty, b.unit, new Date(b.safeUntil).toISOString(), b.allergens || null, b.storage || null, b.pickupAddress.trim(), now(), savePhoto(b.photo),...extra(b)).lastInsertRowid) };
});

R('GET', '/api/listings', [], (c) => {
  run("UPDATE food_listings SET status='expired' WHERE status='available' AND safe_until<=?", now());
  const { q = '', category = '', sort = 'soon' } = c.q;
  return all(`SELECT l.id,l.title,l.category,l.quantity_available,l.unit,l.safe_until,l.allergens,l.storage_notes,l.prepared,l.area,l.photo,o.name donor FROM food_listings l JOIN organizations o ON o.user_id=l.donor_id
    WHERE l.status='available' AND l.quantity_available>0 AND l.title LIKE ? AND (?='' OR l.category=?) ORDER BY ${sort === 'qty' ? 'l.quantity_available DESC' : 'l.safe_until ASC'}`, `%${q}%`, category, category);
});
R('GET', '/api/listings/mine', ['donor'], (c) => all('SELECT * FROM food_listings WHERE donor_id=? ORDER BY id DESC', c.user.id));
R('POST', '/api/listings/:id/cancel', ['donor'], (c) => {
  const r = run(`UPDATE food_listings SET status='cancelled' WHERE id=? AND donor_id=? AND status='available' AND NOT EXISTS(SELECT 1 FROM donation_requests d WHERE d.listing_id=food_listings.id AND d.status IN ${ACTIVE})`, c.p.id, c.user.id);
  if (!r.changes) throw fail(409, 'Only listings without active requests can be cancelled');
  return { ok: true };
});

R('POST', '/api/listings/:id/request', ['ngo'], (c) => {
  const qty = Number(c.body.quantity);
  if (!(qty > 0)) throw fail(400, 'Enter the quantity you can collect');
  if (get('SELECT verification_status vs FROM organizations WHERE user_id=?', c.user.id)?.vs !== 'verified') throw fail(403, 'An admin must verify your NGO before you can request food');
  c.code = 201;
  return tx(() => {
    const l = get('SELECT donor_id,title,quantity_available,status,safe_until FROM food_listings WHERE id=?', c.p.id);
    if (!l || l.status !== 'available' || l.safe_until <= now()) throw fail(409, 'This food is no longer available');
    if (qty > l.quantity_available) throw fail(409, `Only ${l.quantity_available} left`);
    if (get(`SELECT id FROM donation_requests WHERE listing_id=? AND ngo_id=? AND status IN ${ACTIVE}`, c.p.id, c.user.id)) throw fail(409, 'You already have an active request for this listing');
    const pref=c.body.preferred;
    if(pref && !(Date.parse(pref)>Date.now() && Date.parse(pref)<Date.parse(l.safe_until))) throw fail(400,'Choose a future time before the food deadline');
    const id = Number(run('INSERT INTO donation_requests(listing_id,ngo_id,quantity,reference_code,created_at,preferred) VALUES(?,?,?,?,?,?)', c.p.id, c.user.id, qty, crypto.randomBytes(4).toString('hex').toUpperCase(), now(),pref||null).lastInsertRowid);
    run('UPDATE food_listings SET quantity_available=quantity_available-? WHERE id=?', qty, c.p.id);
    track(id, 'requested'); notify(l.donor_id, `New request for ${l.title}`);
    return { id };
  });
});

R('GET', '/api/requests', ['donor', 'ngo', 'volunteer'], (c) => {
  const col = { donor: 'l.donor_id', ngo: 'd.ngo_id', volunteer: 'va.volunteer_id' }[c.user.role];
  return all(`SELECT d.id,d.preferred,d.reason,d.quantity,d.status,l.title,l.unit,CASE WHEN ?='donor' THEN d.reference_code END reference_code,
    CASE WHEN d.status IN('accepted','scheduled','picked_up','delivered') THEN l.pickup_address END pickup_address,o.name ngo,p.pickup_at,v.name volunteer
    FROM donation_requests d JOIN food_listings l ON l.id=d.listing_id JOIN organizations o ON o.user_id=d.ngo_id LEFT JOIN pickup_schedules p ON p.request_id=d.id
    LEFT JOIN volunteer_assignments va ON va.request_id=d.id LEFT JOIN users v ON v.id=va.volunteer_id WHERE ${col}=? ORDER BY d.id DESC`, c.user.role, c.user.id);
});
function participants(c){
 const d=get('SELECT d.ngo_id,l.donor_id,v.volunteer_id FROM donation_requests d JOIN food_listings l ON l.id=d.listing_id LEFT JOIN volunteer_assignments v ON v.request_id=d.id WHERE d.id=?',c.p.id);
 if(!d||!Object.values(d).includes(c.user.id))throw fail(404,'Request not found');
 return Object.values(d).filter(id=>id&&id!==c.user.id)
}
R('GET','/api/requests/:id/chat',[],c=>{
 participants(c);
 return all('SELECT u.name,u.role,m.message,m.created_at FROM chat m JOIN users u ON u.id=m.author WHERE m.request_id=? ORDER BY m.id DESC LIMIT 40',c.p.id).reverse()
});
R('POST','/api/requests/:id/chat',[],c=>{
 const others=participants(c),msg=String(c.body.message||'').trim();
 if(!msg||msg.length>500)throw fail(400,'Write a message of 1 to 500 characters');
 run('INSERT INTO chat(request_id,author,message,created_at) VALUES(?,?,?,?)',c.p.id,c.user.id,msg,now());
 others.forEach(id=>notify(id,'New message on request #'+Number(c.p.id)));return {ok:true}
});
R('GET', '/api/requests/:id/history', [], (c) => {
  if (!get(`SELECT d.id FROM donation_requests d JOIN food_listings l ON l.id=d.listing_id LEFT JOIN volunteer_assignments va ON va.request_id=d.id WHERE d.id=? AND (l.donor_id=? OR d.ngo_id=? OR va.volunteer_id=? OR ?='admin')`, c.p.id, c.user.id, c.user.id, c.user.id, c.user.role)) throw fail(404, 'Request not found');
  return all('SELECT status,created_at FROM delivery_tracking WHERE request_id=? ORDER BY id', c.p.id);
});

R('POST', '/api/requests/:id/decision', ['donor'], (c) => {
  const accept = c.body.accept === true;
  tx(() => {
    const d = get(`SELECT d.id,d.quantity,d.ngo_id,d.listing_id,l.safe_until,l.title FROM donation_requests d JOIN food_listings l ON l.id=d.listing_id WHERE d.id=? AND l.donor_id=? AND d.status='requested'`, c.p.id, c.user.id);
    if (!d) throw fail(404, 'Request not found or already decided');
    if(accept && d.safe_until<=now()) throw fail(409,'Food deadline passed');
    run('UPDATE donation_requests SET reason=?,status=? WHERE id=?', accept?null:String(c.body.reason||'').slice(0,250),accept ? 'accepted' : 'rejected', d.id);
    if (!accept) run('UPDATE food_listings SET quantity_available=quantity_available+? WHERE id=?', d.quantity, d.listing_id);
    track(d.id, accept ? 'accepted' : 'rejected'); notify(d.ngo_id, `Your request for ${d.title} was ${accept ? 'accepted' : 'rejected'}`);
  });
  return { ok: true };
});

R('POST', '/api/requests/:id/schedule', ['ngo'], (c) => {
  const { pickupAt, volunteerId } = c.body;
  if (!(Date.parse(pickupAt) > Date.now())) throw fail(400, 'Pick a future pickup time');
  tx(() => {
    const d = get("SELECT id FROM donation_requests WHERE id=? AND ngo_id=? AND status='accepted'", c.p.id, c.user.id);
    if (!d) throw fail(409, 'Only accepted requests can be scheduled');
    const v = get("SELECT id FROM users WHERE id=? AND role='volunteer' AND status='active'", Number(volunteerId));
    if (!v) throw fail(400, 'Choose a volunteer');
    if(Date.parse(pickupAt)>=Date.parse(get('SELECT l.safe_until FROM food_listings l JOIN donation_requests d ON d.listing_id=l.id WHERE d.id=?',d.id).safe_until)) throw fail(409,'Schedule before the food deadline');
    if(get(`SELECT 1 FROM volunteer_assignments a JOIN pickup_schedules p ON p.request_id=a.request_id JOIN donation_requests d ON d.id=a.request_id WHERE a.volunteer_id=? AND d.status IN ('scheduled','picked_up') AND abs(unixepoch(p.pickup_at)-unixepoch(?))<1800`,v.id,new Date(pickupAt).toISOString())) throw fail(409,'Allow at least 30 minutes between volunteer pickups');
    run('INSERT INTO pickup_schedules(request_id,pickup_at) VALUES(?,?)', d.id, new Date(pickupAt).toISOString());
    run('INSERT INTO volunteer_assignments(request_id,volunteer_id) VALUES(?,?)', d.id, v.id);
    run("UPDATE donation_requests SET status='scheduled' WHERE id=?", d.id);
    track(d.id, 'scheduled'); notify(v.id, 'You have a new pickup task');
  });
  return { ok: true };
});

const NEXT = { scheduled: 'picked_up', picked_up: 'delivered' };
R('POST', '/api/requests/:id/advance', ['volunteer'], (c) => {
  tx(() => {
    const d = get(`SELECT d.id,d.status,d.quantity,d.reference_code,d.ngo_id,l.donor_id,l.safe_until,l.unit FROM donation_requests d JOIN volunteer_assignments va ON va.request_id=d.id JOIN food_listings l ON l.id=d.listing_id WHERE d.id=? AND va.volunteer_id=?`, c.p.id, c.user.id);
    const next = d && NEXT[d.status];
    if(next==='picked_up' && d.safe_until<=now()) throw fail(409,'Food deadline passed');
    if (!next) throw fail(409, 'Nothing to update on this task');
    if (next === 'picked_up' && String(c.body.code || '').toUpperCase() !== d.reference_code) throw fail(400, "Reference code doesn't match. Ask the donor for the code");
    run('UPDATE donation_requests SET status=? WHERE id=?', next, d.id); track(d.id, next);
    if (next === 'delivered') { const kg = d.unit === 'kg' ? d.quantity : d.quantity * 0.4; run('INSERT INTO impact_records(request_id,kg,meals,created_at) VALUES(?,?,?,?)', d.id, kg, Math.round(kg / 0.4), now()); } // estimate: 400 g per meal
    notify(d.ngo_id, `Pickup status: ${next.replace('_', ' ')}`); notify(d.donor_id, `Pickup status: ${next.replace('_', ' ')}`);
  });
  return { ok: true };
});

R('GET', '/api/notifications', [], (c) => all('SELECT id,message,is_read,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50', c.user.id));
R('GET', '/api/volunteers', ['ngo'], () => all("SELECT id,name FROM users WHERE role='volunteer' AND status='active' ORDER BY name"));
R('GET', '/api/stats', null, () => { const s = get('SELECT COUNT(*) completed,COALESCE(SUM(kg),0) kg,COALESCE(SUM(meals),0) meals FROM impact_records'); return { completed: s.completed, kg: s.kg, meals: s.meals, demo: !!get("SELECT 1 x FROM users WHERE email='donor@demo.foodloop.test'") }; });
R('GET', '/api/admin/orgs', ['admin'], () => all('SELECT o.id,o.name,o.type,o.verification_status,u.email FROM organizations o JOIN users u ON u.id=o.user_id ORDER BY o.verification_status,o.id DESC'));
R('POST', '/api/admin/orgs/:id/verify', ['admin'], (c) => {
  if (!['verified', 'rejected'].includes(c.body.status)) throw fail(400, 'Status must be verified or rejected');
  if (!run('UPDATE organizations SET verification_status=? WHERE id=?', c.body.status, c.p.id).changes) throw fail(404, 'Organization not found');
  run('INSERT INTO audit_logs(user_id,action,entity,entity_id,created_at) VALUES(?,?,?,?,?)', c.user.id, `org_${c.body.status}`, 'organization', Number(c.p.id), now());
  return { ok: true };
});
function range(q){
 const start=q.from||'0001-01-01',end=q.to||'9999-12-31';
 if(![start,end].every(d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d)))||start>end)throw fail(400,'Invalid date range');
 return [start,end]
}
R('GET', '/api/admin/report.csv', ['admin'], ({q}) => {
  const esc = v => '"' + String(v ?? '').replace(/^[=+@-]/, x => "'" + x).replaceAll('"','""') + '"';
  const rows = all("SELECT i.request_id,l.title,o.name ngo,i.kg,i.meals,i.created_at FROM impact_records i JOIN donation_requests d ON d.id=i.request_id JOIN food_listings l ON l.id=d.listing_id JOIN organizations o ON o.user_id=d.ngo_id WHERE date(d.created_at,'localtime') BETWEEN ? AND ? ORDER BY i.id DESC",...range(q));
  return { csv: ['request_id,food,ngo,kg,estimated_meals,delivered_at', ...rows.map((r) => Object.values(r).map(esc).join(','))].join('\n') };
});


// ---------- Prototype additions ----------
R('GET', '/api/listings/:id', [], (c) => {
  const l = get(`SELECT l.id,l.title,l.category,l.quantity_available,l.quantity_total,l.unit,l.safe_until,l.allergens,l.storage_notes,l.prepared,l.area,l.photo,l.status,o.name donor FROM food_listings l JOIN organizations o ON o.user_id=l.donor_id WHERE l.id=?`, c.p.id);
  if (!l) throw fail(404, 'Listing not found');
  return l;
});
R('PUT', '/api/listings/:id', ['donor'], (c) => {
  const b = c.body, qty = Number(b.quantity);
  const l = get("SELECT * FROM food_listings WHERE id=? AND donor_id=? AND status='available'", c.p.id, c.user.id);
  if (!l) throw fail(404, 'Listing not found or no longer editable');
  if (!b.title?.trim() || !(qty > 0) || !['kg', 'portions'].includes(b.unit) || !b.pickupAddress?.trim() || !(Date.parse(b.safeUntil) > Date.now())) throw fail(400, 'Title, quantity, unit, pickup address and a future safe-use time are required');
  const used = get(`SELECT COALESCE(SUM(quantity),0) u FROM donation_requests WHERE listing_id=? AND status IN ('requested','accepted','scheduled','picked_up','delivered')`, l.id).u;
  if (qty < used) throw fail(409, `${used} ${l.unit} is already claimed, so the quantity can't go lower`);
  if (b.unit !== l.unit && used > 0) throw fail(409, "The unit can't change once food has been claimed");
  run('UPDATE food_listings SET title=?,category=?,quantity_total=?,quantity_available=?,unit=?,safe_until=?,allergens=?,storage_notes=?,pickup_address=?,photo=COALESCE(?,photo),prepared=?,instructions=?,area=? WHERE id=?',
    b.title.trim(), b.category || l.category, qty, qty - used, b.unit, new Date(b.safeUntil).toISOString(), b.allergens || null, b.storage || null, b.pickupAddress.trim(), savePhoto(b.photo),...extra(b), l.id);
  audit(c.user.id, 'listing_edited', 'listing', l.id);
  return { ok: true };
});
R('GET', '/api/requests/:id', [], (c) => {
  const d = get(`SELECT d.*,l.instructions,l.safe_until,l.title,l.unit,l.photo,l.pickup_address,l.donor_id,o.name ngo,dn.name donor,p.pickup_at,v.name volunteer,va.volunteer_id FROM donation_requests d
    JOIN food_listings l ON l.id=d.listing_id JOIN organizations o ON o.user_id=d.ngo_id JOIN organizations dn ON dn.user_id=l.donor_id
    LEFT JOIN pickup_schedules p ON p.request_id=d.id LEFT JOIN volunteer_assignments va ON va.request_id=d.id LEFT JOIN users v ON v.id=va.volunteer_id WHERE d.id=?`, c.p.id);
  const u = c.user;
  if (!d || !(u.role === 'admin' || d.donor_id === u.id || d.ngo_id === u.id || d.volunteer_id === u.id)) throw fail(404, 'Request not found');
  const open = u.role === 'donor' || u.role === 'admin' || ['accepted', 'scheduled', 'picked_up', 'delivered'].includes(d.status);
  return { instructions:open?d.instructions:null, preferred:d.preferred,reason:d.reason,safe_until:d.safe_until,id: d.id, quantity: d.quantity, unit: d.unit, status: d.status, title: d.title, photo: d.photo, ngo: d.ngo, donor: d.donor, volunteer: d.volunteer, pickup_at: d.pickup_at,
    pickup_address: open ? d.pickup_address : null, reference_code: u.role === 'donor' ? d.reference_code : null,
    history: all('SELECT status,created_at FROM delivery_tracking WHERE request_id=? ORDER BY id', d.id) };
});
R('POST', '/api/requests/:id/cancel', ['ngo'], (c) => {
  tx(() => {
    const d = get(`SELECT d.id,d.quantity,d.listing_id,l.donor_id,l.title FROM donation_requests d JOIN food_listings l ON l.id=d.listing_id WHERE d.id=? AND d.ngo_id=? AND d.status IN('requested','accepted')`, c.p.id, c.user.id);
    if (!d) throw fail(409, "Only requests that haven't been scheduled can be cancelled");
    run("UPDATE donation_requests SET status='cancelled' WHERE id=?", d.id);
    run('UPDATE food_listings SET quantity_available=quantity_available+? WHERE id=?', d.quantity, d.listing_id);
    track(d.id, 'cancelled'); notify(d.donor_id, `The NGO cancelled its request for ${d.title}`);
  });
  return { ok: true };
});
R('GET', '/api/me', [], (c) => ({ ...get('SELECT id,name,email,role,phone FROM users WHERE id=?', c.user.id), org: get('SELECT name,type,address,reg_number,phone,description,verification_status FROM organizations WHERE user_id=?', c.user.id) || null }));
R('PUT', '/api/me', [], (c) => {
  if (!c.body.name?.trim()) throw fail(400, 'Name is required');
  run('UPDATE users SET name=?,phone=? WHERE id=?', c.body.name.trim().slice(0, 120), String(c.body.phone || '').slice(0, 30) || null, c.user.id);
  return { ok: true };
});
R('POST', '/api/me/password', [], (c) => {
  if (!check(String(c.body.current || ''), get('SELECT password_hash FROM users WHERE id=?', c.user.id).password_hash)) throw fail(400, 'Current password is incorrect');
  if (String(c.body.password || '').length < 8) throw fail(400, 'New password must be at least 8 characters');
  run('UPDATE users SET password_hash=?,session_version=session_version+1 WHERE id=?', hash(c.body.password), c.user.id);
  return { ok: true };
});
R('PUT', '/api/org', ['donor', 'ngo'], (c) => {
  const b = c.body;
  if (!b.name?.trim()) throw fail(400, 'Organization name is required');
  if (c.user.role === 'ngo' && !b.regNumber?.trim()) throw fail(400, 'NGOs need a registration number to be verified');
  if(b.proof && !/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]{8,1650000}$/.test(b.proof)) throw fail(400,'Upload a smaller verification image');
  run(`UPDATE organizations SET proof=COALESCE(?,proof),name=?,type=?,address=?,reg_number=?,phone=?,description=?,verification_status=CASE WHEN ?='ngo' THEN 'pending' ELSE verification_status END WHERE user_id=?`,
    b.proof||null,b.name.trim().slice(0, 160), String(b.type || c.user.role).slice(0, 40), b.address || null, b.regNumber || null, b.phone || null, String(b.description || '').slice(0, 500) || null, c.user.role, c.user.id);
  return { ok: true };
});
R('POST', '/api/auth/forgot', null, (c) => {
  if(hosted)throw fail(503,'Email recovery is not configured. Contact the site administrator.');
  const u = get("SELECT id FROM users WHERE email=? AND status='active'", String(c.body.email || '').toLowerCase());
  const out = { ok: true };
  if (u) { const t = crypto.randomBytes(24).toString('hex'); run('INSERT INTO password_resets(user_id,token_hash,expires_at) VALUES(?,?,?)', u.id, sha(t), new Date(Date.now() + 36e5).toISOString()); if (DEMO) out.demoLink = `#/reset/${t}`; else console.log('Local recovery for user '+u.id+' http://127.0.0.1:'+PORT+'/#/reset/'+t); }
  return out;
});
R('POST', '/api/auth/reset', null, (c) => {
  if (String(c.body.password || '').length < 8) throw fail(400, 'Password must be at least 8 characters');
  const r = get('SELECT id,user_id FROM password_resets WHERE token_hash=? AND used=0 AND expires_at>?', sha(c.body.token), now());
  if (!r) throw fail(400, 'This reset link is invalid or has expired');
  tx(() => { run('UPDATE users SET password_hash=?,session_version=session_version+1 WHERE id=?', hash(c.body.password), r.user_id); run('UPDATE password_resets SET used=1 WHERE id=?', r.id); });
  return { ok: true };
});
R('POST', '/api/contact', null, (c) => {
  const { name, email, message } = c.body;
  if (!name?.trim() || !EMAIL.test(email || '') || !message?.trim()) throw fail(400, 'Enter your name, a valid email and a message');
  run('INSERT INTO contact_messages(name,email,message,created_at) VALUES(?,?,?,?)', name.trim().slice(0, 120), email, message.trim().slice(0, 2000), now());
  c.code = 201; return { ok: true };
});
R('POST', '/api/listings/:id/report', ['donor', 'ngo', 'volunteer'], (c) => {
  const text = String(c.body.description || '').trim();
  if (!text) throw fail(400, 'Describe the problem');
  const l = get('SELECT id,title FROM food_listings WHERE id=?', c.p.id);
  if (!l) throw fail(404, 'Listing not found');
  run('INSERT INTO safety_reports(listing_id,reporter_id,description,created_at) VALUES(?,?,?,?)', l.id, c.user.id, text.slice(0, 1000), now());
  for (const a of all("SELECT id FROM users WHERE role='admin'")) notify(a.id, `Safety report on ${l.title}`);
  c.code = 201; return { ok: true };
});
R('GET', '/api/notifications/count', [], (c) => ({ n: get('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND is_read=0', c.user.id).n }));
R('POST', '/api/notifications/read', [], (c) => { run('UPDATE notifications SET is_read=1 WHERE user_id=?', c.user.id); return { ok: true }; });
R('GET', '/api/stats/weekly', null, () => weekly());
R('GET','/api/admin/proof/:id',['admin'],c=>get('SELECT proof FROM organizations WHERE id=?',c.p.id)||{});
R('GET','/api/featured',null,()=>all("SELECT id,title,category,area,quantity_available,unit,safe_until,photo FROM food_listings WHERE status='available' AND quantity_available>0 AND safe_until>? ORDER BY safe_until LIMIT 3",now()));
R('GET', '/api/admin/users', ['admin'], () => all('SELECT u.id,u.name,u.email,u.role,u.status,o.id org_id,o.reg_number,o.proof IS NOT NULL has_proof,o.name org,o.verification_status vs FROM users u LEFT JOIN organizations o ON o.user_id=u.id ORDER BY u.id'));
R('POST', '/api/admin/users/:id/status', ['admin'], (c) => {
  if (!['active', 'suspended'].includes(c.body.status)) throw fail(400, 'Status must be active or suspended');
  const u = get('SELECT id,role FROM users WHERE id=?', c.p.id);
  if (!u) throw fail(404, 'User not found');
  if (u.role === 'admin') throw fail(403, 'Admin accounts cannot be suspended here');
  run('UPDATE users SET status=? WHERE id=?', c.body.status, u.id); audit(c.user.id, `user_${c.body.status}`, 'user', u.id);
  return { ok: true };
});
R('GET', '/api/admin/reports', ['admin'], () => all("SELECT s.id,s.description,s.status,s.created_at,l.title,u.name reporter FROM safety_reports s JOIN food_listings l ON l.id=s.listing_id JOIN users u ON u.id=s.reporter_id ORDER BY (s.status='open') DESC,s.id DESC"));
R('POST', '/api/admin/reports/:id', ['admin'], (c) => {
  if (!['reviewed', 'closed'].includes(c.body.status)) throw fail(400, 'Status must be reviewed or closed');
  if (!run('UPDATE safety_reports SET status=? WHERE id=?', c.body.status, c.p.id).changes) throw fail(404, 'Report not found');
  audit(c.user.id, `report_${c.body.status}`, 'safety_report', Number(c.p.id));
  return { ok: true };
});
R('GET', '/api/admin/messages', ['admin'], () => all('SELECT id,name,email,message,created_at FROM contact_messages ORDER BY id DESC LIMIT 50'));
R('GET', '/api/admin/audit', ['admin'], () => all('SELECT a.action,a.entity,a.entity_id,a.created_at,u.name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 12'));
R('GET', '/api/admin/analytics', ['admin'], ({q}) => {
 const span=range(q);
 const where=" WHERE date(d.created_at,'localtime') BETWEEN ? AND ? ";
 const joins=' FROM impact_records i JOIN donation_requests d ON d.id=i.request_id JOIN food_listings l ON l.id=d.listing_id ';
 const t=get('SELECT COUNT(*) delivered,COALESCE(SUM(i.kg),0) kg,COALESCE(SUM(i.meals),0) meals'+joins+where,...span);
 const accepted=get("SELECT COUNT(DISTINCT d.id) n FROM donation_requests d JOIN delivery_tracking h ON h.request_id=d.id"+where+"AND h.status='accepted'",...span).n;
 const cancelled=get("SELECT COUNT(*) n FROM donation_requests d"+where+"AND d.status='cancelled'",...span).n;
 return {...t,accepted,cancelled,successRate:accepted?Math.round(t.delivered/accepted*100):null,weekly:weekly(),
 byCategory:all('SELECT l.category,ROUND(SUM(i.kg),1) kg'+joins+where+'GROUP BY l.category ORDER BY kg DESC',...span),
 topDonors:all('SELECT o.name,ROUND(SUM(i.kg),1) kg'+joins+'JOIN organizations o ON o.user_id=l.donor_id'+where+'GROUP BY o.name ORDER BY kg DESC LIMIT 5',...span)};
});

if (process.argv.includes('--demo') && !get("SELECT id FROM users WHERE email='donor@demo.foodloop.test'")) { // DEMO DATA ONLY
  const pw = process.env.SEED_PASSWORD || 'Demo@12345';
  for (const [name, role, org, email] of [['Demo Admin', 'admin', null, 'admin@demo.foodloop.test'], ['Demo Donor', 'donor', 'Demo Canteen', 'donor@demo.foodloop.test'], ['Demo NGO One', 'ngo', 'Demo Meals Trust', 'ngo1@demo.foodloop.test'], ['Demo NGO Two', 'ngo', 'Demo Care Society', 'ngo2@demo.foodloop.test'], ['Demo Volunteer', 'volunteer', null, 'volunteer@demo.foodloop.test']]) {
    const r = run('INSERT INTO users(name,email,password_hash,role,created_at) VALUES(?,?,?,?,?)', name, email, hash(pw), role, now());
    if (org) run('INSERT INTO organizations(user_id,name,type,address,verification_status,created_at) VALUES(?,?,?,?,?,?)', r.lastInsertRowid, org, role === 'ngo' ? 'ngo' : 'canteen', 'Demo address', 'verified', now());
  }
  run('INSERT INTO food_listings(donor_id,title,category,quantity_total,quantity_available,unit,safe_until,allergens,pickup_address,created_at) VALUES((SELECT id FROM users WHERE email=?),?,?,?,?,?,?,?,?,?)', 'donor@demo.foodloop.test', '[DEMO] Vegetable biryani', 'Cooked meals', 20, 20, 'kg', new Date(Date.now() + 864e5).toISOString(), 'None known', 'Demo Canteen, Gate 2', now());
  const donorId = get("SELECT id FROM users WHERE email='donor@demo.foodloop.test'").id, ngoId = get("SELECT id FROM users WHERE email='ngo1@demo.foodloop.test'").id;
  [[7, 'Cooked meals', 12], [6, 'Bakery', 18], [5, 'Cooked meals', 15], [4, 'Fruit & vegetables', 25], [2, 'Packaged food', 20], [1, 'Cooked meals', 30]].forEach(([w, cat, kg], i) => {
    const at = new Date(Date.now() - w * 7 * 864e5 - 36e5).toISOString();
    const l = run('INSERT INTO food_listings(donor_id,title,category,quantity_total,quantity_available,unit,safe_until,pickup_address,created_at,status) VALUES(?,?,?,?,?,?,?,?,?,?)', donorId, `[DEMO] Past donation ${i + 1}`, cat, kg, 0, 'kg', at, 'Demo Canteen, Gate 2', at, 'expired').lastInsertRowid;
    const r = run('INSERT INTO donation_requests(listing_id,ngo_id,quantity,status,reference_code,created_at) VALUES(?,?,?,?,?,?)', l, ngoId, kg, 'delivered', crypto.randomBytes(4).toString('hex').toUpperCase(), at).lastInsertRowid;
    for (const st of ['requested', 'accepted', 'scheduled', 'picked_up', 'delivered']) run('INSERT INTO delivery_tracking(request_id,status,created_at) VALUES(?,?,?)', r, st, at);
    run('INSERT INTO impact_records(request_id,kg,meals,created_at) VALUES(?,?,?,?)', r, kg, Math.round(kg / 0.4), at);
  });
  console.log('Demo data loaded');
}

const hits = new Map();
const limited = (ip) => { const h = hits.get(ip) || { n: 0, t: Date.now() + 9e5 }; if (Date.now() > h.t) { h.n = 0; h.t = Date.now() + 9e5; } h.n++; hits.set(ip, h); return h.n > 60; };
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
const STATIC = { '/theme.css':['theme.css','text/css'], '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'] };

http.createServer((req, res) => {
  let u;
  try{u=new URL(req.url,'http://x')}catch{return send(res,400,{error:'Invalid URL'})}
  if(hosted && u.pathname==='/' )return send(res,200,fs.readFileSync(new URL('../frontend/index.html',import.meta.url),'utf8').replace('<body>','<body><div style="padding:8px;text-align:center;background:#fff3d6;color:#613500;font-size:14px">Public preview · Temporary data · Use fictional details and sample photos only.</div>'),'text/html; charset=utf-8');
  if(u.pathname==='/healthz')return send(res,200,{ok:get('SELECT 1 AS ok').ok===1});
  if(u.pathname.startsWith('/api/'))res.setHeader('Cache-Control','no-store');
  if (!u.pathname.startsWith('/api/')) {
    const um = /^\/uploads\/([a-f0-9]{16}\.(jpg|png|webp))$/.exec(u.pathname);
    if (um) {
      if (!fs.existsSync(new URL(um[1], UP))) return send(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[um[2]], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=86400' });
      return res.end(fs.readFileSync(new URL(um[1], UP)));
    }
    if(u.pathname==='/biryani.png'){res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'public,max-age=86400'});return fs.createReadStream(new URL('../frontend/biryani.png',import.meta.url)).pipe(res)}
    const f = STATIC[u.pathname];
    return f ? send(res, 200, fs.readFileSync(new URL('../frontend/' + f[0], import.meta.url), 'utf8'), f[1] + '; charset=utf-8') : send(res, 404, { error: 'Not found' });
  }
  let raw = '';
  req.on('data', (d) => { raw += d; if (raw.length > ((u.pathname.startsWith('/api/listings') || u.pathname==='/api/org') ? 2.5e6 : 1e5)) req.destroy(); });
  req.on('end', () => {
    try {
      if ((u.pathname.startsWith('/api/auth/') || u.pathname === '/api/contact') && limited(req.socket.remoteAddress)) throw fail(429, 'Too many attempts. Try again in a few minutes');
      for (const [m, re, roles, fn] of routes) {
        const mt = m === req.method && re.exec(u.pathname);
        if (!mt) continue;
        const user = roles ? unsign((req.headers.authorization || '').replace('Bearer ', '')) : null;
        if (roles && !user) throw fail(401, 'Sign in to continue');
        if (user && get('SELECT status FROM users WHERE id=? AND session_version=?', user.id,user.version??0)?.status !== 'active') throw fail(401, 'This account is not active');
        if (roles?.length && !roles.includes(user.role)) throw fail(403, 'Your role cannot do this');
        if(req.method==='GET' && u.pathname.startsWith('/api/listings')) run("UPDATE food_listings SET status='expired' WHERE status='available' AND safe_until<=?",now());
        const c = { user, body: raw ? JSON.parse(raw) : {}, p: mt.groups || {}, q: Object.fromEntries(u.searchParams), code: 200 };
        const out = fn(c);
        if (out?.csv !== undefined) { res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="foodloop-report.csv"' }); return res.end(out.csv); }
        return send(res, c.code, out);
      }
      throw fail(404, 'Not found');
    } catch (e) {
      if (e instanceof SyntaxError) e = fail(400, 'Invalid JSON');
      if (!e.status) console.error(e);
      send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong. Try again.' });
    }
  });
}).listen(Number(PORT),hosted?'0.0.0.0':'127.0.0.1', async () => {
  const url='http://127.0.0.1:'+PORT;
  console.log('FoodLoop running at '+url);
  if(process.platform==='win32' && process.argv.includes('--open')){
    const {execFile}=await import('node:child_process');
    execFile('explorer.exe',[url],{windowsHide:true},()=>{});
  }
});
