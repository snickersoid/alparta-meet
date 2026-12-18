'use strict';
// DB, settings, slot calculation, booking.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const L = require('./lib');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'meet.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, position TEXT DEFAULT '', photo_url TEXT DEFAULT '',
  telegram_chat_id TEXT DEFAULT '', email TEXT DEFAULT '', meeting_url TEXT, active INTEGER NOT NULL DEFAULT 1,
  tz TEXT NOT NULL DEFAULT 'Europe/Moscow', buffer_min INTEGER NOT NULL DEFAULT 10, min_notice_hours REAL,
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, login TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','staff')), staff_id INTEGER REFERENCES staff(id), name TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS availability (
  id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER NOT NULL REFERENCES staff(id), dow INTEGER NOT NULL,
  from_min INTEGER NOT NULL, to_min INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS exceptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER NOT NULL REFERENCES staff(id), date TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('off','extra')), from_min INTEGER, to_min INTEGER, replace INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS event_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, description TEXT DEFAULT '',
  duration_min INTEGER NOT NULL DEFAULT 30, mode TEXT NOT NULL DEFAULT 'any' CHECK(mode IN ('any','staff')),
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS event_type_staff (
  event_type_id INTEGER NOT NULL REFERENCES event_types(id), staff_id INTEGER NOT NULL REFERENCES staff(id),
  PRIMARY KEY (event_type_id, staff_id));
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, type_id INTEGER NOT NULL REFERENCES event_types(id),
  staff_id INTEGER NOT NULL REFERENCES staff(id), start_ts INTEGER NOT NULL, end_ts INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','cancelled')),
  name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT DEFAULT '', company TEXT DEFAULT '', comment TEXT DEFAULT '',
  source TEXT DEFAULT 'site', utm TEXT DEFAULT '', tz TEXT NOT NULL DEFAULT 'Europe/Moscow', cancel_reason TEXT DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, rem24 INTEGER NOT NULL DEFAULT 0, rem1 INTEGER NOT NULL DEFAULT 0,
  crem24 INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS bk_unique ON bookings(staff_id, start_ts) WHERE status='confirmed';
CREATE INDEX IF NOT EXISTS bk_staff_time ON bookings(staff_id, start_ts);
CREATE TABLE IF NOT EXISTS event_type_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT, event_type_id INTEGER NOT NULL REFERENCES event_types(id),
  name TEXT NOT NULL DEFAULT '', min_n INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS event_type_group_staff (
  group_id INTEGER NOT NULL REFERENCES event_type_groups(id), staff_id INTEGER NOT NULL REFERENCES staff(id),
  PRIMARY KEY (group_id, staff_id));
CREATE TABLE IF NOT EXISTS booking_participants (
  booking_id INTEGER NOT NULL REFERENCES bookings(id), staff_id INTEGER NOT NULL REFERENCES staff(id),
  group_name TEXT NOT NULL DEFAULT '', start_ts INTEGER NOT NULL, end_ts INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (booking_id, staff_id));
CREATE UNIQUE INDEX IF NOT EXISTS bp_unique ON booking_participants(staff_id, start_ts) WHERE active=1;
CREATE INDEX IF NOT EXISTS bp_staff_time ON booking_participants(staff_id, start_ts);
`);

// --- "meeting team" migration (v1.2): 'team' mode + booking participants ---
(function migrateTeam() {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='event_types'").get().sql;
  if (!sql.includes("'team'")) {
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(`
CREATE TABLE event_types_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, description TEXT DEFAULT '',
  duration_min INTEGER NOT NULL DEFAULT 30, mode TEXT NOT NULL DEFAULT 'any' CHECK(mode IN ('any','staff','team')),
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0);
INSERT INTO event_types_new(id,slug,title,description,duration_min,mode,active,sort) SELECT id,slug,title,description,duration_min,mode,active,sort FROM event_types;
DROP TABLE event_types;
ALTER TABLE event_types_new RENAME TO event_types;`);
      })();
    } finally { db.pragma('foreign_keys = ON'); }
    const bad = db.pragma('foreign_key_check');
    if (bad.length) console.error('foreign_key_check после миграции:', JSON.stringify(bad));
  }
  db.exec(`INSERT OR IGNORE INTO booking_participants(booking_id,staff_id,group_name,start_ts,end_ts,active)
    SELECT id,staff_id,'',start_ts,end_ts,CASE WHEN status='confirmed' THEN 1 ELSE 0 END FROM bookings WHERE id NOT IN (SELECT booking_id FROM booking_participants)`);
})();

// --- settings ---
const DEFAULT_SETTINGS = {
  telemost_url: process.env.TELEMOST_URL || 'https://telemost.yandex.ru/j/ID', contact_telegram: process.env.CONTACT_TELEGRAM || '', contact_email: process.env.CONTACT_EMAIL || '', default_tz: 'Europe/Moscow', horizon_days: 14, min_notice_hours: 4,
  owner_chat_id: process.env.OWNER_CHAT_ID || '0', notify_owner: true, reminders: true,
};
function getSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of db.prepare('SELECT key,value FROM settings').all()) {
    try { out[r.key] = JSON.parse(r.value); } catch { /* skip */ }
  }
  out.shared_meeting_url = out.telemost_url; // alias kept for contract compatibility
  return out;
}
function setSettings(patch) {
  if (patch.shared_meeting_url !== undefined && patch.telemost_url === undefined) patch = { ...patch, telemost_url: patch.shared_meeting_url };
  const st = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  db.transaction(() => {
    for (const k of Object.keys(DEFAULT_SETTINGS)) if (patch[k] !== undefined) st.run(k, JSON.stringify(patch[k]));
  })();
  return getSettings();
}

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

// --- model ---
const staffPublic = (s) => s && ({ id: s.id, name: s.name, position: s.position, photo_url: s.photo_url });
function getStaff(id) { return db.prepare('SELECT * FROM staff WHERE id=?').get(id); }
function meetingUrlFor(staff) {
  return (staff && staff.meeting_url) || getSettings().telemost_url || null;
}
function contacts(staff) {
  const st = getSettings();
  const tg = String(st.contact_telegram || '').trim();
  const handle = tg.replace(/^@/, '').replace(/^https?:\/\/t\.me\//, '');
  return { meeting_url: meetingUrlFor(staff), telegram: handle ? '@' + handle : '', telegram_url: handle ? 'https://t.me/' + handle : '', email: st.contact_email || '' };
}
function contactsText(c) {
  const l = [];
  if (c.meeting_url) l.push('Ссылка на звонок (Яндекс Телемост): ' + c.meeting_url);
  if (c.telegram) l.push('Telegram: ' + c.telegram + ' (' + c.telegram_url + ')');
  if (c.email) l.push('Почта: ' + c.email);
  return l;
}
function getWeekly(staffId) {
  const w = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] };
  for (const r of db.prepare('SELECT * FROM availability WHERE staff_id=? ORDER BY dow, from_min').all(staffId)) {
    w[r.dow].push({ from: L.minToHhmm(r.from_min), to: L.minToHhmm(r.to_min) });
  }
  return w;
}
function validateIntervals(arr) {
  const out = [];
  for (const iv of arr || []) {
    const f = L.hhmmToMin(iv && iv.from), t = L.hhmmToMin(iv && iv.to);
    if (f === null || t === null || t <= f) throw new ApiError(400, 'bad_request', 'Неверный интервал времени');
    out.push([f, t]);
  }
  out.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < out.length; i++) if (out[i][0] < out[i - 1][1]) throw new ApiError(400, 'bad_request', 'Интервалы пересекаются');
  return out;
}
function setAvailability(staffId, body) {
  const s = getStaff(staffId);
  if (!s) throw new ApiError(404, 'not_found', 'Сотрудник не найден');
  const weekly = body.weekly;
  const rows = [];
  if (weekly) {
    for (let d = 1; d <= 7; d++) for (const [f, t] of validateIntervals(weekly[d] || weekly[String(d)])) rows.push([d, f, t]);
  }
  let tz = s.tz;
  if (body.tz !== undefined) { if (!L.validTz(body.tz)) throw new ApiError(400, 'bad_request', 'Неверный часовой пояс'); tz = body.tz; }
  let buf = s.buffer_min;
  if (body.buffer_min !== undefined) { buf = Math.round(+body.buffer_min); if (!(buf >= 0 && buf <= 240)) throw new ApiError(400, 'bad_request', 'Неверный буфер'); }
  let mn = s.min_notice_hours;
  if (body.min_notice_hours !== undefined) {
    mn = body.min_notice_hours === null ? null : +body.min_notice_hours;
    if (mn !== null && !(mn >= 0 && mn <= 720)) throw new ApiError(400, 'bad_request', 'Неверный минимум часов');
  }
  db.transaction(() => {
    if (weekly) {
      db.prepare('DELETE FROM availability WHERE staff_id=?').run(staffId);
      const ins = db.prepare('INSERT INTO availability(staff_id,dow,from_min,to_min) VALUES(?,?,?,?)');
      for (const r of rows) ins.run(staffId, ...r);
    }
    db.prepare('UPDATE staff SET tz=?, buffer_min=?, min_notice_hours=? WHERE id=?').run(tz, buf, mn, staffId);
  })();
  return getAvailability(staffId);
}
function getAvailability(staffId) {
  const s = getStaff(staffId);
  return { weekly: getWeekly(staffId), tz: s.tz, buffer_min: s.buffer_min, min_notice_hours: s.min_notice_hours === null ? getSettings().min_notice_hours : s.min_notice_hours };
}
function getExceptions(staffId) {
  return db.prepare('SELECT * FROM exceptions WHERE staff_id=? ORDER BY date, from_min').all(staffId).map((r) => {
    const o = { date: r.date, type: r.type };
    if (r.type === 'extra') { o.from = L.minToHhmm(r.from_min); o.to = L.minToHhmm(r.to_min); o.replace = !!r.replace; }
    return o;
  });
}
function setExceptions(staffId, list) {
  if (!Array.isArray(list)) throw new ApiError(400, 'bad_request', 'Ожидается массив');
  const rows = list.map((e) => {
    if (!L.isDate(e.date) || !['off', 'extra'].includes(e.type)) throw new ApiError(400, 'bad_request', 'Неверное исключение');
    if (e.type === 'off') return [e.date, 'off', null, null, 0];
    const f = L.hhmmToMin(e.from), t = L.hhmmToMin(e.to);
    if (f === null || t === null || t <= f) throw new ApiError(400, 'bad_request', 'Неверное окно исключения');
    return [e.date, 'extra', f, t, e.replace ? 1 : 0];
  });
  db.transaction(() => {
    db.prepare('DELETE FROM exceptions WHERE staff_id=?').run(staffId);
    const ins = db.prepare('INSERT INTO exceptions(staff_id,date,type,from_min,to_min,replace) VALUES(?,?,?,?,?,?)');
    for (const r of rows) ins.run(staffId, ...r);
  })();
  return getExceptions(staffId);
}

// --- event types ---
function typeRow(idOrSlug) {
  if (idOrSlug === undefined || idOrSlug === null || idOrSlug === '') return null;
  const s = String(idOrSlug);
  return /^\d+$/.test(s)
    ? db.prepare('SELECT * FROM event_types WHERE id=?').get(+s)
    : db.prepare('SELECT * FROM event_types WHERE slug=?').get(s);
}
function typeGroups(typeId, onlyActive = true) {
  return db.prepare('SELECT * FROM event_type_groups WHERE event_type_id=? ORDER BY sort,id').all(typeId).map((g) => ({
    id: g.id, name: g.name, min: g.min_n,
    staff: db.prepare(`SELECT s.* FROM staff s JOIN event_type_group_staff x ON x.staff_id=s.id WHERE x.group_id=? ${onlyActive ? 'AND s.active=1' : ''} ORDER BY s.id`).all(g.id),
  }));
}
function typeStaff(typeId, onlyActive = true) {
  const t = db.prepare('SELECT mode FROM event_types WHERE id=?').get(typeId);
  if (t && t.mode === 'team') {
    const m = new Map();
    for (const g of typeGroups(typeId, onlyActive)) for (const s of g.staff) m.set(s.id, s);
    return [...m.values()].sort((a, b) => a.id - b.id);
  }
  return db.prepare(`SELECT s.* FROM staff s JOIN event_type_staff x ON x.staff_id=s.id WHERE x.event_type_id=? ${onlyActive ? 'AND s.active=1' : ''} ORDER BY s.id`).all(typeId);
}
function typeOut(t, admin = false) {
  const o = { id: t.id, slug: t.slug, title: t.title, description: t.description, duration_min: t.duration_min, mode: t.mode, staff: typeStaff(t.id, !admin).map(staffPublic) };
  if (t.mode === 'team') {
    o.rule = { groups: typeGroups(t.id, !admin).map((g) => ({ name: g.name, min: g.min, staff: g.staff.map(staffPublic), ...(admin ? { staff_ids: g.staff.map((s) => s.id) } : {}) })) };
  }
  if (admin) { o.active = !!t.active; o.sort = t.sort; o.staff_ids = typeStaff(t.id, false).map((s) => s.id); }
  return o;
}

// --- slots ---
function dayWindows(staffId, dateStr, weeklyRows, excRows) {
  const dow = L.dowOf(dateStr);
  const exc = excRows.filter((e) => e.date === dateStr);
  if (exc.some((e) => e.type === 'off')) return [];
  let win = weeklyRows.filter((r) => r.dow === dow).map((r) => [r.from_min, r.to_min]);
  for (const e of exc) {
    if (e.replace) win = [];
  }
  for (const e of exc) win.push([e.from_min, e.to_min]);
  win.sort((a, b) => a[0] - b[0]);
  return win;
}
function busyOf(staffId, fromMs, toMs, ignoreId) {
  return db.prepare('SELECT booking_id id,start_ts,end_ts FROM booking_participants WHERE staff_id=? AND active=1 AND end_ts>? AND start_ts<? AND booking_id<>?').all(staffId, fromMs, toMs, ignoreId || 0);
}
// free slot starts of a staff member for an event type: array of start_ts (ms)
function staffSlotStarts(staff, type, fromDate, toDate, opts = {}) {
  const st = getSettings();
  const now = opts.now || Date.now();
  const noticeH = staff.min_notice_hours === null || staff.min_notice_hours === undefined ? st.min_notice_hours : staff.min_notice_hours;
  const minStart = opts.skipChecks ? 0 : now + noticeH * 3600000;
  const maxStart = opts.skipChecks ? Infinity : now + st.horizon_days * 86400000;
  const weeklyRows = db.prepare('SELECT * FROM availability WHERE staff_id=?').all(staff.id);
  const excRows = db.prepare('SELECT * FROM exceptions WHERE staff_id=? AND date BETWEEN ? AND ?').all(staff.id, fromDate, toDate);
  const dur = type.duration_min * 60000;
  const buf = staff.buffer_min * 60000;
  const startMs = L.localToUtc(L.addDays(fromDate, -1), 0, staff.tz);
  const endMs = L.localToUtc(L.addDays(toDate, 2), 0, staff.tz);
  const busy = busyOf(staff.id, startMs - buf, endMs + buf, opts.ignoreBookingId);
  const out = [];
  for (let d = fromDate; d <= toDate; d = L.addDays(d, 1)) {
    for (const [wf, wt] of dayWindows(staff.id, d, weeklyRows, excRows)) {
      const ws = L.localToUtc(d, wf, staff.tz), we = L.localToUtc(d, wt, staff.tz);
      for (let s = ws; s + dur <= we; s += dur) {
        if (s < minStart || s > maxStart) continue;
        if (busy.some((b) => b.start_ts < s + dur + buf && b.end_ts > s - buf)) continue;
        out.push(s);
      }
    }
  }
  return out;
}
function listSlots(type, from, to, tz, staffFilter) {
  const st = getSettings();
  const now = Date.now();
  // date range in the client's tz -> take a one-day margin, then filter
  const f0 = L.addDays(from, -1), t0 = L.addDays(to, 1);
  let pool = typeStaff(type.id);
  if (type.mode === 'staff') pool = pool.slice(0, 1);
  if (staffFilter && type.mode !== 'team') pool = pool.filter((s) => s.id === +staffFilter);
  const set = new Map(); // start_ts -> true
  if (type.mode === 'team') {
    const groups = typeGroups(type.id);
    const sets = new Map(pool.map((s) => [s.id, new Set(staffSlotStarts(s, type, f0, t0, { now }))]));
    const all = new Set();
    for (const v of sets.values()) for (const ts of v) all.add(ts);
    for (const ts of all) if (assignTeam(groups, (s) => sets.get(s.id).has(ts))) set.set(ts, true);
  } else {
    for (const s of pool) for (const ts of staffSlotStarts(s, type, f0, t0, { now })) set.set(ts, true);
  }
  const dur = type.duration_min * 60000;
  const days = [];
  for (let d = from; d <= to; d = L.addDays(d, 1)) days.push({ date: d, slots: [] });
  const idx = new Map(days.map((x) => [x.date, x]));
  for (const ts of [...set.keys()].sort((a, b) => a - b)) {
    const loc = L.utcToLocal(ts, tz);
    const day = idx.get(loc.date);
    if (day) day.slots.push({ start: new Date(ts).toISOString(), end: new Date(ts + dur).toISOString(), local: `${loc.hh}:${loc.mm}` });
  }
  return { type: typeOut(type), tz, days, _horizon: st.horizon_days, _now: now };
}

// pick a staff member for a slot (or validate the given one)
function pickStaff(type, startMs, requestedStaffId, opts = {}) {
  let pool = typeStaff(type.id);
  if (type.mode === 'staff') pool = pool.slice(0, 1);
  if (requestedStaffId) pool = pool.filter((s) => s.id === +requestedStaffId);
  if (opts.preferStaffId) pool.sort((a, b) => (b.id === opts.preferStaffId) - (a.id === opts.preferStaffId));
  const free = [];
  for (const s of pool) {
    if (opts.skipChecks) {
      const dur = type.duration_min * 60000, buf = s.buffer_min * 60000;
      const conflict = busyOf(s.id, startMs - buf, startMs + dur + buf, opts.ignoreBookingId).length > 0;
      if (!conflict) free.push(s);
      continue;
    }
    const d = L.utcToLocal(startMs, s.tz).date;
    const starts = staffSlotStarts(s, type, L.addDays(d, -1), L.addDays(d, 1), { ignoreBookingId: opts.ignoreBookingId });
    if (starts.includes(startMs)) free.push(s);
  }
  if (!free.length) return null;
  if (opts.preferStaffId && free[0].id === opts.preferStaffId) return free[0];
  if (free.length === 1) return free[0];
  free.sort(byLoad);
  return free[0];
}
// staff load: [number of future bookings, time of last assignment] - lower = higher priority
function loadScore(s) {
  const r = db.prepare('SELECT COUNT(*) c FROM booking_participants WHERE staff_id=? AND active=1 AND start_ts>?').get(s.id, Date.now());
  const last = db.prepare('SELECT COALESCE(MAX(b.created_at),0) l FROM booking_participants p JOIN bookings b ON b.id=p.booking_id WHERE p.staff_id=?').get(s.id).l;
  return [r.c, last];
}
function byLoad(a, b) { const x = loadScore(a), y = loadScore(b); return x[0] - y[0] || x[1] - y[1] || a.id - b.id; }

// Team selection by group rule: min free members are needed from each group. Returns [{staff, group}] or null.
// isFree(staff) -> bool. opts.byLoad: sort candidates by load (otherwise by id), opts.preferIds: these first.
function assignTeam(groups, isFree, opts = {}) {
  const gs = groups.filter((g) => g.min > 0);
  if (!gs.length) return null;
  const used = new Set();
  const out = [];
  const prefer = new Set(opts.preferIds || []);
  function combos(cand, n, start, cur, fn) {
    if (cur.length === n) return fn(cur);
    for (let i = start; i < cand.length; i++) {
      cur.push(cand[i]);
      if (combos(cand, n, i + 1, cur, fn)) return true;
      cur.pop();
    }
    return false;
  }
  function rec(i) {
    if (i === gs.length) return true;
    const g = gs[i];
    let cand = g.staff.filter((s) => !used.has(s.id) && isFree(s));
    if (cand.length < g.min) return false;
    cand = opts.byLoad ? cand.sort((a, b) => (prefer.has(b.id) - prefer.has(a.id)) || byLoad(a, b)) : cand.sort((a, b) => a.id - b.id);
    return combos(cand, g.min, 0, [], (chosen) => {
      for (const s of chosen) { used.add(s.id); out.push({ staff: s, group: g.name }); }
      if (rec(i + 1)) return true;
      for (const s of chosen) { used.delete(s.id); out.pop(); }
      return false;
    });
  }
  return rec(0) ? out.map((x) => ({ staff: x.staff, group: x.group })) : null;
}
// participant selection for a start time: [{staff, group}] or null
function pickParticipants(type, startMs, requestedStaffId, opts = {}) {
  if (type.mode === 'team') {
    const cache = new Map();
    const isFree = (s) => {
      if (!cache.has(s.id)) {
        let ok;
        if (opts.skipChecks) {
          const dur = type.duration_min * 60000, buf = s.buffer_min * 60000;
          ok = busyOf(s.id, startMs - buf, startMs + dur + buf, opts.ignoreBookingId).length === 0;
        } else {
          const d = L.utcToLocal(startMs, s.tz).date;
          ok = staffSlotStarts(s, type, L.addDays(d, -1), L.addDays(d, 1), { ignoreBookingId: opts.ignoreBookingId }).includes(startMs);
        }
        cache.set(s.id, ok);
      }
      return cache.get(s.id);
    };
    return assignTeam(typeGroups(type.id), isFree, { byLoad: true, preferIds: opts.preferIds });
  }
  const s = opts.explicit ? pickStaffExplicit(type, startMs, requestedStaffId) : pickStaff(type, startMs, requestedStaffId, opts);
  return s ? [{ staff: s, group: '' }] : null;
}
function writeParticipants(bookingId, parts, startMs, endMs) {
  db.prepare('DELETE FROM booking_participants WHERE booking_id=?').run(bookingId);
  const ins = db.prepare('INSERT INTO booking_participants(booking_id,staff_id,group_name,start_ts,end_ts,active) VALUES(?,?,?,?,?,1)');
  for (const p of parts) ins.run(bookingId, p.staff.id, p.group || '', startMs, endMs);
}
function participantsOf(bookingId) {
  return db.prepare('SELECT s.*, p.group_name FROM booking_participants p JOIN staff s ON s.id=p.staff_id WHERE p.booking_id=? ORDER BY p.rowid').all(bookingId);
}
function joinNames(names) {
  if (names.length <= 1) return names[0] || '';
  return names.slice(0, -1).join(', ') + ' и ' + names[names.length - 1];
}

function bookingFull(row) {
  const t = db.prepare('SELECT * FROM event_types WHERE id=?').get(row.type_id);
  const s = getStaff(row.staff_id);
  const parts = participantsOf(row.id);
  const people = parts.length ? parts : [s];
  let utm = null;
  try { utm = row.utm ? JSON.parse(row.utm) : null; } catch { /* */ }
  return {
    id: row.id, status: row.status, start: new Date(row.start_ts).toISOString(), end: new Date(row.end_ts).toISOString(), tz: row.tz,
    type: { id: t.id, slug: t.slug, title: t.title, duration_min: t.duration_min },
    staff: staffPublic(s),
    participants: people.map((p) => ({ ...staffPublic(p), group: p.group_name || '' })),
    hosts: joinNames(people.map((p) => p.name)),
    client: { name: row.name, phone: row.phone, email: row.email, company: row.company, comment: row.comment },
    meeting_url: meetingUrlFor(s), contacts: contacts(s), source: row.source, utm, cancel_reason: row.cancel_reason || '', created_at: new Date(row.created_at).toISOString(),
  };
}
function withUrls(b, row) {
  const origin = (process.env.PUBLIC_ORIGIN || '').replace(/\/$/, '');
  b.token = row.token;
  b.urls = { manage: `${origin}/b/${row.token}`, ics: `${origin}/api/bookings/${row.token}/ics` };
  return b;
}
function icsData(row) {
  const b = bookingFull(row);
  return { id: row.id, start_ts: row.start_ts, end_ts: row.end_ts, type_title: b.type.title, staff_name: b.staff && b.staff.name, staff_names: b.participants.map((p) => p.name), meeting_url: b.meeting_url, contacts: b.contacts, status: row.status };
}

function cleanText(s, max) { return String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max); }

function createBooking(body, opts = {}) {
  const type = typeRow(body.type);
  if (!type || !type.active) throw new ApiError(400, 'bad_request', 'Тип встречи не найден');
  const name = cleanText(body.name, 120);
  if (name.length < 2) throw new ApiError(400, 'bad_request', 'Укажите имя');
  const phone = L.normPhone(body.phone);
  if (!phone) throw new ApiError(400, 'bad_request', 'Укажите корректный телефон');
  const email = cleanText(body.email, 160);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError(400, 'bad_request', 'Неверный email');
  const startMs = Date.parse(body.start);
  if (!body.start || isNaN(startMs)) throw new ApiError(400, 'bad_request', 'Неверное время начала');
  const tz = L.validTz(body.tz) ? body.tz : getSettings().default_tz;
  const st = getSettings();
  const now = Date.now();
  if (!opts.skipChecks) {
    if (startMs < now) throw new ApiError(400, 'too_soon', 'Это время уже прошло');
    if (startMs > now + st.horizon_days * 86400000) throw new ApiError(400, 'too_far', 'Запись доступна не дальше чем на ' + st.horizon_days + ' дн.');
  }
  const source = ['site', 'widget', 'manager'].includes(body.source) ? body.source : (opts.source || 'site');
  let utm = '';
  if (body.utm && typeof body.utm === 'object') {
    const u = {};
    for (const k of Object.keys(body.utm).slice(0, 10)) u[cleanText(k, 40)] = cleanText(body.utm[k], 200);
    utm = JSON.stringify(u);
  }
  const token = L.randToken(24);
  const tx = db.transaction(() => {
    let parts;
    if (type.mode === 'team') parts = pickParticipants(type, startMs, null, { skipChecks: opts.skipChecks });
    else if (opts.forceStaffId) parts = opts.skipChecks ? pickParticipants(type, startMs, opts.forceStaffId, { skipChecks: true }) : pickParticipants(type, startMs, opts.forceStaffId, { explicit: true });
    else parts = pickParticipants(type, startMs, body.staff);
    const staff = parts && parts[0].staff;
    if (!staff) {
      // distinguish "too_soon" from "busy"
      throw new ApiError(409, 'slot_taken', 'Это время уже занято или недоступно. Выберите другое.');
    }
    const end = startMs + type.duration_min * 60000;
    try {
      const r = db.prepare(`INSERT INTO bookings(token,type_id,staff_id,start_ts,end_ts,status,name,phone,email,company,comment,source,utm,tz,created_at,updated_at)
        VALUES(?,?,?,?,?,'confirmed',?,?,?,?,?,?,?,?,?,?)`).run(token, type.id, staff.id, startMs, end, name, phone, email, cleanText(body.company, 200), cleanText(body.comment, 2000), source, utm, tz, now, now);
      writeParticipants(r.lastInsertRowid, parts, startMs, end);
      return r.lastInsertRowid;
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) throw new ApiError(409, 'slot_taken', 'Это время уже занято.');
      throw e;
    }
  });
  const id = tx.immediate();
  const row = db.prepare('SELECT * FROM bookings WHERE id=?').get(id);
  return row;
}
// given staff member with full slot validation (manual booking without skip_checks)
function pickStaffExplicit(type, startMs, staffId) {
  const s = getStaff(+staffId);
  if (!s || !s.active) return null;
  const d = L.utcToLocal(startMs, s.tz).date;
  return staffSlotStarts(s, type, L.addDays(d, -1), L.addDays(d, 1), {}).includes(startMs) ? s : null;
}

function rescheduleBooking(row, newStart, tz, opts = {}) {
  const type = db.prepare('SELECT * FROM event_types WHERE id=?').get(row.type_id);
  const startMs = Date.parse(newStart);
  if (!newStart || isNaN(startMs)) throw new ApiError(400, 'bad_request', 'Неверное время');
  const now = Date.now();
  const st = getSettings();
  if (!opts.skipChecks) {
    if (startMs < now) throw new ApiError(400, 'too_soon', 'Это время уже прошло');
    if (startMs > now + st.horizon_days * 86400000) throw new ApiError(400, 'too_far', 'Слишком далеко');
  }
  const tx = db.transaction(() => {
    const fresh = db.prepare('SELECT * FROM bookings WHERE id=?').get(row.id);
    if (fresh.status !== 'confirmed') throw new ApiError(400, 'already_cancelled', 'Встреча отменена');
    const oldIds = participantsOf(fresh.id).map((p) => p.id);
    if (!oldIds.length) oldIds.push(fresh.staff_id);
    let parts;
    if (type.mode === 'team') parts = pickParticipants(type, startMs, null, { preferIds: oldIds, ignoreBookingId: fresh.id, skipChecks: opts.skipChecks });
    else {
      const s0 = pickStaff(type, startMs, null, { preferStaffId: fresh.staff_id, ignoreBookingId: fresh.id, skipChecks: opts.skipChecks });
      parts = s0 ? [{ staff: s0, group: '' }] : null;
    }
    if (!parts) throw new ApiError(409, 'slot_taken', 'Это время уже занято или недоступно.');
    const staff = parts[0].staff;
    try {
      const end = startMs + type.duration_min * 60000;
      db.prepare('UPDATE bookings SET staff_id=?, start_ts=?, end_ts=?, tz=?, rem24=0, rem1=0, crem24=0, updated_at=? WHERE id=?')
        .run(staff.id, startMs, end, L.validTz(tz) ? tz : fresh.tz, now, fresh.id);
      writeParticipants(fresh.id, parts, startMs, end);
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) throw new ApiError(409, 'slot_taken', 'Это время уже занято.');
      throw e;
    }
    return { ...fresh, oldParticipantIds: oldIds };
  });
  const old = tx.immediate();
  return { old, row: db.prepare('SELECT * FROM bookings WHERE id=?').get(old.id) };
}
function cancelBooking(row, reason) {
  if (row.status === 'cancelled') throw new ApiError(400, 'already_cancelled', 'Встреча уже отменена');
  db.transaction(() => {
    db.prepare("UPDATE bookings SET status='cancelled', cancel_reason=?, updated_at=? WHERE id=?").run(cleanText(reason, 500), Date.now(), row.id);
    db.prepare('UPDATE booking_participants SET active=0 WHERE booking_id=?').run(row.id);
  })();
  return db.prepare('SELECT * FROM bookings WHERE id=?').get(row.id);
}

module.exports = {
  db, ApiError, getSettings, setSettings, getStaff, staffPublic, getAvailability, setAvailability, getExceptions, setExceptions,
  typeRow, typeStaff, typeGroups, participantsOf, joinNames, typeOut, listSlots, createBooking, rescheduleBooking, cancelBooking, bookingFull, withUrls, icsData, meetingUrlFor, contacts, contactsText, cleanText, DB_PATH,
};
