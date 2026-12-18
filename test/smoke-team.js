'use strict';
// Smoke test "meeting team" (v1.2). Run: node test/smoke-team.js  (BASE=https://meet.alparta.ru/api by default)
// Creates test staff (required member A, partners P1/P2) and an event type with mode=team, deactivates everything at the end (no deletion).
// Telegram notifications go only to chat 0 marked ТЕСТ (client names contain "ТЕСТ", the test marker).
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
const plus = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 86400000).toISOString().slice(0, 10);
const tomorrow = () => plus(new Date().toISOString().slice(0, 10), 1);

(async () => {
  const stamp = Date.now().toString(36);
  console.log('BASE', BASE);
  const creds = Object.fromEntries(fs.readFileSync(ADMIN_FILE, 'utf8').split('\n').map((l) => l.split(': ')).filter((x) => x.length === 2));
  const adm = await api('POST', '/auth/login', { login: creds['login'], password: creds['password'] });
  ok(adm.status === 200 && adm.json.token, 'вход admin');
  const A = adm.json.token;
  const mk = async (name) => { const r = await api('POST', '/admin/staff', { name: `ТЕСТ ${name} ${stamp}`, position: 'тест', telegram_chat_id: TEST_CHAT }, A); if (r.status !== 201) throw new Error('staff ' + r.text); return r.json; };
  const alex = await mk('Lead'), p1 = await mk('Partner1'), p2 = await mk('Partner2');
  const solo = await api('POST', '/admin/event-types', { slug: 'tsolo-' + stamp, title: 'ТЕСТ solo', duration_min: 30, mode: 'staff', staff_ids: [p1.id] }, A);
  ok(solo.status === 201, 'создан вспомогательный тип (только Partner1)');
  const team = await api('POST', '/admin/event-types', { slug: 'tteam-' + stamp, title: 'ТЕСТ команда', duration_min: 30, mode: 'team',
    rule: { groups: [{ name: 'обязательные', staff_ids: [alex.id], min: 1 }, { name: 'партнёры', staff_ids: [p1.id, p2.id], min: 1 }] } }, A);
  ok(team.status === 201 && team.json.mode === 'team' && team.json.rule.groups.length === 2 && team.json.rule.groups[1].min === 1, 'создан тип встречи mode=team с правилом из 2 групп');
  const slug = team.json.slug;
  const badRule = await api('POST', '/admin/event-types', { slug: 'tbad-' + stamp, title: 'ТЕСТ плохое', mode: 'team', rule: { groups: [{ name: 'x', staff_ids: [alex.id], min: 2 }] } }, A);
  ok(badRule.status === 400, 'правило с min больше числа сотрудников отклоняется');
  const pub = await api('GET', '/event-types');
  const pt = (pub.json || []).find((t) => t.slug === slug);
  ok(pt && pt.mode === 'team' && pt.staff.length === 3 && pt.rule.groups.length === 2, 'публичный список: тип team с составом');

  const weekly = {}; for (let d = 1; d <= 7; d++) weekly[d] = [{ from: '10:00', to: '12:00' }];
  const setAv = (s, w) => api('PUT', `/staff/${s.id}/availability`, { weekly: w, buffer_min: 10, min_notice_hours: 1 }, A);
  const none = {}; for (let d = 1; d <= 7; d++) none[d] = [];
  const from = tomorrow(), to = plus(from, 6);
  const getSlots = async () => (await api('GET', `/slots?type=${slug}&from=${from}&to=${to}&tz=Europe/Moscow`)).json;
  const total = (s) => s.days.reduce((a, d) => a + d.slots.length, 0);
  const slotsOf = (s, date) => s.days.find((d) => d.date === date).slots;

  // (a) only the required member is free - no slot
  await setAv(alex, weekly); await setAv(p1, none); await setAv(p2, none);
  let s0 = await getSlots();
  ok(total(s0) === 0, '(а) свободен только Lead: слотов нет');
  // partner only, without the required member - no slot either
  await setAv(alex, none); await setAv(p1, weekly);
  s0 = await getSlots();
  ok(total(s0) === 0, '(а2) свободен только Partner1 без Lead: слотов нет');
  await setAv(alex, weekly);

  // (b) required member + partner 1 - slot exists, the booking assigns both
  s0 = await getSlots();
  ok(total(s0) === 28, '(б) Lead + Partner1 свободны: слоты есть (' + total(s0) + ' из 28)');
  const date = s0.days.find((d) => d.slots.length).date;
  const t1 = slotsOf(s0, date).find((x) => x.local === '10:00');
  const payload = { type: slug, start: t1.start, tz: 'Europe/Moscow', name: 'ТЕСТ Клиент 1', phone: '+79990010001', email: '', comment: 'ТЕСТ автотест team', source: 'site', hp: '' };
  const b1 = await api('POST', '/bookings', payload);
  ok(b1.status === 201, '(б) бронь создана');
  const bk1 = b1.json.booking;
  const ids1 = bk1.participants.map((p) => p.id).sort();
  ok(ids1.length === 2 && ids1.includes(alex.id) && ids1.includes(p1.id), '(б) назначены оба: Lead и Partner1');
  ok(/ и /.test(bk1.hosts) && bk1.hosts.includes('Lead') && bk1.hosts.includes('Partner1'), '(б) hosts: «' + bk1.hosts + '»');
  ok(bk1.staff.id === alex.id, '(б) основной (staff) — обязательный участник');

  const ics = await (await fetch(BASE + `/bookings/${bk1.token}/ics`)).text();
  ok(/Проведут: ТЕСТ Lead [^\\]+ и ТЕСТ Partner1/.test(ics.replace(/\r\n /g, '')), '(б) .ics: «Проведут: … и …»');

  // cabinet: the meeting is visible to both participants and hidden from non-participants
  const login = async (s) => (await api('POST', '/auth/login', { login: s.credentials.login, password: s.credentials.password })).json.token;
  const [TA, T1, T2] = [await login(alex), await login(p1), await login(p2)];
  const has = async (T, id) => (await api('GET', '/staff/me/bookings?status=confirmed', undefined, T)).json.bookings.some((x) => x.id === id);
  ok(await has(TA, bk1.id) && await has(T1, bk1.id) && !(await has(T2, bk1.id)), 'кабинет: «Мои встречи» у обоих участников, у постороннего нет');

  await setAv(p2, weekly); // partner 2 starts accepting too
  // the slot is gone for everyone (required member is busy)
  let s1 = await getSlots();
  ok(!slotsOf(s1, date).some((x) => x.start === t1.start), '(в) занятое время исчезло из слотов');
  ok(!slotsOf(s1, date).some((x) => x.local === '10:30'), '(в) буфер: 10:30 тоже недоступен');

  // (c) 11:00: partner 1 is busy with another meeting -> partner 2
  const t2 = slotsOf(s1, date).find((x) => x.local === '11:00');
  const sol = await api('POST', '/staff/bookings', { type: solo.json.slug, start: t2.start, tz: 'Europe/Moscow', name: 'ТЕСТ Partner1 занят', phone: '+79990010002', comment: 'ТЕСТ', source: 'manager', staff: p1.id, skip_checks: true }, A);
  ok(sol.status === 201, '(в) у Partner1 в 11:00 стоит другая встреча');
  s1 = await getSlots();
  ok(slotsOf(s1, date).some((x) => x.start === t2.start), '(в) слот 11:00 есть, т.к. свободен Partner2');
  const b2 = await api('POST', '/bookings', { ...payload, start: t2.start, name: 'ТЕСТ Клиент 2', phone: '+79990010003' });
  const ids2 = b2.status === 201 ? b2.json.booking.participants.map((p) => p.id).sort() : [];
  ok(b2.status === 201 && ids2.includes(alex.id) && ids2.includes(p2.id) && !ids2.includes(p1.id), '(в) другому клиенту назначены Lead + Partner2');

  // least-loaded choice: both partners are free (no 12:00 - take another day)
  const date2 = s1.days.find((d) => d.date !== date && d.slots.length).date;
  const t3 = slotsOf(s1, date2)[0];
  const b3 = await api('POST', '/bookings', { ...payload, start: t3.start, name: 'ТЕСТ Клиент 3', phone: '+79990010004' });
  // partner 1 has future meetings: solo(1)+bk1(1)=2, partner 2: b2=1 -> partner 2 is chosen
  ok(b3.status === 201 && b3.json.booking.participants.some((p) => p.id === p2.id), '«наименее загруженный»: назначен Partner2 (у Partner1 2 встречи, у Partner2 1)');

  // (d) double booking
  const dbl = await api('POST', '/bookings', { ...payload, name: 'ТЕСТ Второй' });
  ok(dbl.status === 409 && dbl.json.error === 'slot_taken', '(г) двойная бронь на то же время отклонена (409)');
  const t4 = slotsOf(await getSlots(), date2).find((x) => x.local === '11:00');
  const race = await Promise.all(Array.from({ length: 5 }, (_, i) => api('POST', '/bookings', { ...payload, start: t4.start, name: 'ТЕСТ Гонка ' + i, phone: '+7999002000' + i })));
  const won = race.filter((r) => r.status === 201);
  ok(won.length === 1 && race.every((r) => [201, 409, 429].includes(r.status)), `(г) гонка: ровно 1 успех (201:${won.length} 409:${race.filter((r) => r.status === 409).length} 429:${race.filter((r) => r.status === 429).length})`);
  // a participant's meetings do not overlap: manual booking on a busy time is rejected
  const man = await api('POST', '/staff/bookings', { type: slug, start: t1.start, tz: 'Europe/Moscow', name: 'ТЕСТ Ручная', phone: '+79990010005', comment: 'ТЕСТ', source: 'manager', staff: alex.id }, A);
  ok(man.status === 409, '(г) ручная запись на занятое Lead время отклонена');
  if (won[0]) await api('POST', `/bookings/${won[0].json.booking.token}/cancel`, { reason: 'ТЕСТ cleanup' });

  // reschedule: partner is selected again
  const rsSlot = slotsOf(await getSlots(), date2).find((x) => x.local === '10:00') || slotsOf(await getSlots(), date2)[1];
  const rs = await api('POST', `/bookings/${bk1.token}/reschedule`, { start: rsSlot.start, tz: 'Europe/Moscow' });
  ok(rs.status === 200 && rs.json.booking.participants.length === 2 && rs.json.booking.participants.some((p) => p.id === alex.id), 'перенос: состав из двух участников сохранён');
  const sAfter = await getSlots();
  ok(slotsOf(sAfter, date).some((x) => x.start === t1.start), 'перенос: старое время освободилось у обоих');
  ok(!slotsOf(sAfter, date2).some((x) => x.start === rsSlot.start), 'перенос: новое время занято');

  // (e) cancellation frees both
  const cancelTok = rs.json.booking.token;
  const parts = rs.json.booking.participants.map((p) => p.id);
  const cn = await api('POST', `/bookings/${cancelTok}/cancel`, { reason: 'ТЕСТ отмена' });
  ok(cn.status === 200 && cn.json.booking.status === 'cancelled', '(д) отмена клиентом');
  const sC = await getSlots();
  ok(slotsOf(sC, date2).some((x) => x.start === rsSlot.start), '(д) слот вернулся после отмены');
  ok(!(await has(TA, bk1.id)) && !(await has(T1, bk1.id)) && !(await has(T2, bk1.id)), '(д) у участников встреча пропала из активных');
  // after cancellation the same time can be booked again - proof that both participants were freed
  const again = await api('POST', '/bookings', { ...payload, start: rsSlot.start, name: 'ТЕСТ Повтор', phone: '+79990010006' });
  ok(again.status === 201 && again.json.booking.participants.length === 2, '(д) то же время снова забронировано двумя участниками (оба были свободны)');
  const parts2 = again.status === 201 ? again.json.booking.participants.map((p) => p.id) : [];
  ok(parts.length === 2 && parts2.includes(alex.id), '(д) состав повторной брони корректен');

  // old modes are not broken: staff (solo) type works as before
  const ss = await api('GET', `/slots?type=${solo.json.slug}&from=${from}&to=${to}&tz=Europe/Moscow`);
  ok(ss.status === 200 && ss.json.days.length === 7, 'режим staff по-прежнему работает');

  // cleanup: cancel test bookings, deactivate staff and types (no deletion)
  const all = await api('GET', '/admin/bookings?status=confirmed&q=' + encodeURIComponent('ТЕСТ'), undefined, A);
  for (const b of (all.json.bookings || [])) if (/ТЕСТ/.test(b.client.name) && b.participants.some((p) => [alex.id, p1.id, p2.id].includes(p.id))) await api('POST', `/staff/bookings/${b.id}/cancel`, { reason: 'ТЕСТ cleanup' }, A);
  await sleep(1500);
  for (const s of [alex, p1, p2]) await api('DELETE', '/admin/staff/' + s.id, undefined, A);
  for (const t of [solo.json, team.json]) await api('DELETE', '/admin/event-types/' + t.id, undefined, A);
  for (const T of [TA, T1, T2]) await api('POST', '/auth/logout', {}, T);

  console.log(`\n${n - fails}/${n} проверок пройдено`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
