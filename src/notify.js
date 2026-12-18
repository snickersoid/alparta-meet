'use strict';
// Notifications: Telegram (staff/owner), client email (hook), reminders.
const fs = require('fs');
const core = require('./core');
const L = require('./lib');

function token() {
  if (process.env.TG_TOKEN) return process.env.TG_TOKEN.trim();
  const f = process.env.TG_TOKEN_FILE;
  if (f) {
    try {
      const t = fs.readFileSync(f, 'utf8');
      const key = process.env.TG_TOKEN_KEY;
      if (key) { const m = new RegExp('^' + key + '=(.*)$', 'm').exec(t); if (m) return m[1].replace(/["'\s]/g, ''); }
      else return t.trim();
    } catch { /* */ }
  }
  return '';
}
const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function tgSend(chatId, text) {
  const t = token();
  if (!t || !chatId) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${t}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: String(chatId), text, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10000),
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) log('tg send fail', chatId, j.error_code, j.description);
    return !!j.ok;
  } catch (e) { log('tg send error', chatId, e.message); return false; }
}

function fmtWhen(b, tz = 'Europe/Moscow') {
  const loc = L.utcToLocal(Date.parse(b.start), tz);
  const [y, m, d] = loc.date.split('-');
  return `${d}.${m}.${y} ${loc.hh}:${loc.mm} (${tz === 'Europe/Moscow' ? 'МСК' : tz})`;
}
function isTest(b) { return /ТЕСТ/i.test(b.client.name + ' ' + b.client.comment); }

function textFor(kind, b, extra = {}) {
  const head = {
    new: 'Новая встреча', cancelled: 'Встреча отменена', rescheduled: 'Встреча перенесена',
    rem24: 'Напоминание: встреча завтра', rem1: 'Напоминание: встреча через час',
  }[kind];
  const c = b.client;
  const lines = [`${isTest(b) ? '[ТЕСТ] ' : ''}<b>${head}</b>`, `${esc(b.type.title)} (${b.type.duration_min} мин)`, `Когда: ${esc(fmtWhen(b))}`];
  if (kind === 'rescheduled' && extra.oldStart) lines.push(`Было: ${esc(fmtWhen({ start: extra.oldStart }))}`);
  lines.push(`Клиент: ${esc(c.name)}, ${esc(c.phone)}`);
  if (c.email) lines.push(`Email: ${esc(c.email)}`);
  if (c.company) lines.push(`Компания/сайт: ${esc(c.company)}`);
  if (c.comment) lines.push(`Комментарий: ${esc(c.comment)}`);
  if (b.participants && b.participants.length > 1) lines.push(`Проведут: ${esc(b.hosts)}`);
  else if (b.staff) lines.push(`Ведёт: ${esc(b.staff.name)}`);
  for (const x of core.contactsText(b.contacts)) lines.push(esc(x));
  lines.push(`Источник: ${esc(b.source)}`);
  if (kind === 'cancelled' && b.cancel_reason) lines.push(`Причина: ${esc(b.cancel_reason)}`);
  return lines.join('\n');
}

// email hook: enabled by the variables SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS/SMTP_FROM (see .env.example)
let mailer = null;
function getMailer() {
  if (mailer !== null) return mailer;
  if (!process.env.SMTP_HOST) { mailer = false; return mailer; }
  try {
    mailer = require('nodemailer').createTransport({
      host: process.env.SMTP_HOST, port: +(process.env.SMTP_PORT || 465), secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "1" : (process.env.SMTP_PORT || "465") === "465",
      tls: process.env.SMTP_TLS_SERVERNAME ? { servername: process.env.SMTP_TLS_SERVERNAME } : undefined,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  } catch { mailer = false; }
  return mailer;
}
async function sendClientEmail(kind, b, row) {
  const to = b.client.email;
  const m = getMailer();
  if (!to || !m) return false;
  const subj = { new: 'Вы записаны на звонок ALPARTA', cancelled: 'Встреча ALPARTA отменена', rescheduled: 'Встреча ALPARTA перенесена', crem24: 'Напоминание: завтра звонок ALPARTA' }[kind];
  const origin = (process.env.PUBLIC_ORIGIN || '').replace(/\/$/, '');
  const body = [`Здравствуйте, ${b.client.name}!`, '', `${b.type.title}`, `Когда: ${fmtWhen(b, b.tz)}`, b.participants && b.participants.length ? `${b.participants.length > 1 ? 'Проведут' : 'Проведёт'}: ${b.hosts}` : '',
    ...core.contactsText(b.contacts), '',
    `Отменить или перенести: ${origin}/b/${row.token}`, '', 'ALPARTA'].filter((x) => x !== '').join('\n');
  const attachments = kind === 'cancelled' ? [] : [{ filename: 'alparta-meeting.ics', content: L.makeIcs(core.icsData(row)), contentType: 'text/calendar; charset=utf-8; method=PUBLISH' }];
  try {
    await m.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, replyTo: (core.getSettings().contact_email || undefined), to, subject: subj, text: body, attachments });
    return true;
  } catch (e) { log('mail error', e.message); return false; }
}

// kind: new | cancelled | rescheduled
async function notifyBooking(kind, row, extra = {}) {
  try {
    const b = core.bookingFull(row);
    const text = textFor(kind, b, extra);
    const st = core.getSettings();
    const sent = new Set();
    // all meeting participants
    const people = core.participantsOf(row.id);
    if (!people.length) people.push(core.getStaff(row.staff_id));
    for (const p of people) {
      if (p && p.telegram_chat_id && !sent.has(String(p.telegram_chat_id))) { sent.add(String(p.telegram_chat_id)); await tgSend(p.telegram_chat_id, text); }
    }
    if (st.notify_owner && st.owner_chat_id && !sent.has(String(st.owner_chat_id))) await tgSend(st.owner_chat_id, text);
    // reschedule: members of the previous team who are no longer on the meeting
    const nowIds = new Set(people.map((p) => p.id));
    for (const oid of new Set([...(extra.oldStaffIds || []), ...(extra.oldStaffId ? [extra.oldStaffId] : [])])) {
      if (nowIds.has(oid)) continue;
      const os = core.getStaff(oid);
      if (os && os.telegram_chat_id && !sent.has(String(os.telegram_chat_id))) { sent.add(String(os.telegram_chat_id)); await tgSend(os.telegram_chat_id, `${isTest(b) ? '[ТЕСТ] ' : ''}Встреча #${row.id} перенесена, вы больше не участвуете (подобран другой состав).`); }
    }
    if (!extra.noClientEmail) await sendClientEmail(kind, b, row);
  } catch (e) { log('notify error', e.message); }
}

// reminders: staff 24 h and 1 h before, client (email) 24 h before
async function remindersTick() {
  try {
    const st = core.getSettings();
    if (!st.reminders) return;
    const now = Date.now();
    const rows = core.db.prepare("SELECT * FROM bookings WHERE status='confirmed' AND start_ts>? AND start_ts<=? AND (rem24=0 OR rem1=0 OR crem24=0)").all(now, now + 24 * 3600000);
    for (const row of rows) {
      const left = row.start_ts - now;
      const b = core.bookingFull(row);
      const people = core.participantsOf(row.id);
      if (!people.length) people.push(core.getStaff(row.staff_id));
      const toAll = async (kind) => {
        const seen = new Set();
        for (const p of people) if (p && p.telegram_chat_id && !seen.has(String(p.telegram_chat_id))) { seen.add(String(p.telegram_chat_id)); await tgSend(p.telegram_chat_id, textFor(kind, b)); }
      };
      if (!row.rem1 && left <= 3600000) {
        core.db.prepare('UPDATE bookings SET rem1=1, rem24=1 WHERE id=?').run(row.id);
        await toAll('rem1');
      } else if (!row.rem24 && left > 3600000) {
        core.db.prepare('UPDATE bookings SET rem24=1 WHERE id=?').run(row.id);
        await toAll('rem24');
      }
      if (!row.crem24) {
        core.db.prepare('UPDATE bookings SET crem24=1 WHERE id=?').run(row.id);
        if (left > 3600000) await sendClientEmail('crem24', b, row);
      }
    }
  } catch (e) { log('reminders error', e.message); }
}

module.exports = { notifyBooking, remindersTick, tgSend, log };
