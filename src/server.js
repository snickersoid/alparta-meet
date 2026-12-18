'use strict';
const fs = require('fs');
const path = require('path');
// .env (simple parser, no dependencies)
try {
  for (const line of fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* no .env */ }

const Fastify = require('fastify');
const core = require('./core');
const L = require('./lib');
const notify = require('./notify');
const { db, ApiError } = core;

const PORT = +(process.env.PORT || 3471);
const HOST = process.env.HOST || '127.0.0.1';
const ADMIN_FILE = process.env.ADMIN_FILE || path.join(__dirname, '..', 'data', 'admin-credentials.txt');

const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 100 * 1024 });

// --- CORS (nginx serves CORS by default; enable in the app with APP_CORS=1) ---
if (process.env.APP_CORS === '1') {
  const allowed = new Set(['https://alparta.ru', 'https://www.alparta.ru', ...(process.env.PUBLIC_ORIGIN ? [process.env.PUBLIC_ORIGIN.replace(/\/$/, '')] : []),
    ...(process.env.CORS_ORIGINS || '').split(',').map((x) => x.trim()).filter(Boolean)]);
  app.register(require('@fastify/cors'), { origin: (o, cb) => cb(null, !o || allowed.has(o)), methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'], allowedHeaders: ['Authorization', 'Content-Type'] });
}
app.register(require('@fastify/rate-limit'), { global: false });

app.setErrorHandler((err, req, reply) => {
  if (err instanceof ApiError) return reply.code(err.status).send({ error: err.code, message: err.message });
  if (err.statusCode === 429) return reply.code(429).send({ error: 'rate_limited', message: 'Слишком много запросов, попробуйте позже' });
  if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: 'bad_request', message: 'Неверный запрос' });
  console.error(new Date().toISOString(), 'ERR', req.method, req.url, err.message);
  return reply.code(500).send({ error: 'internal', message: 'Внутренняя ошибка' });
});
app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: 'not_found', message: 'Не найдено' }));

// SMOKE_KEY (from .env): tests sending the x-smoke-key header bypass the rate limit
const smokeAllow = (req) => !!process.env.SMOKE_KEY && req.headers['x-smoke-key'] === process.env.SMOKE_KEY;
const rl = (max, win = '10 minutes') => ({ config: { rateLimit: { max, timeWindow: win, allowList: smokeAllow } } });
const bad = (m) => new ApiError(400, 'bad_request', m);

// --- auth ---
function authUser(req) {
  const h = req.headers.authorization || '';
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) return null;
  const r = db.prepare('SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?').get(L.sha(m[1]));
  if (!r || r.expires_at < Date.now()) return null;
  return r;
}
function requireUser(req) { const u = authUser(req); if (!u) throw new ApiError(401, 'unauthorized', 'Требуется вход'); return u; }
function requireAdmin(req) { const u = requireUser(req); if (u.role !== 'admin') throw new ApiError(403, 'forbidden', 'Только для администратора'); return u; }
// staff member from :id ('me' | number) with permission check
function resolveStaff(req, idParam) {
  const u = requireUser(req);
  let id;
  if (idParam === 'me') { id = u.staff_id; if (!id) throw new ApiError(400, 'bad_request', 'У пользователя нет привязанного сотрудника'); }
  else { id = +idParam; if (u.role !== 'admin' && id !== u.staff_id) throw new ApiError(403, 'forbidden', 'Нет доступа'); }
  const s = core.getStaff(id);
  if (!s) throw new ApiError(404, 'not_found', 'Сотрудник не найден');
  return { u, s };
}
const userOut = (u) => ({ id: u.id, login: u.login, name: u.name, role: u.role, staff_id: u.staff_id });
function staffAdminOut(s) {
  const u = db.prepare('SELECT login FROM users WHERE staff_id=?').get(s.id);
  return { id: s.id, name: s.name, position: s.position, photo_url: s.photo_url, telegram_chat_id: s.telegram_chat_id, email: s.email,
    meeting_url: s.meeting_url, active: !!s.active, tz: s.tz, buffer_min: s.buffer_min, login: u ? u.login : null };
}

// --- public ---
app.get('/api/health', async () => ({ ok: true, time: new Date().toISOString() }));
app.get('/api/config', async () => {
  const st = core.getSettings();
  return { brand: 'ALPARTA', title: 'Запись на звонок', default_tz: st.default_tz, horizon_days: st.horizon_days, min_notice_hours: st.min_notice_hours,
    public_origin: process.env.PUBLIC_ORIGIN || '', contacts: core.contacts(null) };
});
app.get('/api/event-types', async () => db.prepare('SELECT * FROM event_types WHERE active=1 ORDER BY sort, id').all().map((t) => core.typeOut(t)));

app.get('/api/slots', rl(120, '1 minute'), async (req) => {
  const q = req.query;
  const type = core.typeRow(q.type);
  if (!type || !type.active) throw bad('Тип встречи не найден');
  const st = core.getSettings();
  const tz = q.tz && L.validTz(q.tz) ? q.tz : st.default_tz;
  const today = L.utcToLocal(Date.now(), tz).date;
  const from = q.from && L.isDate(q.from) ? q.from : today;
  const to = q.to && L.isDate(q.to) ? q.to : L.addDays(from, st.horizon_days);
  if (to < from) throw bad('Неверный диапазон дат');
  if (L.addDays(from, 62) < to) throw bad('Слишком большой диапазон');
  const r = core.listSlots(type, from, to, tz, q.staff);
  delete r._horizon; delete r._now;
  return r;
});

function honey(body) { if (body && body.hp) throw new ApiError(400, 'spam', 'Запрос отклонён'); }

app.post('/api/bookings', rl(5), async (req, reply) => {
  const body = req.body || {};
  honey(body);
  const row = core.createBooking(body, { source: 'site' });
  const b = core.withUrls(core.bookingFull(row), row);
  notify.notifyBooking('new', row);
  return reply.code(201).send({ booking: b });
});

function byToken(token) {
  const row = db.prepare('SELECT * FROM bookings WHERE token=?').get(String(token));
  if (!row) throw new ApiError(404, 'not_found', 'Встреча не найдена');
  return row;
}
function manageOut(row) {
  const b = core.withUrls(core.bookingFull(row), row);
  const fut = row.status === 'confirmed' && row.start_ts > Date.now();
  return { booking: b, can_cancel: fut, can_reschedule: fut };
}
app.get('/api/bookings/:token', rl(60, '1 minute'), async (req) => manageOut(byToken(req.params.token)));
app.post('/api/bookings/:token/cancel', rl(20), async (req) => {
  const row = byToken(req.params.token);
  const up = core.cancelBooking(row, (req.body || {}).reason);
  notify.notifyBooking('cancelled', up);
  return { booking: core.withUrls(core.bookingFull(up), up) };
});
app.post('/api/bookings/:token/reschedule', rl(20), async (req) => {
  const row = byToken(req.params.token);
  const body = req.body || {};
  const { old, row: up } = core.rescheduleBooking(row, body.start, body.tz);
  notify.notifyBooking('rescheduled', up, { oldStart: new Date(old.start_ts).toISOString(), oldStaffId: old.staff_id, oldStaffIds: old.oldParticipantIds });
  return { booking: core.withUrls(core.bookingFull(up), up) };
});
app.get('/api/bookings/:token/ics', rl(60, '1 minute'), async (req, reply) => {
  const row = byToken(req.params.token);
  return reply.header('content-type', 'text/calendar; charset=utf-8').header('content-disposition', 'attachment; filename="alparta-meeting.ics"').send(L.makeIcs(core.icsData(row)));
});

// --- auth ---
app.post('/api/auth/login', rl(10), async (req) => {
  const { login, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE login=?').get(String(login || '').toLowerCase().trim());
  if (!u || !L.verifyPassword(String(password || ''), u.pass_hash)) throw new ApiError(401, 'unauthorized', 'Неверный логин или пароль');
  const t = L.randToken(32);
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(L.sha(t), u.id, Date.now() + 30 * 86400000);
  db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now());
  return { token: t, user: userOut(u) };
});
app.post('/api/auth/logout', async (req) => {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (m) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(L.sha(m[1]));
  return { ok: true };
});
app.get('/api/me', async (req) => {
  const u = requireUser(req);
  const s = u.staff_id ? core.getStaff(u.staff_id) : null;
  return { user: userOut(u), staff: s ? staffAdminOut(s) : null };
});
app.post('/api/me/password', rl(10), async (req) => {
  const u = requireUser(req);
  const { old, new: nw } = req.body || {};
  if (!L.verifyPassword(String(old || ''), u.pass_hash)) throw new ApiError(403, 'forbidden', 'Старый пароль неверен');
  if (String(nw || '').length < 8) throw bad('Пароль минимум 8 символов');
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(L.hashPassword(nw), u.id);
  return { ok: true };
});

// --- staff cabinet ---
app.get('/api/staff/:id/availability', async (req) => core.getAvailability(resolveStaff(req, req.params.id).s.id));
app.put('/api/staff/:id/availability', async (req) => core.setAvailability(resolveStaff(req, req.params.id).s.id, req.body || {}));
app.get('/api/staff/:id/exceptions', async (req) => core.getExceptions(resolveStaff(req, req.params.id).s.id));
app.put('/api/staff/:id/exceptions', async (req) => core.setExceptions(resolveStaff(req, req.params.id).s.id, req.body));
app.put('/api/staff/:id/profile', async (req) => {
  const { s } = resolveStaff(req, req.params.id);
  const b = req.body || {};
  const f = {};
  for (const [k, max] of [['name', 120], ['position', 160], ['photo_url', 500], ['telegram_chat_id', 40], ['email', 160], ['meeting_url', 500]]) {
    if (b[k] !== undefined) f[k] = b[k] === null || b[k] === '' ? (k === 'meeting_url' ? null : '') : core.cleanText(b[k], max);
  }
  if (f.name !== undefined && f.name.length < 2) throw bad('Имя слишком короткое');
  if (f.meeting_url && !/^https?:\/\//.test(f.meeting_url)) throw bad('Ссылка должна начинаться с http(s)://');
  const keys = Object.keys(f);
  if (keys.length) db.prepare(`UPDATE staff SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`).run(...keys.map((k) => f[k]), s.id);
  return staffAdminOut(core.getStaff(s.id));
});
function listBookings(where, params, req, extraQ) {
  const q = req.query;
  const w = [...where], p = [...params];
  if (q.from) { w.push('b.end_ts>?'); p.push(Date.parse(q.from + (q.from.length === 10 ? 'T00:00:00Z' : ''))); }
  if (q.to) { w.push('b.start_ts<?'); p.push(Date.parse(q.to + (q.to.length === 10 ? 'T23:59:59Z' : ''))); }
  if (q.status) { w.push('b.status=?'); p.push(q.status); }
  if (q.staff) { w.push('b.id IN (SELECT booking_id FROM booking_participants WHERE staff_id=?)'); p.push(+q.staff); }
  if (q.q) { w.push('(b.name LIKE ? OR b.phone LIKE ? OR b.email LIKE ? OR b.company LIKE ?)'); const l = '%' + q.q + '%'; p.push(l, l, l, l); }
  const total = db.prepare(`SELECT COUNT(*) c FROM bookings b ${w.length ? 'WHERE ' + w.join(' AND ') : ''}`).get(...p).c;
  const rows = db.prepare(`SELECT b.* FROM bookings b ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY b.start_ts ${q.order === 'desc' ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`).all(...p, Math.min(+q.limit || 500, 1000), +q.offset || 0);
  return { bookings: rows.map((r) => core.withUrls(core.bookingFull(r), r)), total };
}
app.get('/api/staff/:id/bookings', async (req) => listBookings(['b.id IN (SELECT booking_id FROM booking_participants WHERE staff_id=' + resolveStaff(req, req.params.id).s.id + ')'], [], req));

function manualBooking(req, u) {
  const body = req.body || {};
  const staffId = u.role === 'admin' ? +body.staff : u.staff_id;
  if (!staffId || !core.getStaff(staffId)) throw bad('Укажите сотрудника');
  const row = core.createBooking(body, { source: 'manager', skipChecks: !!body.skip_checks, forceStaffId: staffId });
  notify.notifyBooking('new', row);
  return { booking: core.withUrls(core.bookingFull(row), row) };
}
app.post('/api/staff/bookings', async (req, reply) => reply.code(201).send(manualBooking(req, requireUser(req))));
function ownBooking(req) {
  const u = requireUser(req);
  const row = db.prepare('SELECT * FROM bookings WHERE id=?').get(+req.params.id);
  if (!row) throw new ApiError(404, 'not_found', 'Встреча не найдена');
  if (u.role !== 'admin' && !db.prepare('SELECT 1 FROM booking_participants WHERE booking_id=? AND staff_id=?').get(row.id, u.staff_id)) throw new ApiError(403, 'forbidden', 'Нет доступа');
  return row;
}
app.post('/api/staff/bookings/:id/cancel', async (req) => {
  const up = core.cancelBooking(ownBooking(req), (req.body || {}).reason);
  notify.notifyBooking('cancelled', up);
  return { booking: core.withUrls(core.bookingFull(up), up) };
});
app.post('/api/staff/bookings/:id/reschedule', async (req) => {
  const row = ownBooking(req);
  const body = req.body || {};
  const { old, row: up } = core.rescheduleBooking(row, body.start, body.tz, { skipChecks: !!body.skip_checks });
  notify.notifyBooking('rescheduled', up, { oldStart: new Date(old.start_ts).toISOString(), oldStaffId: old.staff_id, oldStaffIds: old.oldParticipantIds });
  return { booking: core.withUrls(core.bookingFull(up), up) };
});

// --- admin ---
function createStaffWithUser(b) {
  const name = core.cleanText(b.name, 120);
  if (name.length < 2) throw bad('Укажите имя сотрудника');
  if (b.tz && !L.validTz(b.tz)) throw bad('Неверный часовой пояс');
  if (b.meeting_url && !/^https?:\/\//.test(b.meeting_url)) throw bad('Ссылка должна начинаться с http(s)://');
  let login = String(b.login || '').toLowerCase().trim() || (L.slugify(name).split('-')[0] || 'staff');
  const base = login;
  for (let i = 2; db.prepare('SELECT 1 FROM users WHERE login=?').get(login); i++) {
    if (b.login) throw new ApiError(409, 'bad_request', 'Логин занят');
    login = base + i;
  }
  const pw = L.genPassword();
  return db.transaction(() => {
    const r = db.prepare('INSERT INTO staff(name,position,photo_url,telegram_chat_id,email,meeting_url,active,tz,buffer_min,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(name, core.cleanText(b.position, 160), core.cleanText(b.photo_url, 500), core.cleanText(b.telegram_chat_id, 40), core.cleanText(b.email, 160),
        b.meeting_url || null, b.active === false ? 0 : 1, b.tz || core.getSettings().default_tz, b.buffer_min !== undefined ? +b.buffer_min : 10, Date.now());
    db.prepare('INSERT INTO users(login,pass_hash,role,staff_id,name) VALUES(?,?,?,?,?)').run(login, L.hashPassword(pw), 'staff', r.lastInsertRowid, name);
    return { id: r.lastInsertRowid, credentials: { login, password: pw } };
  })();
}
app.get('/api/admin/staff', async (req) => { requireAdmin(req); return db.prepare('SELECT * FROM staff ORDER BY id').all().map(staffAdminOut); });
app.post('/api/admin/staff', async (req, reply) => {
  requireAdmin(req);
  const c = createStaffWithUser(req.body || {});
  return reply.code(201).send({ ...staffAdminOut(core.getStaff(c.id)), credentials: c.credentials });
});
app.get('/api/admin/staff/:id', async (req) => { requireAdmin(req); const s = core.getStaff(+req.params.id); if (!s) throw new ApiError(404, 'not_found', 'Не найден'); return staffAdminOut(s); });
app.put('/api/admin/staff/:id', async (req) => {
  requireAdmin(req);
  const s = core.getStaff(+req.params.id);
  if (!s) throw new ApiError(404, 'not_found', 'Не найден');
  const b = req.body || {};
  const f = {};
  for (const [k, max] of [['name', 120], ['position', 160], ['photo_url', 500], ['telegram_chat_id', 40], ['email', 160]]) if (b[k] !== undefined) f[k] = core.cleanText(b[k], max);
  if (b.meeting_url !== undefined) { f.meeting_url = b.meeting_url ? core.cleanText(b.meeting_url, 500) : null; if (f.meeting_url && !/^https?:\/\//.test(f.meeting_url)) throw bad('Ссылка должна начинаться с http(s)://'); }
  if (b.active !== undefined) f.active = b.active ? 1 : 0;
  if (b.tz !== undefined) { if (!L.validTz(b.tz)) throw bad('Неверный часовой пояс'); f.tz = b.tz; }
  if (b.buffer_min !== undefined) f.buffer_min = Math.max(0, Math.min(240, Math.round(+b.buffer_min) || 0));
  const keys = Object.keys(f);
  if (keys.length) db.prepare(`UPDATE staff SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`).run(...keys.map((k) => f[k]), s.id);
  if (f.name) db.prepare('UPDATE users SET name=? WHERE staff_id=?').run(f.name, s.id);
  return staffAdminOut(core.getStaff(s.id));
});
app.delete('/api/admin/staff/:id', async (req) => {
  requireAdmin(req);
  const s = core.getStaff(+req.params.id);
  if (!s) throw new ApiError(404, 'not_found', 'Не найден');
  db.prepare('UPDATE staff SET active=0 WHERE id=?').run(s.id);
  return staffAdminOut(core.getStaff(s.id));
});
app.post('/api/admin/staff/:id/reset-password', async (req) => {
  requireAdmin(req);
  const u = db.prepare('SELECT * FROM users WHERE staff_id=?').get(+req.params.id);
  if (!u) throw new ApiError(404, 'not_found', 'У сотрудника нет учётной записи');
  const pw = L.genPassword();
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(L.hashPassword(pw), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  return { credentials: { login: u.login, password: pw } };
});

function saveType(id, b) {
  const cur = id ? db.prepare('SELECT * FROM event_types WHERE id=?').get(id) : null;
  if (id && !cur) throw new ApiError(404, 'not_found', 'Тип не найден');
  const v = {
    title: b.title !== undefined ? core.cleanText(b.title, 160) : cur && cur.title,
    slug: b.slug !== undefined ? L.slugify(b.slug) : cur && cur.slug,
    description: b.description !== undefined ? core.cleanText(b.description, 1000) : (cur ? cur.description : ''),
    duration_min: b.duration_min !== undefined ? Math.round(+b.duration_min) : (cur ? cur.duration_min : 30),
    mode: b.mode !== undefined ? b.mode : (cur ? cur.mode : 'any'),
    active: b.active !== undefined ? (b.active ? 1 : 0) : (cur ? cur.active : 1),
    sort: b.sort !== undefined ? Math.round(+b.sort) || 0 : (cur ? cur.sort : 0),
  };
  if (!v.title) throw bad('Укажите название');
  if (!v.slug) v.slug = L.slugify(v.title) || 'type-' + Date.now();
  if (!(v.duration_min >= 5 && v.duration_min <= 480)) throw bad('Длительность 5–480 мин');
  if (!['any', 'staff', 'team'].includes(v.mode)) throw bad('mode: any|staff|team');
  // participant rule (team mode): rule.groups = [{name, staff_ids:[...], min:N}]
  let groupsIn = null;
  if (b.rule !== undefined) {
    const gl = b.rule && b.rule.groups;
    if (!Array.isArray(gl) || gl.length > 8) throw bad('rule.groups: ожидается массив групп (до 8)');
    groupsIn = gl.map((g, i) => {
      const ids = [...new Set((Array.isArray(g.staff_ids) ? g.staff_ids : []).map(Number))].filter((x) => x > 0);
      for (const sid of ids) if (!core.getStaff(sid)) throw bad('Сотрудник ' + sid + ' не найден');
      const min = Math.round(+g.min || 1);
      if (!ids.length) throw bad('В группе нужен хотя бы один сотрудник');
      if (min < 1 || min > ids.length) throw bad('«Минимум» должен быть от 1 до числа сотрудников группы');
      return { name: core.cleanText(g.name || '', 80) || 'Группа ' + (i + 1), min, ids };
    });
  }
  if (v.mode === 'team' && !groupsIn && !(id && db.prepare('SELECT 1 FROM event_type_groups WHERE event_type_id=?').get(id))) throw bad('Для режима team задайте rule.groups');
  if (v.mode === 'team' && groupsIn && !groupsIn.length) throw bad('Для режима team нужна хотя бы одна группа');
  let tid = id;
  db.transaction(() => {
    try {
      if (id) db.prepare('UPDATE event_types SET slug=?,title=?,description=?,duration_min=?,mode=?,active=?,sort=? WHERE id=?').run(v.slug, v.title, v.description, v.duration_min, v.mode, v.active, v.sort, id);
      else tid = db.prepare('INSERT INTO event_types(slug,title,description,duration_min,mode,active,sort) VALUES(?,?,?,?,?,?,?)').run(v.slug, v.title, v.description, v.duration_min, v.mode, v.active, v.sort).lastInsertRowid;
    } catch (e) { if (String(e.message).includes('UNIQUE')) throw new ApiError(409, 'bad_request', 'Такой slug уже есть'); throw e; }
    if (groupsIn) {
      const oldG = db.prepare('SELECT id FROM event_type_groups WHERE event_type_id=?').all(tid);
      for (const g of oldG) db.prepare('DELETE FROM event_type_group_staff WHERE group_id=?').run(g.id);
      db.prepare('DELETE FROM event_type_groups WHERE event_type_id=?').run(tid);
      groupsIn.forEach((g, i) => {
        const gid = db.prepare('INSERT INTO event_type_groups(event_type_id,name,min_n,sort) VALUES(?,?,?,?)').run(tid, g.name, g.min, i).lastInsertRowid;
        for (const sid of g.ids) db.prepare('INSERT INTO event_type_group_staff(group_id,staff_id) VALUES(?,?)').run(gid, sid);
      });
    }
    if (v.mode === 'team') {
      // type pool = union of groups (backward compatibility)
      db.prepare('DELETE FROM event_type_staff WHERE event_type_id=?').run(tid);
      db.prepare('INSERT OR IGNORE INTO event_type_staff(event_type_id,staff_id) SELECT DISTINCT ?, x.staff_id FROM event_type_group_staff x JOIN event_type_groups g ON g.id=x.group_id WHERE g.event_type_id=?').run(tid, tid);
    } else if (Array.isArray(b.staff_ids)) {
      db.prepare('DELETE FROM event_type_staff WHERE event_type_id=?').run(tid);
      const ins = db.prepare('INSERT OR IGNORE INTO event_type_staff(event_type_id,staff_id) SELECT ?, id FROM staff WHERE id=?');
      for (const sid of b.staff_ids) ins.run(tid, +sid);
    }
  })();
  return core.typeOut(db.prepare('SELECT * FROM event_types WHERE id=?').get(tid), true);
}
app.get('/api/admin/event-types', async (req) => { requireAdmin(req); return db.prepare('SELECT * FROM event_types ORDER BY sort,id').all().map((t) => core.typeOut(t, true)); });
app.post('/api/admin/event-types', async (req, reply) => { requireAdmin(req); return reply.code(201).send(saveType(null, req.body || {})); });
app.get('/api/admin/event-types/:id', async (req) => { requireAdmin(req); const t = db.prepare('SELECT * FROM event_types WHERE id=?').get(+req.params.id); if (!t) throw new ApiError(404, 'not_found', 'Не найден'); return core.typeOut(t, true); });
app.put('/api/admin/event-types/:id', async (req) => { requireAdmin(req); return saveType(+req.params.id, req.body || {}); });
app.delete('/api/admin/event-types/:id', async (req) => { requireAdmin(req); return saveType(+req.params.id, { active: false }); });

app.get('/api/admin/settings', async (req) => { requireAdmin(req); return core.getSettings(); });
app.put('/api/admin/settings', async (req) => {
  requireAdmin(req);
  const b = req.body || {};
  if (b.default_tz !== undefined && !L.validTz(b.default_tz)) throw bad('Неверный часовой пояс');
  for (const k of ['horizon_days', 'min_notice_hours']) if (b[k] !== undefined && !(+b[k] >= 0 && +b[k] <= 365)) throw bad('Неверное значение ' + k);
  for (const k of ['telemost_url', 'shared_meeting_url']) if (b[k] && !/^https?:\/\//.test(b[k])) throw bad('Ссылка должна начинаться с http(s)://');
  return core.setSettings(b);
});
app.get('/api/admin/bookings', async (req) => { requireAdmin(req); return listBookings([], [], req); });
app.post('/api/admin/bookings', async (req, reply) => reply.code(201).send(manualBooking(req, requireAdmin(req))));
app.get('/api/admin/stats', async (req) => {
  requireAdmin(req);
  const now = Date.now();
  const tz = core.getSettings().default_tz;
  const today = L.utcToLocal(now, tz).date;
  const d0 = L.localToUtc(today, 0, tz), d1 = L.localToUtc(L.addDays(today, 1), 0, tz), w1 = L.localToUtc(L.addDays(today, 7), 0, tz);
  const c = (sql, ...p) => db.prepare(sql).get(...p).c;
  return {
    upcoming: c("SELECT COUNT(*) c FROM bookings WHERE status='confirmed' AND start_ts>?", now),
    today: c("SELECT COUNT(*) c FROM bookings WHERE status='confirmed' AND start_ts>=? AND start_ts<?", d0, d1),
    week: c("SELECT COUNT(*) c FROM bookings WHERE status='confirmed' AND start_ts>=? AND start_ts<?", d0, w1),
    cancelled_week: c("SELECT COUNT(*) c FROM bookings WHERE status='cancelled' AND updated_at>?", now - 7 * 86400000),
    by_staff: db.prepare("SELECT s.id, s.name, COUNT(p.booking_id) upcoming FROM staff s LEFT JOIN booking_participants p ON p.staff_id=s.id AND p.active=1 AND p.start_ts>? GROUP BY s.id").all(now),
  };
});

// --- first run: admin, owner staff member, event types ---
function bootstrap() {
  if (db.prepare('SELECT COUNT(*) c FROM users').get().c > 0) return;
  const pw = L.genPassword(16);
  const st = core.getSettings();
  db.transaction(() => {
    const r = db.prepare('INSERT INTO staff(name,position,telegram_chat_id,active,tz,buffer_min,created_at) VALUES(?,?,?,?,?,?,?)')
      .run('Admin', 'Founder', st.owner_chat_id, 1, st.default_tz, 10, Date.now());
    const sid = r.lastInsertRowid;
    db.prepare('INSERT INTO users(login,pass_hash,role,staff_id,name) VALUES(?,?,?,?,?)').run('admin', L.hashPassword(pw), 'admin', sid, 'Admin');
    const ins = db.prepare('INSERT INTO availability(staff_id,dow,from_min,to_min) VALUES(?,?,?,?)');
    for (let d = 1; d <= 5; d++) { ins.run(sid, d, 11 * 60, 14 * 60); ins.run(sid, d, 15 * 60, 18 * 60); }
    const t1 = db.prepare('INSERT INTO event_types(slug,title,description,duration_min,mode,sort) VALUES(?,?,?,?,?,?)')
      .run('intro-30', 'Знакомство с ALPARTA', 'Короткий звонок: расскажем, как ALPARTA работает с автозапчастями, и ответим на вопросы.', 30, 'any', 1).lastInsertRowid;
    const t2 = db.prepare('INSERT INTO event_types(slug,title,description,duration_min,mode,sort) VALUES(?,?,?,?,?,?)')
      .run('demo-45', 'Демо консультанта', 'Покажем онлайн-консультанта по подбору запчастей на ваших данных.', 45, 'any', 2).lastInsertRowid;
    const lk = db.prepare('INSERT INTO event_type_staff(event_type_id,staff_id) VALUES(?,?)');
    lk.run(t1, sid); lk.run(t2, sid);
  })();
  try {
    fs.mkdirSync(path.dirname(ADMIN_FILE), { recursive: true });
    fs.writeFileSync(ADMIN_FILE, `ALPARTA Meet: cabinet login\nlogin: admin\npassword: ${pw}\n`, { mode: 0o600 });
    fs.chmodSync(ADMIN_FILE, 0o600);
  } catch (e) { console.error('cannot write admin file', e.message); }
  console.log('bootstrap done: admin created, credentials in', ADMIN_FILE);
}

bootstrap();
app.listen({ port: PORT, host: HOST }).then(() => {
  console.log(new Date().toISOString(), `alparta-meet api on ${HOST}:${PORT}, db ${core.DB_PATH}`);
  setInterval(notify.remindersTick, 60000);
  setTimeout(notify.remindersTick, 5000);
}).catch((e) => { console.error(e); process.exit(1); });
