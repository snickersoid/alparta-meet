import { useEffect, useMemo, useState } from 'preact/hooks';
import { get, post, ApiError, TZS, tzLabel, detectTz, fmtDate, fmtTime, fmtDT, ymd, maskPhone, phoneOk } from './api';
import { Ava, Spinner } from './common';

export function TzPicker({ tz, setTz }: { tz: string; setTz: (t: string) => void }) {
  const list = TZS.includes(tz) ? TZS : [tz, ...TZS];
  return <div class="tz">
    <span>Время указано в поясе:</span>
    <select aria-label="Часовой пояс" value={tz} onChange={(e) => setTz((e.target as HTMLSelectElement).value)}>
      {list.map((z) => <option value={z}>{tzLabel(z)}</option>)}
    </select>
  </div>;
}

function Calendar({ days, sel, onSel, tz }: { days: Record<string, any[]>; sel: string; onSel: (d: string) => void; tz: string }) {
  const first = Object.keys(days).filter((d) => days[d].length).sort()[0];
  const [m, setM] = useState(() => { const b = first ? new Date(first + 'T12:00:00') : new Date(); return new Date(b.getFullYear(), b.getMonth(), 1); });
  useEffect(() => { if (first && !sel) setM(new Date(new Date(first + 'T12:00:00').getFullYear(), new Date(first + 'T12:00:00').getMonth(), 1)); }, [first]);
  const todayS = ymd(new Date());
  const lead = (new Date(m.getFullYear(), m.getMonth(), 1).getDay() + 6) % 7;
  const n = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
  const cells: any[] = [];
  for (let i = 0; i < lead; i++) cells.push(<span />);
  for (let d = 1; d <= n; d++) {
    const s = ymd(new Date(m.getFullYear(), m.getMonth(), d));
    const has = (days[s] || []).length > 0;
    cells.push(<button type="button" class={'day' + (has ? ' has' : '') + (s === sel ? ' sel' : '') + (s === todayS ? ' today' : '')} disabled={!has}
      aria-label={`${d} ${m.toLocaleString('ru-RU', { month: 'long' })}${has ? ', есть время' : ', нет времени'}`} aria-pressed={s === sel} onClick={() => onSel(s)}>{d}</button>);
  }
  const keys = Object.keys(days).sort();
  const lastM = keys.length ? new Date(keys[keys.length - 1] + 'T12:00:00') : new Date();
  const canPrev = m > new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const canNext = m < new Date(lastM.getFullYear(), lastM.getMonth(), 1);
  return <div>
    <div class="cal-h">
      <button class="icon" aria-label="Предыдущий месяц" disabled={!canPrev} onClick={() => setM(new Date(m.getFullYear(), m.getMonth() - 1, 1))}>‹</button>
      <span aria-live="polite">{m.toLocaleString('ru-RU', { month: 'long', year: 'numeric' })}</span>
      <button class="icon" aria-label="Следующий месяц" disabled={!canNext} onClick={() => setM(new Date(m.getFullYear(), m.getMonth() + 1, 1))}>›</button>
    </div>
    <div class="cal">{['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((x) => <div class="dw">{x}</div>)}{cells}</div>
  </div>;
}

export function Slots({ type, tz, setTz, onPick, staffId, initialDate }: { type: any; tz: string; setTz: (t: string) => void; onPick: (slot: any) => void; staffId?: number; initialDate?: string }) {
  const [days, setDays] = useState<Record<string, any[]> | null>(null);
  const [err, setErr] = useState('');
  const [sel, setSel] = useState('');
  const load = () => {
    setDays(null); setErr('');
    loadCfg().then((c) => {
      const from = new Date(); const to = new Date(); to.setDate(to.getDate() + Math.min(Math.max(c?.horizon_days || 14, 1), 31));
      return get(`/slots?type=${type.id}&from=${ymd(from)}&to=${ymd(to)}&tz=${encodeURIComponent(tz)}${staffId ? '&staff=' + staffId : ''}`); })
      .then((r) => { const o: Record<string, any[]> = {}; for (const d of r.days) o[d.date] = d.slots; setDays(o); setSel(''); })
      .catch((e) => setErr(e.message));
  };
  useEffect(load, [type.id, tz, staffId]);
  useEffect(() => { (window as any).__reloadSlots = load; return () => { (window as any).__reloadSlots = null; }; });
  const firstDay = useMemo(() => days ? Object.keys(days).filter((d) => days[d].length).sort()[0] : '', [days]);
  const cur = sel || firstDay;
  if (err) return <div><p class="err" role="alert">{err}</p><button class="btn sec" onClick={load}>Попробовать снова</button></div>;
  if (!days) return <Spinner />;
  const any = Object.values(days).some((a) => a.length);
  return <div>
    <TzPicker tz={tz} setTz={setTz} />
    {!any ? <div class="card center"><img src="/img/empty.webp" alt="" width="280" height="187" style="max-width:70%;height:auto" /><p><b>Свободного времени пока нет.</b></p><p class="muted">Загляните чуть позже или напишите нам — подберём время вручную.</p></div> :
      <div class="split">
        <Calendar days={days} sel={cur} onSel={setSel} tz={tz} />
        <div>
          <h3>{cur ? fmtDate(days[cur][0].start, tz) : 'Выберите день'}</h3>
          {!cur && <p class="muted sm">Дни со свободным временем подсвечены.</p>}
          <div class="times" role="list">{cur && days[cur].map((s: any) => <button class="time" role="listitem" onClick={() => onPick(s)}>{fmtTime(s.start, tz)}</button>)}</div>
        </div>
      </div>}
  </div>;
}

export function Summary({ type, slot, tz, staff }: any) {
  return <div class="sum">
    {staff ? <Ava s={staff} /> : null}
    <div><b>{type?.title}</b><div class="sm">{fmtDT(slot.start, tz)} · {type?.duration_min} мин</div>
      {staff && <div class="sm muted">{staff.name}{staff.position ? ', ' + staff.position : ''}</div>}</div>
  </div>;
}

export function ClientForm({ type, slot, tz, source, onDone, onBack, submit, defaults, skipChecks }: any) {
  const [v, setV] = useState<any>(defaults || { name: '', phone: '', email: '', company: '', comment: '' });
  const [consent, setConsent] = useState(!!skipChecks);
  const [hp, setHp] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [fe, setFe] = useState<Record<string, string>>({});
  const set = (k: string) => (e: any) => { setFe((f) => ({ ...f, [k]: '' })); setV({ ...v, [k]: k === 'phone' ? maskPhone(e.target.value) : e.target.value }); };
  const send = async (e: Event) => {
    e.preventDefault();
    const x: Record<string, string> = {};
    if (v.name.trim().length < 2) x.name = 'Как к вам обращаться?';
    if (!phoneOk(v.phone)) x.phone = 'Введите телефон полностью: +7 и 10 цифр';
    if (v.email && !/^\S+@\S+\.\S+$/.test(v.email)) x.email = 'Проверьте адрес почты';
    if (!consent) x.consent = 'Нужно согласие на обработку данных';
    setFe(x); if (Object.keys(x).length) return;
    setBusy(true); setErr('');
    try {
      const q = new URLSearchParams(location.search); const utm: any = {};
      ['utm_source', 'utm_medium', 'utm_campaign'].forEach((k) => { if (q.get(k)) utm[k] = q.get(k); });
      if (document.referrer) utm.ref = document.referrer;
      const r = await submit({ type: type.slug || type.id, start: slot.start, tz, name: v.name.trim(), phone: v.phone, email: v.email || undefined, company: v.company || undefined, comment: v.comment || undefined, source, utm, hp });
      onDone(r.booking);
    } catch (ex) {
      const e2 = ex as ApiError;
      if (e2.code === 'slot_taken') { setErr('Это время только что заняли. Выберите другое — мы обновили список.'); setTimeout(onBack, 1800); }
      else setErr(e2.message);
    } finally { setBusy(false); }
  };
  return <form onSubmit={send} noValidate>
    <button type="button" class="back" onClick={onBack}>← Выбрать другое время</button>
    <Summary type={type} slot={slot} tz={tz} staff={slot.staff} />
    <label for="f-name">Имя *</label>
    <input id="f-name" autocomplete="name" value={v.name} onInput={set('name')} class={fe.name ? 'field-err' : ''} aria-invalid={!!fe.name} />
    {fe.name && <div class="err">{fe.name}</div>}
    <label for="f-phone">Телефон *</label>
    <input id="f-phone" type="tel" inputMode="tel" autocomplete="tel" placeholder="+7 (___) ___-__-__" value={v.phone} onInput={set('phone')} class={fe.phone ? 'field-err' : ''} aria-invalid={!!fe.phone} />
    {fe.phone && <div class="err">{fe.phone}</div>}
    <label for="f-email">Почта <span class="muted">(пришлём напоминание)</span></label>
    <input id="f-email" type="email" autocomplete="email" value={v.email} onInput={set('email')} class={fe.email ? 'field-err' : ''} />
    {fe.email && <div class="err">{fe.email}</div>}
    <label for="f-co">Компания или сайт</label>
    <input id="f-co" autocomplete="organization" value={v.company} onInput={set('company')} />
    <label for="f-cm">О чём хотите поговорить</label>
    <textarea id="f-cm" value={v.comment} onInput={set('comment')} />
    <div class="hp" aria-hidden="true"><input name="hp" tabIndex={-1} autocomplete="off" value={hp} onInput={(e: any) => setHp(e.target.value)} /></div>
    {!skipChecks && <><label class="chk"><input type="checkbox" checked={consent} onChange={(e: any) => { setConsent(e.target.checked); setFe((f) => ({ ...f, consent: '' })); }} />
      <span>Согласен на обработку персональных данных для организации звонка</span></label>
      {fe.consent && <div class="err">{fe.consent}</div>}</>}
    {err && <div class="err" role="alert">{err}</div>}
    <button class="btn block" style="margin-top:14px" disabled={busy}>{busy ? 'Записываем…' : 'Записаться'}</button>
  </form>;
}

let cfgP: Promise<any> | null = null;
export const loadCfg = () => cfgP || (cfgP = get('/config').catch(() => ({})));
export function Done({ b, tz, onManage, title }: { b: any; tz: string; onManage?: boolean; title?: string }) {
  const t = b.tz || tz;
  const [cfg, setCfg] = useState<any>(null);
  useEffect(() => { loadCfg().then(setCfg); }, []);
  const ct = b.contacts || cfg?.contacts || {};
  const url = b.meeting_url || b.telemost_url || ct.meeting_url;
  return <div class="center">
    <img src="/img/done.webp" alt="" class="done-img" width="320" height="213" /><div class="ok-ic" aria-hidden="true">✓</div>
    <h2>{title || 'Вы записаны на звонок'}</h2>
    <p class="muted">Мы также отправим напоминание, если вы оставили почту.</p>
    <dl class="kv" style="text-align:left">
      <dt>Когда</dt><dd>{fmtDT(b.start, tz)} ({tzLabel(tz)})</dd>
      <dt>Встреча</dt><dd>{b.type?.title}, {b.type?.duration_min} мин</dd>
      {b.participants?.length > 1 ? <><dt>Проведут</dt><dd><span style="display:inline-flex;gap:8px;align-items:center;flex-wrap:wrap">{b.participants.map((p: any) => <Ava s={p} size={32} />)}<span>{b.hosts || b.participants.map((p: any) => p.name).join(' и ')}</span></span></dd></> : b.staff && <><dt>Проведёт</dt><dd><span style="display:inline-flex;gap:8px;align-items:center"><Ava s={b.staff} size={32} />{b.staff.name}{b.staff.position ? ', ' + b.staff.position : ''}</span></dd></>}
      {url && <><dt>Ссылка</dt><dd><a href={url} target="_blank" rel="noopener">{url}</a></dd></>}
      {(ct.telegram || ct.email) && <><dt>Связаться</dt><dd>{ct.telegram && <a href={ct.telegram_url || 'https://t.me/' + String(ct.telegram).replace('@', '')} target="_blank" rel="noopener">{ct.telegram}</a>}{ct.telegram && ct.email && ' · '}{ct.email && <a href={'mailto:' + ct.email}>{ct.email}</a>}</dd></>}
    </dl>
    <div class="row">
      {url && <a class="btn" href={url} target="_blank" rel="noopener">Открыть Телемост</a>}
      <a class="btn sec" href={b.urls?.ics || `/api/bookings/${b.token}/ics`}>Добавить в календарь (.ics)</a>
    </div>
    {onManage !== false && <div class="row" style="margin-top:10px">
      <a class="btn ghost" href={`/b/${b.token}?a=reschedule`} target={window.self !== window.top ? '_blank' : undefined}>Перенести</a>
      <a class="btn ghost" href={`/b/${b.token}?a=cancel`} target={window.self !== window.top ? '_blank' : undefined}>Отменить</a>
    </div>}
  </div>;
}

export function BookingFlow({ embed }: { embed?: boolean }) {
  const [types, setTypes] = useState<any[] | null>(null);
  const [err, setErr] = useState('');
  const [type, setType] = useState<any>(null);
  const [slot, setSlot] = useState<any>(null);
  const [done, setDone] = useState<any>(null);
  const [tz, setTz] = useState(detectTz());
  useEffect(() => {
    get('/event-types').then((t) => {
      setTypes(t);
      const q = new URLSearchParams(location.search).get('type');
      const pre = q && t.find((x: any) => String(x.id) === q || x.slug === q);
      if (pre) setType(pre); else if (t.length === 1) setType(t[0]);
    }).catch((e) => setErr(e.message));
  }, []);
  useEffect(() => { try { window.parent.postMessage({ alpartaMeet: 'resize', h: document.documentElement.scrollHeight }, '*'); } catch {} });
  const step = done ? 4 : slot ? 3 : type ? 2 : 1;
  if (err) return <div class="card"><p class="err" role="alert">{err}</p><button class="btn sec" onClick={() => location.reload()}>Обновить страницу</button></div>;
  if (!types) return <Spinner />;
  if (!types.length) return <div class="card center"><h2>Запись временно закрыта</h2><p class="muted">Напишите нам — договоримся о звонке вручную.</p></div>;
  return <div>
    {!done && <ol class="steps" aria-label={`Шаг ${step} из 3`}>{[1, 2, 3].map((i) => <li class={i <= step ? 'on' : ''} />)}</ol>}
    <div class="card">
      {done ? <Done b={done} tz={tz} /> :
        step === 1 ? <div><div class="hero"><div><h1>Запишитесь на звонок</h1><p class="muted">Выберите, о чём хотите поговорить, и удобное время. Встреча пройдёт в Яндекс Телемосте — без установки программ.</p>
          <ul class="perks"><li>Занимает меньше минуты</li><li>Напомним о встрече</li><li>Можно перенести или отменить</li></ul></div>
          <img class="hero-img" src="/img/hero.webp" srcset="/img/hero-sm.webp 480w, /img/hero.webp 960w" sizes="(max-width:700px) 90vw, 400px" alt="" width="960" height="640" fetchpriority="high" /></div>
          <h2 style="margin-top:18px">О чём поговорим?</h2>
          <div class="types">{types.map((t, i) => <button class="type" onClick={() => setType(t)}><img src={`/img/ic-${['intro', 'demo', 'tech'][i % 3]}.webp`} alt="" width="56" height="56" /><span><b>{t.title}</b>{t.description && <div class="muted sm">{t.description}</div>}<span class="dur">{t.duration_min} мин</span></span><span class="arr" aria-hidden="true">›</span></button>)}</div></div> :
        step === 2 ? <div>
          {types.length > 1 && <button class="back" onClick={() => setType(null)}>← Другой тип встречи</button>}
          <h1>{type.title}</h1><p class="muted">{type.duration_min} минут · Яндекс Телемост</p>
          <Slots type={type} tz={tz} setTz={setTz} onPick={setSlot} />
        </div> :
        <div><h1>Почти готово</h1>
          <ClientForm type={type} slot={slot} tz={tz} source={embed ? 'widget' : 'site'} onBack={() => { setSlot(null); setTimeout(() => (window as any).__reloadSlots?.(), 50); }}
            submit={(b: any) => post('/bookings', b)} onDone={setDone} /></div>}
    </div>
  </div>;
}
