// API mock per docs/CONTRACT.md - only for checking the frontend without a backend. Run: node mock/server.mjs (port 3999, serves dist/)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const dist = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../dist');
const staff = [{ id: 1, name: 'Алексей', position: 'Основатель', photo_url: '' }, { id: 2, name: 'Мария', position: 'Менеджер по работе с клиентами', photo_url: '' }];
const types = [
  { id: 1, slug: 'intro-30', title: 'Знакомство с ALPARTA', description: 'Расскажем, как сервис поможет вашему магазину запчастей', duration_min: 30, mode: 'any', staff },
  { id: 2, slug: 'demo-45', title: 'Демо кабинета', description: 'Покажем кабинет и мониторинг цен на вашем примере', duration_min: 45, mode: 'any', staff },
  { id: 3, slug: 'tech-20', title: 'Техническая консультация', description: 'Подключение, интеграции, вопросы по API', duration_min: 20, mode: 'staff', staff: [staff[0]] }];
const bookings = new Map(); let nid = 1; const users = { admin: { id: 1, login: 'admin', name: 'Алексей', role: 'admin', staff_id: 1 } };
const taken = new Set();
const send = (res, c, o, h = {}) => { res.writeHead(c, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
function slotsFor(type, from, to) {
  const days = []; const d = new Date(from + 'T00:00:00Z'); const e = new Date(to + 'T00:00:00Z');
  for (; d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
    const dow = d.getUTCDay(); const ds = d.toISOString().slice(0, 10); const slots = [];
    const diff = (d - Date.now()) / 864e5;
    if (dow >= 1 && dow <= 5 && diff > -0.5 && diff < 14) for (let m = 10 * 60; m < 18 * 60; m += type.duration_min + 10) {
      if (m >= 13 * 60 && m < 14 * 60) continue;
      const st = new Date(ds + 'T00:00:00Z'); st.setUTCMinutes(m - 180); if (st < Date.now() + 4 * 36e5 || taken.has(st.toISOString())) continue;
      const en = new Date(st.getTime() + type.duration_min * 6e4);
      slots.push({ start: st.toISOString(), end: en.toISOString(), local: '' });
    }
    days.push({ date: ds, slots });
  } return days;
}
const mk = (b) => ({ ...b, urls: { manage: '/b/' + b.token, ics: '/api/bookings/' + b.token + '/ics' } });
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); let body = ''; req.on('data', (c) => body += c); req.on('end', () => {
    const j = body ? JSON.parse(body) : {}; const p = u.pathname;
    if (p.startsWith('/api/')) {
      if (p === '/api/event-types') return send(res, 200, types);
      if (p === '/api/config') return send(res, 200, { brand: 'ALPARTA' });
      if (p === '/api/slots') { const t = types.find((x) => String(x.id) === u.searchParams.get('type') || x.slug === u.searchParams.get('type')); return send(res, 200, { type: t, tz: 'Europe/Moscow', days: slotsFor(t, u.searchParams.get('from'), u.searchParams.get('to')) }); }
      if (p === '/api/bookings' && req.method === 'POST') {
        if (taken.has(j.start)) return send(res, 409, { error: 'slot_taken', message: 'Это время только что заняли.' });
        taken.add(j.start); const t = types.find((x) => x.slug === j.type || x.id === j.type);
        const b = mk({ id: nid++, status: 'confirmed', start: j.start, end: new Date(new Date(j.start).getTime() + t.duration_min * 6e4).toISOString(), tz: j.tz, type: t, staff: staff[1], client: { name: j.name, phone: j.phone, email: j.email, company: j.company, comment: j.comment }, meeting_url: 'https://telemost.yandex.ru/j/1234567890', token: 'tok' + nid, source: j.source });
        bookings.set(b.token, b); return send(res, 201, { booking: b });
      }
      let m = p.match(/^\/api\/bookings\/([^/]+)(?:\/(cancel|reschedule|ics))?$/);
      if (m) { const b = bookings.get(m[1]); if (!b) return send(res, 404, { error: 'not_found', message: 'Запись не найдена' });
        if (m[2] === 'cancel') { b.status = 'cancelled'; return send(res, 200, { booking: b }); }
        if (m[2] === 'reschedule') { b.start = j.start; return send(res, 200, { booking: b }); }
        if (m[2] === 'ics') { res.writeHead(200, { 'content-type': 'text/calendar' }); return res.end('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'); }
        return send(res, 200, { booking: b, can_cancel: b.status === 'confirmed', can_reschedule: b.status === 'confirmed' }); }
      if (p === '/api/auth/login') return j.login === 'admin' && j.password === 'admin12345' ? send(res, 200, { token: 'T', user: users.admin }) : send(res, 401, { error: 'unauthorized', message: 'Неверный логин или пароль' });
      if (p === '/api/me') return send(res, 200, { user: users.admin, staff: { ...staff[0], email: '', meeting_url: '' } });
      if (p === '/api/staff/me/availability') { const w = {}; for (let i = 1; i <= 7; i++) w[i] = i <= 5 ? [{ from: '10:00', to: '13:00' }, { from: '14:00', to: '18:00' }] : []; return send(res, 200, { weekly: w, tz: 'Europe/Moscow', buffer_min: 10, min_notice_hours: 4 }); }
      if (p.endsWith('/exceptions')) return send(res, 200, [{ date: '2026-12-31', type: 'off' }]);
      if (p === '/api/staff/me/bookings' || p === '/api/admin/bookings') return send(res, 200, { bookings: [...bookings.values()], total: bookings.size });
      if (p === '/api/admin/staff') return send(res, 200, staff.map((s) => ({ ...s, active: true, email: 'a@alparta.ru', telegram_chat_id: '1', meeting_url: '' })));
      if (p === '/api/admin/event-types') return send(res, 200, types);
      if (p === '/api/admin/settings') return send(res, 200, { shared_meeting_url: 'https://telemost.yandex.ru/j/1', default_tz: 'Europe/Moscow', horizon_days: 14, min_notice_hours: 4, owner_chat_id: '', notify_owner: true, reminders: true });
      if (p === '/api/admin/stats') return send(res, 200, { upcoming: 3, today: 1, week: 2, cancelled_week: 0, by_staff: [] });
      return send(res, 404, { error: 'not_found', message: 'нет' });
    }
    let f = path.join(dist, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html');
    const ext = path.extname(f); res.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.jpg': 'image/jpeg' }[ext] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
}).listen(3999, '127.0.0.1', () => console.log('mock on 3999'));
