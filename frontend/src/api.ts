const BASE = (window as any).__API_BASE__ || '';
export const tok = {
  get: () => { try { return localStorage.getItem('am-token') || ''; } catch { return ''; } },
  set: (t: string) => { try { t ? localStorage.setItem('am-token', t) : localStorage.removeItem('am-token'); } catch {} },
};
export class ApiError extends Error { code: string; status: number; constructor(m: string, code: string, status: number) { super(m); this.code = code; this.status = status; } }
export async function api<T = any>(method: string, path: string, body?: any, auth = false): Promise<T> {
  const h: Record<string, string> = {};
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (auth && tok.get()) h.Authorization = 'Bearer ' + tok.get();
  let r: Response;
  try { r = await fetch(BASE + '/api' + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined }); }
  catch { throw new ApiError('Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.', 'network', 0); }
  let j: any = null; try { j = await r.json(); } catch {}
  if (!r.ok) {
    if (r.status === 401 && auth) tok.set('');
    throw new ApiError(j?.message || 'Что-то пошло не так. Попробуйте ещё раз.', j?.error || 'error', r.status);
  }
  return j as T;
}
export const get = <T = any>(p: string, auth = false) => api<T>('GET', p, undefined, auth);
export const post = <T = any>(p: string, b: any, auth = false) => api<T>('POST', p, b, auth);
export const put = <T = any>(p: string, b: any) => api<T>('PUT', p, b, true);
export const del = <T = any>(p: string) => api<T>('DELETE', p, undefined, true);

export const TZS = ['Europe/Kaliningrad','Europe/Moscow','Europe/Samara','Asia/Yekaterinburg','Asia/Omsk','Asia/Krasnoyarsk','Asia/Irkutsk','Asia/Yakutsk','Asia/Vladivostok','Asia/Magadan','Asia/Kamchatka','Europe/Minsk','Asia/Almaty','Asia/Tbilisi','Asia/Yerevan','Asia/Baku','Asia/Dubai','Europe/Kyiv','Europe/Berlin','Europe/London','America/New_York'];
export const TZ_NAMES: Record<string, string> = {'Europe/Kaliningrad':'Калининград','Europe/Moscow':'Москва','Europe/Samara':'Самара','Asia/Yekaterinburg':'Екатеринбург','Asia/Omsk':'Омск','Asia/Krasnoyarsk':'Красноярск','Asia/Irkutsk':'Иркутск','Asia/Yakutsk':'Якутск','Asia/Vladivostok':'Владивосток','Asia/Magadan':'Магадан','Asia/Kamchatka':'Камчатка','Europe/Minsk':'Минск','Asia/Almaty':'Алматы','Asia/Tbilisi':'Тбилиси','Asia/Yerevan':'Ереван','Asia/Baku':'Баку','Asia/Dubai':'Дубай','Europe/Kyiv':'Киев','Europe/Berlin':'Берлин','Europe/London':'Лондон','America/New_York':'Нью-Йорк'};
export const detectTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow'; } catch { return 'Europe/Moscow'; } };
export const tzLabel = (tz: string) => TZ_NAMES[tz] || tz;
const f = (o: Intl.DateTimeFormatOptions, tz: string) => new Intl.DateTimeFormat('ru-RU', { ...o, timeZone: tz });
export const fmtDate = (iso: string, tz: string) => f({ weekday: 'long', day: 'numeric', month: 'long' }, tz).format(new Date(iso));
export const fmtDateShort = (iso: string, tz: string) => f({ day: '2-digit', month: '2-digit', year: 'numeric' }, tz).format(new Date(iso));
export const fmtTime = (iso: string, tz: string) => f({ hour: '2-digit', minute: '2-digit' }, tz).format(new Date(iso));
export const fmtDT = (iso: string, tz: string) => fmtDate(iso, tz) + ', ' + fmtTime(iso, tz);
export const ymd = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
export function maskPhone(v: string) {
  let d = v.replace(/\D/g, '');
  if (d.startsWith('8') || d.startsWith('7')) d = d.slice(1);
  d = d.slice(0, 10);
  let o = '+7';
  if (d.length) o += ' (' + d.slice(0, 3);
  if (d.length >= 3) o += ')';
  if (d.length > 3) o += ' ' + d.slice(3, 6);
  if (d.length > 6) o += '-' + d.slice(6, 8);
  if (d.length > 8) o += '-' + d.slice(8, 10);
  return o;
}
export const phoneOk = (v: string) => v.replace(/\D/g, '').length === 11;
