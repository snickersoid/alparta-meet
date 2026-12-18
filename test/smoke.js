'use strict';
// ALPARTA Meet smoke test. Run: node test/smoke.js  (BASE=https://meet.alparta.ru/api by default)
// Creates a test staff member and event type, deactivates them at the end (data is not deleted).
// Telegram notifications go only to chat 0 marked ТЕСТ (test marker).
const fs = require('fs');
const path = require('path');
try {
  for (const line of fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* */ }
const BASE = process.env.BASE || 'https://meet.alparta.ru/api';
const ADMIN_FILE = process.env.ADMIN_FILE || path.join(__dirname, '..', 'data', 'admin-credentials.txt');
const TEST_CHAT = '0';

let fails = 0, n = 0;
const ok = (c, m) => { n++; if (c) console.log('  ok   ' + m); else { fails++; console.log('  FAIL ' + m); } };
async function api(method, url, body, token) {
  const r = await fetch(BASE + url, {
    method, headers: { 'content-type': 'application/json', ...(process.env.SMOKE_KEY ? { 'x-smoke-key': process.env.SMOKE_KEY } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: r.status, json, text, headers: r.headers };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tomorrow = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

(async () => {
  const stamp = Date.now().toString(36);
  console.log('BASE', BASE);
  const creds = Object.fromEntries(fs.readFileSync(ADMIN_FILE, 'utf8').split('\n').map((l) => l.split(': ')).filter((x) => x.length === 2));
  const adm = await api('POST', '/auth/login', { login: creds['login'], password: creds['password'] });
  ok(adm.status === 200 && adm.json.token, 'вход admin');
  const A = adm.json.token;

  const cfg = await api('GET', '/config');
  ok(cfg.status === 200 && cfg.json.default_tz === 'Europe/Moscow', 'GET /config');
  const st = await api('GET', '/admin/settings', undefined, A);
  ok(st.status === 200 && /telemost\.yandex\.ru/.test(st.json.telemost_url) , 'настройки: Телемост по умолчанию');

  const sf = await api('POST', '/admin/staff', { name: 'ТЕСТ Сотрудник ' + stamp, position: 'тест', telegram_chat_id: TEST_CHAT }, A);
  ok(sf.status === 201 && sf.json.credentials && sf.json.credentials.password, 'создан сотрудник + логин/пароль');
  const staffId = sf.json.id;
  const ty = await api('POST', '/admin/event-types', { slug: 'test-' + stamp, title: 'ТЕСТ встреча', duration_min: 30, mode: 'staff', staff_ids: [staffId] }, A);
  ok(ty.status === 201 && ty.json.staff.length === 1, 'создан тип встречи');
  const slug = ty.json.slug;
  const typeId = ty.json.id;

  const sl = await api('POST', '/auth/login', { login: sf.json.credentials.login, password: sf.json.credentials.password });
  ok(sl.status === 200 && sl.json.user.role === 'staff', 'вход сотрудника');
  const S = sl.json.token;
  const weekly = {}; for (let d = 1; d <= 7; d++) weekly[d] = [{ from: '10:00', to: '12:00' }];
  const av = await api('PUT', '/staff/me/availability', { weekly, buffer_min: 10, min_notice_hours: 1 }, S);
  ok(av.status === 200 && av.json.weekly['3'].length === 1, 'расписание сохранено');
  const ex = await api('PUT', '/staff/me/exceptions', [{ date: plus(tomorrow(), 3), type: 'off' }], S);
  ok(ex.status === 200 && ex.json.length === 1, 'исключение (выходной) сохранено');
  const forbidden = await api('GET', '/admin/staff', undefined, S);
  ok(forbidden.status === 403, 'staff не имеет доступа к админке');
  const noauth = await api('GET', '/staff/me/bookings');
  ok(noauth.status === 401, 'без токена 401');

  const from = tomorrow(), to = plus(from, 6);
  const getSlots = async () => (await api('GET', `/slots?type=${slug}&from=${from}&to=${to}&tz=Europe/Moscow`)).json;
  let s0 = await getSlots();
  const day = s0.days.find((d) => d.slots.length);
  ok(s0.days.length === 7 && day && day.slots.length === 4, 'слоты: 4 в день (10:00–12:00 по 30 мин)');
  const offDay = s0.days.find((d) => d.date === plus(from, 3));
  ok(offDay && offDay.slots.length === 0, 'слоты: в день-исключение пусто');
  const first = day.slots[0];
  ok(first.local === '10:00', 'слот 10:00 МСК (' + first.local + ')');

  const payload = { type: slug, start: first.start, tz: 'Europe/Moscow', name: 'ТЕСТ Клиент', phone: '8 (999) 123-45-67', email: 'test@example.com', company: 'example.com', comment: 'ТЕСТ автотест smoke', source: 'site', utm: { utm_source: 'smoke' }, hp: '' };
  const bk = await api('POST', '/bookings', payload);
  ok(bk.status === 201 && bk.json.booking.status === 'confirmed', 'бронь создана');
  const b = bk.json.booking;
  ok(b.client.phone === '+79991234567', 'телефон нормализован');
  ok(b.meeting_url === st.json.telemost_url, 'ссылка Телемоста в брони');
  ok(b.contacts && 'telegram' in b.contacts, 'блок контактов');
  ok(b.token && b.urls.ics.includes(b.token), 'токен и ссылки');

  const s1 = await getSlots();
  const d1 = s1.days.find((d) => d.date === day.date);
  ok(!d1.slots.some((x) => x.start === first.start), 'забронированный слот исчез');
  ok(!d1.slots.some((x) => x.local === '10:30'), 'буфер 10 мин: слот 10:30 тоже недоступен');
  ok(d1.slots.some((x) => x.local === '11:00'), 'слот 11:00 доступен');

  const dbl = await api('POST', '/bookings', { ...payload, name: 'ТЕСТ Второй' });
  ok(dbl.status === 409 && dbl.json.error === 'slot_taken', 'двойная бронь отклонена (409)');
  // race: 6 parallel requests for the 11:00 slot
  const target = d1.slots.find((x) => x.local === '11:00');
  const race = await Promise.all(Array.from({ length: 6 }, (_, i) => api('POST', '/bookings', { ...payload, start: target.start, name: 'ТЕСТ Гонка ' + i, phone: '+7999000000' + i })));
  const won = race.filter((r) => r.status === 201), lost = race.filter((r) => r.status === 409);
  ok(won.length === 1 && lost.length === 5 || (won.length === 1 && race.every((r) => [201, 409, 429].includes(r.status))), `гонка: 1 успех, остальные отклонены (201:${won.length} 409:${lost.length} 429:${race.filter((r) => r.status === 429).length})`);
  // free the race slot
  if (won[0]) await api('POST', `/bookings/${won[0].json.booking.token}/cancel`, { reason: 'ТЕСТ cleanup' });

  const hp = await api('POST', '/bookings', { ...payload, start: target.start, hp: 'bot' });
  ok(hp.status === 400 && hp.json.error === 'spam', 'honeypot отклоняет');
  const badPhone = await api('POST', '/bookings', { ...payload, start: target.start, phone: '123' });
  ok(badPhone.status === 400, 'плохой телефон отклонён');
  const past = await api('POST', '/bookings', { ...payload, start: '2020-01-01T10:00:00.000Z' });
  ok(past.status === 400, 'прошедшее время отклонено');

  const g = await api('GET', '/bookings/' + b.token);
  ok(g.status === 200 && g.json.can_cancel && g.json.booking.id === b.id, 'GET /bookings/:token');
  const nf = await api('GET', '/bookings/nonexistent');
  ok(nf.status === 404, 'неверный токен: 404');

  const ics = await fetch(BASE + `/bookings/${b.token}/ics`);
  const it = await ics.text();
  ok(ics.status === 200 && /text\/calendar/.test(ics.headers.get('content-type')), 'ICS: content-type');
  ok(/^BEGIN:VCALENDAR\r\n/.test(it) && /END:VCALENDAR\r\n$/.test(it) && /BEGIN:VEVENT/.test(it) && /DTSTART:\d{8}T\d{6}Z/.test(it) && /DTEND:\d{8}T\d{6}Z/.test(it) && /UID:booking-\d+@alparta\.ru/.test(it), 'ICS: структура VCALENDAR/VEVENT');
  ok(it.includes('LOCATION:' + st.json.telemost_url) && it.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), 'ICS: LOCATION, контакты, строки <=75 байт');
  const dtstart = /DTSTART:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(it);
  ok(Date.UTC(+dtstart[1], +dtstart[2] - 1, +dtstart[3], +dtstart[4], +dtstart[5]) === Date.parse(first.start), 'ICS: DTSTART совпадает со слотом');

  // reschedule
  const newSlot = d1.slots.find((x) => x.local === '11:30');
  const rs = await api('POST', `/bookings/${b.token}/reschedule`, { start: newSlot.start, tz: 'Europe/Moscow' });
  ok(rs.status === 200 && rs.json.booking.start === newSlot.start && rs.json.booking.token === b.token, 'перенос работает');
  const s2 = await getSlots();
  const d2 = s2.days.find((d) => d.date === day.date);
  ok(d2.slots.some((x) => x.start === first.start) && !d2.slots.some((x) => x.start === newSlot.start), 'после переноса старый слот свободен, новый занят');
  const rs2 = await api('POST', `/bookings/${b.token}/reschedule`, { start: newSlot.start });
  ok(rs2.status === 409 || rs2.status === 200, 'перенос на своё же время не ломает');

  // staff cabinet
  const mine = await api('GET', '/staff/me/bookings?status=confirmed', undefined, S);
  ok(mine.status === 200 && mine.json.bookings.some((x) => x.id === b.id), 'кабинет: встреча видна сотруднику');
  const man = await api('POST', '/staff/bookings', { type: slug, start: first.start, tz: 'Europe/Moscow', name: 'ТЕСТ Ручная', phone: '+79990001122', comment: 'ТЕСТ ручная запись', source: 'manager' }, S);
  ok(man.status === 201 && man.json.booking.source === 'manager', 'ручная запись менеджером');

  // cancellation
  const cn = await api('POST', `/bookings/${b.token}/cancel`, { reason: 'ТЕСТ отмена' });
  ok(cn.status === 200 && cn.json.booking.status === 'cancelled', 'отмена клиентом');
  const cn2 = await api('POST', `/bookings/${b.token}/cancel`, {});
  ok(cn2.status === 400 && cn2.json.error === 'already_cancelled', 'повторная отмена отклонена');
  const s3 = await getSlots();
  const d3 = s3.days.find((d) => d.date === day.date);
  ok(d3.slots.some((x) => x.start === newSlot.start), 'после отмены слот вернулся');
  // cancel the manager booking too
  const cm = await api('POST', `/staff/bookings/${man.json.booking.id}/cancel`, { reason: 'ТЕСТ' }, S);
  ok(cm.status === 200, 'менеджерская отмена');

  const stats = await api('GET', '/admin/stats', undefined, A);
  ok(stats.status === 200 && typeof stats.json.upcoming === 'number', 'админ: статистика');
  const list = await api('GET', '/admin/bookings?status=cancelled&q=ТЕСТ', undefined, A);
  ok(list.status === 200 && list.json.total >= 1, 'админ: список броней');

  // Telegram: direct delivery test to chat 0 (test marker only)
  if (fs.existsSync(path.join(__dirname, '..', 'src', 'notify.js'))) {
    const { tgSend } = require('../src/notify');
    const sent = await tgSend(TEST_CHAT, '[ТЕСТ] ALPARTA Встречи: smoke-тест, доставка уведомлений работает. Сообщение можно игнорировать.');
    ok(sent === true, 'Telegram: тестовое сообщение доставлено на ' + TEST_CHAT);
  }
  await sleep(1500);

  // cleanup: deactivation (no deletion)
  await api('DELETE', '/admin/staff/' + staffId, undefined, A);
  await api('DELETE', '/admin/event-types/' + typeId, undefined, A);
  await api('POST', '/auth/logout', {}, S);

  console.log(`\n${n - fails}/${n} проверок пройдено`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
