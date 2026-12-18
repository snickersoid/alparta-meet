'use strict';
// Shared utilities: time/time zones, phone, ics, passwords.
const crypto = require('crypto');

// --- time zones ---
const dtfCache = new Map();
function dtf(tz) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    dtfCache.set(tz, f);
  }
  return f;
}
function validTz(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try { dtf(tz); return true; } catch { return false; }
}
// tz offset from UTC in minutes at the moment ms
function tzOffsetMin(ms, tz) {
  const p = {};
  for (const x of dtf(tz).formatToParts(new Date(ms))) p[x.type] = x.value;
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}
// local date YYYY-MM-DD + minutes from midnight in tz -> UTC ms
function localToUtc(dateStr, minutes, tz) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, minutes, 0);
  let off = tzOffsetMin(guess, tz);
  let t = guess - off * 60000;
  const off2 = tzOffsetMin(t, tz);
  if (off2 !== off) t = guess - off2 * 60000;
  return t;
}
function utcToLocal(ms, tz) {
  const p = {};
  for (const x of dtf(tz).formatToParts(new Date(ms))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, hh: p.hour, mm: p.minute, minutes: +p.hour * 60 + +p.minute };
}
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
// day of week 1=Mon..7=Sun for a date
function dowOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
}
function hhmmToMin(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s));
  if (!m) return null;
  const v = +m[1] * 60 + +m[2];
  if (+m[1] > 24 || +m[2] > 59 || v > 1440) return null;
  return v;
}
function minToHhmm(v) {
  return String(Math.floor(v / 60)).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0');
}
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !isNaN(Date.parse(s));

// --- phone ---
function normPhone(raw) {
  let s = String(raw || '').trim();
  const plus = s.startsWith('+');
  let d = s.replace(/\D/g, '');
  if (!d) return null;
  if (!plus) {
    if (d.length === 11 && (d[0] === '8' || d[0] === '7')) return '+7' + d.slice(1);
    if (d.length === 10 && d[0] === '9') return '+7' + d;
  }
  if (d.length >= 10 && d.length <= 15) return '+' + d;
  return null;
}

// --- passwords ---
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 32);
  return 's1$' + salt.toString('hex') + '$' + h.toString('hex');
}
function verifyPassword(pw, stored) {
  try {
    const [v, s, h] = String(stored).split('$');
    if (v !== 's1') return false;
    const calc = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 32);
    return crypto.timingSafeEqual(calc, Buffer.from(h, 'hex'));
  } catch { return false; }
}
const ALPHA = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function genPassword(n = 14) {
  let o = '';
  const b = crypto.randomBytes(n);
  for (let i = 0; i < n; i++) o += ALPHA[b[i] % ALPHA.length];
  return o;
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const randToken = (n = 24) => crypto.randomBytes(n).toString('base64url');

const TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
function slugify(s) {
  return String(s || '').toLowerCase().split('').map((c) => (TR[c] !== undefined ? TR[c] : c)).join('')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// --- ICS ---
function icsEscape(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}
function fold(line) {
  const buf = Buffer.from(line, 'utf8');
  if (buf.length <= 75) return line;
  const out = [];
  let cur = '';
  let curLen = 0;
  let limit = 75;
  for (const ch of line) {
    const l = Buffer.byteLength(ch);
    if (curLen + l > limit) { out.push(cur); cur = ' '; curLen = 1; limit = 75; }
    cur += ch; curLen += l;
  }
  out.push(cur);
  return out.join('\r\n');
}
const icsDt = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
function makeIcs(b) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ALPARTA//Meet//RU', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:booking-${b.id}@alparta.ru`,
    `DTSTAMP:${icsDt(Date.now())}`,
    `DTSTART:${icsDt(b.start_ts)}`,
    `DTEND:${icsDt(b.end_ts)}`,
    `SUMMARY:${icsEscape(b.type_title + ' - ALPARTA')}`,
    `DESCRIPTION:${icsEscape('Звонок в Яндекс Телемосте' + (b.meeting_url ? ': ' + b.meeting_url : '') + (b.staff_names && b.staff_names.length > 1 ? '\nПроведут: ' + (b.staff_names.length > 1 ? b.staff_names.slice(0, -1).join(', ') + ' и ' + b.staff_names[b.staff_names.length - 1] : '') : b.staff_name ? '\nВедёт: ' + b.staff_name : '') + (b.contacts && b.contacts.telegram ? '\nTelegram: ' + b.contacts.telegram + ' (' + b.contacts.telegram_url + ')' : '') + (b.contacts && b.contacts.email ? '\nПочта: ' + b.contacts.email : ''))}`,
  ];
  if (b.meeting_url) { lines.push(`LOCATION:${icsEscape(b.meeting_url)}`); lines.push(`URL:${b.meeting_url}`); }
  lines.push(`STATUS:${b.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED'}`);
  lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Звонок ALPARTA через 1 час', 'TRIGGER:-PT1H', 'END:VALARM');
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

module.exports = {
  validTz, tzOffsetMin, localToUtc, utcToLocal, addDays, dowOf, hhmmToMin, minToHhmm, isDate,
  normPhone, hashPassword, verifyPassword, genPassword, sha, randToken, slugify, makeIcs,
};
