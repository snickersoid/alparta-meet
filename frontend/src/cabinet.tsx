import { useEffect, useState } from 'preact/hooks';
import { get, post, put, del, tok, fmtDT, fmtTime, ymd, detectTz, tzLabel, TZS } from './api';
import { Header, Spinner, Modal, toast, copy, Ava } from './common';
import { Slots, ClientForm, Done } from './booking';

const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const H0 = 7, H1 = 22; // grid 07:00-22:00
const hhmm = (i: number) => String(Math.floor(i / 2)).padStart(2, '0') + ':' + (i % 2 ? '30' : '00');
const toIdx = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 2 + (m >= 30 ? 1 : 0); };

function Login({ onOk }: { onOk: () => void }) {
  const [l, setL] = useState(''); const [p, setP] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const go = async (e: Event) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await post('/auth/login', { login: l.trim(), password: p }); tok.set(r.token); onOk(); }
    catch (x: any) { setErr(x.status === 401 ? 'Неверный логин или пароль.' : x.message); } finally { setBusy(false); }
  };
  return <div class="wrap" style="max-width:420px"><form class="card" onSubmit={go}>
    <h1>Вход в кабинет</h1><p class="muted">Для сотрудников ALPARTA</p>
    <label for="lg">Логин</label><input id="lg" autocomplete="username" value={l} onInput={(e: any) => setL(e.target.value)} />
    <label for="pw">Пароль</label><input id="pw" type="password" autocomplete="current-password" value={p} onInput={(e: any) => setP(e.target.value)} />
    {err && <div class="err" role="alert">{err}</div>}
    <button class="btn block" style="margin-top:14px" disabled={busy || !l || !p}>Войти</button>
  </form></div>;
}

/* ---------- Weekly grid ---------- */
function Availability({ base, canTz }: { base: string; canTz?: boolean }) {
  const [data, setData] = useState<any>(null);
  const [cells, setCells] = useState<Record<number, Set<number>>>({});
  const [day, setDay] = useState(1);
  const [dirty, setDirty] = useState(false);
  const [drag, setDrag] = useState<null | boolean>(null);
  const load = () => get(base + '/availability', true).then((d) => {
    const c: Record<number, Set<number>> = {};
    for (let i = 1; i <= 7; i++) { const s = new Set<number>(); for (const iv of d.weekly?.[i] || []) for (let k = toIdx(iv.from); k < toIdx(iv.to); k++) s.add(k); c[i] = s; }
    setCells(c); setData(d); setDirty(false);
  }).catch((e) => toast(e.message));
  useEffect(() => { setData(null); load(); }, [base]);
  const toggle = (d: number, i: number, v: boolean) => { const c = { ...cells }; const s = new Set(c[d]); v ? s.add(i) : s.delete(i); c[d] = s; setCells(c); setDirty(true); };
  const cellAt = (x: number, y: number) => { const el = document.elementFromPoint(x, y) as HTMLElement | null; const d = el?.dataset?.d; return d ? [Number(d), Number(el!.dataset.i)] : null; };
  useEffect(() => { const up = () => setDrag(null); window.addEventListener('pointerup', up); return () => window.removeEventListener('pointerup', up); }, []);
  if (!data) return <Spinner />;
  const copyTo = (list: number[]) => { const c = { ...cells }; for (const d of list) if (d !== day) c[d] = new Set(c[day]); setCells(c); setDirty(true); toast('Скопировано'); };
  const save = async () => {
    const weekly: any = {};
    for (let d = 1; d <= 7; d++) {
      const a = [...(cells[d] || [])].sort((x, y) => x - y); const iv: any[] = []; let s = -1, p = -2;
      for (const i of a) { if (i !== p + 1) { if (s >= 0) iv.push({ from: hhmm(s), to: hhmm(p + 1) }); s = i; } p = i; }
      if (s >= 0) iv.push({ from: hhmm(s), to: hhmm(p + 1) });
      weekly[d] = iv;
    }
    try { await put(base + '/availability', { ...data, weekly }); toast('Расписание сохранено'); setDirty(false); } catch (e: any) { toast(e.message); }
  };
  const rows: number[] = []; for (let i = H0 * 2; i < H1 * 2; i++) rows.push(i);
  return <div>
    <p class="muted sm">Нажмите на получасы или проведите пальцем/мышью, чтобы отметить рабочее время. Синее — вы доступны. Часовой пояс: {tzLabel(data.tz || 'Europe/Moscow')}.</p>
    <div class="gwrap"><div class="grid" onPointerMove={(e) => { if (drag === null) return; const c = cellAt(e.clientX, e.clientY); if (c) toggle(c[0], c[1], drag); }}>
      <div class="hh" />{DAYS.map((n, k) => <div class="hh" style={day === k + 1 ? 'color:var(--blue)' : ''}>{n}</div>)}
      {rows.map((i) => <>
        <div class="tl">{i % 2 === 0 ? hhmm(i) : ''}</div>
        {DAYS.map((_, k) => { const on = cells[k + 1]?.has(i); return <button type="button" class={'cell' + (on ? ' on' : '')} data-d={k + 1} data-i={i} aria-label={`${DAYS[k]} ${hhmm(i)}`} aria-pressed={!!on}
          onPointerDown={(e) => { e.preventDefault(); setDay(k + 1); const v = !on; setDrag(v); toggle(k + 1, i, v); }}
          onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(k + 1, i, !on); } }} />; })}
      </>)}
    </div></div>
    <div class="row" style="margin-top:12px;align-items:end">
      <div><label>Выбранный день</label><select value={day} onChange={(e: any) => setDay(Number(e.target.value))}>{DAYS.map((n, k) => <option value={k + 1}>{n}</option>)}</select></div>
      <button class="btn sec" onClick={() => copyTo([1, 2, 3, 4, 5])}>Копировать на будни</button>
      <button class="btn sec" onClick={() => copyTo([1, 2, 3, 4, 5, 6, 7])}>Копировать на все дни</button>
      <button class="btn ghost" onClick={() => { const c = { ...cells }; c[day] = new Set(); setCells(c); setDirty(true); }}>Очистить день</button>
    </div>
    <div class="row">
      <div><label>Перерыв между встречами, мин</label><input type="number" min="0" step="5" value={data.buffer_min ?? 0} onInput={(e: any) => { setData({ ...data, buffer_min: Number(e.target.value) }); setDirty(true); }} /></div>
      <div><label>Минимум до встречи, часов</label><input type="number" min="0" value={data.min_notice_hours ?? 4} onInput={(e: any) => { setData({ ...data, min_notice_hours: Number(e.target.value) }); setDirty(true); }} /></div>
      {canTz && <div><label>Часовой пояс</label><select value={data.tz} onChange={(e: any) => { setData({ ...data, tz: e.target.value }); setDirty(true); }}>{TZS.map((z) => <option value={z}>{tzLabel(z)}</option>)}</select></div>}
    </div>
    <button class="btn block" style="margin-top:14px" disabled={!dirty} onClick={save}>{dirty ? 'Сохранить расписание' : 'Сохранено'}</button>
  </div>;
}

/* ---------- Exceptions ---------- */
function Exceptions({ base }: { base: string }) {
  const [list, setList] = useState<any[] | null>(null);
  const [n, setN] = useState<any>({ date: '', type: 'off', from: '10:00', to: '14:00', replace: false });
  useEffect(() => { get(base + '/exceptions', true).then(setList).catch((e) => toast(e.message)); }, [base]);
  if (!list) return <Spinner />;
  const save = async (l: any[]) => { try { await put(base + '/exceptions', l); setList(l); toast('Сохранено'); } catch (e: any) { toast(e.message); } };
  const add = () => { if (!n.date) return toast('Выберите дату'); const e: any = { date: n.date, type: n.type }; if (n.type === 'extra') { e.from = n.from; e.to = n.to; e.replace = n.replace; } save([...list, e].sort((a, b) => a.date.localeCompare(b.date))); };
  return <div>
    <p class="muted sm">Отпуск, больничный или особый график на конкретную дату.</p>
    <div class="row" style="align-items:end"><div><label>Дата</label><input type="date" value={n.date} onInput={(e: any) => setN({ ...n, date: e.target.value })} /></div>
      <div><label>Что</label><select value={n.type} onChange={(e: any) => setN({ ...n, type: e.target.value })}><option value="off">Выходной весь день</option><option value="extra">Особое время</option></select></div>
      {n.type === 'extra' && <><div><label>С</label><input type="time" step="1800" value={n.from} onInput={(e: any) => setN({ ...n, from: e.target.value })} /></div>
        <div><label>До</label><input type="time" step="1800" value={n.to} onInput={(e: any) => setN({ ...n, to: e.target.value })} /></div>
        <label class="chk"><input type="checkbox" checked={n.replace} onChange={(e: any) => setN({ ...n, replace: e.target.checked })} /><span>Вместо обычного расписания дня</span></label></>}
      <button class="btn" onClick={add}>Добавить</button></div>
    <div style="margin-top:14px">{!list.length ? <p class="muted">Исключений нет.</p> : list.map((e, i) => <div class="pill">
      <span>{e.date.split('-').reverse().join('.')} — {e.type === 'off' ? 'выходной' : `${e.from}–${e.to}${e.replace ? ' (вместо обычного)' : ' (дополнительно)'}`}</span>
      <button aria-label="Удалить" onClick={() => save(list.filter((_, j) => j !== i))}>×</button></div>)}</div>
  </div>;
}

/* ---------- Meetings ---------- */
const stLabel: any = { confirmed: 'Подтверждена', cancelled: 'Отменена', done: 'Состоялась', no_show: 'Не пришёл' };
function BookRow({ b, cancel }: { b: any; cancel?: (b: any) => void }) {
  return <tr><td><b>{fmtTime(b.start, 'Europe/Moscow')}</b><div class="muted sm">{fmtDT(b.start, 'Europe/Moscow').split(',')[0]}</div></td>
    <td><b>{b.client?.name}</b><div class="sm"><a href={'tel:' + b.client?.phone}>{b.client?.phone}</a>{b.client?.email && <> · {b.client.email}</>}</div>{b.client?.company && <div class="sm muted">{b.client.company}</div>}{b.client?.comment && <div class="sm muted">«{b.client.comment}»</div>}</td>
    <td>{b.type?.title}{(b.hosts || b.staff?.name) && <div class="sm muted">{b.participants?.length > 1 ? 'Участники: ' : ''}{b.hosts || b.staff?.name}</div>}</td>
    <td><span class={'badge ' + (b.status === 'cancelled' ? 'cancelled' : '')}>{stLabel[b.status] || b.status}</span>{b.source && <div class="sm muted">{b.source}</div>}</td>
    <td>{b.meeting_url && <a class="btn xs sec" href={b.meeting_url} target="_blank" rel="noopener">Телемост</a>} {cancel && b.status === 'confirmed' && <button class="btn xs ghost" onClick={() => cancel(b)}>Отменить</button>}</td></tr>;
}
function MyBookings() {
  const [range, setRange] = useState('today'); const [list, setList] = useState<any[] | null>(null);
  const load = () => { const f = new Date(), t = new Date(); if (range === 'week') t.setDate(t.getDate() + 7); else if (range === 'month') t.setDate(t.getDate() + 31);
    setList(null); get(`/staff/me/bookings?from=${ymd(f)}&to=${ymd(t)}`, true).then((r) => setList(r.bookings)).catch((e) => toast(e.message)); };
  useEffect(load, [range]);
  const cancel = async (b: any) => { if (!confirm('Отменить встречу с ' + b.client?.name + '?')) return; try { await post(`/staff/bookings/${b.id}/cancel`, {}, true); toast('Отменено'); load(); } catch (e: any) { toast(e.message); } };
  return <div><div class="tabs">{[['today', 'Сегодня'], ['week', 'Неделя'], ['month', 'Месяц']].map(([k, t]) => <button class={'tab' + (range === k ? ' on' : '')} onClick={() => setRange(k)}>{t}</button>)}</div>
    {!list ? <Spinner /> : !list.length ? <p class="muted">Встреч нет.</p> : <div class="scroll"><table class="tbl"><thead><tr><th>Время</th><th>Клиент</th><th>Встреча</th><th>Статус</th><th /></tr></thead><tbody>{list.map((b) => <BookRow b={b} cancel={cancel} />)}</tbody></table></div>}</div>;
}

/* ---------- Manual booking ---------- */
function Manual({ me, admin }: { me: any; admin: boolean }) {
  const [types, setTypes] = useState<any[] | null>(null); const [type, setType] = useState<any>(null); const [staffId, setStaffId] = useState<number | null>(admin ? null : me.staff?.id);
  const [slot, setSlot] = useState<any>(null); const [done, setDone] = useState<any>(null); const tz = 'Europe/Moscow';
  useEffect(() => { get('/event-types').then(setTypes); }, []);
  if (!types) return <Spinner />;
  if (done) return <div><Done b={done} tz={tz} onManage={false} title="Клиент записан" /><button class="btn block" style="margin-top:12px" onClick={() => { setDone(null); setSlot(null); }}>Записать ещё</button></div>;
  if (slot) return <ClientForm type={type} slot={slot} tz={tz} source="manager" skipChecks onBack={() => setSlot(null)} onDone={setDone}
    submit={(b: any) => post('/staff/bookings', { ...b, staff: staffId, skip_checks: true, source: 'manager' }, true)} />;
  const pool = type ? (type.staff || []) : [];
  return <div><label>Тип встречи</label><select value={type?.id || ''} onChange={(e: any) => { const t = types.find((x) => String(x.id) === e.target.value); setType(t || null); if (admin) setStaffId(t?.staff?.[0]?.id || null); }}>
    <option value="">— выберите —</option>{types.map((t) => <option value={t.id}>{t.title} ({t.duration_min} мин)</option>)}</select>
    {admin && type && <><label>Сотрудник</label><select value={staffId || ''} onChange={(e: any) => setStaffId(Number(e.target.value))}>{pool.map((s: any) => <option value={s.id}>{s.name}</option>)}</select></>}
    {type && staffId && <div style="margin-top:12px"><Slots type={type} tz={tz} setTz={() => {}} staffId={staffId} onPick={setSlot} /></div>}
    {type && !staffId && <p class="err">У этого типа встреч нет сотрудников.</p>}</div>;
}

/* ---------- Profile ---------- */
function Profile({ me, reload }: { me: any; reload: () => void }) {
  const [p, setP] = useState<any>({ name: me.staff?.name || '', position: me.staff?.position || '', photo_url: me.staff?.photo_url || '', telegram_chat_id: me.staff?.telegram_chat_id || '', email: me.staff?.email || '', meeting_url: me.staff?.meeting_url || '' });
  const [pw, setPw] = useState({ old: '', new: '' });
  const f = (k: string, l: string, t = 'text') => <><label>{l}</label><input type={t} value={p[k] || ''} onInput={(e: any) => setP({ ...p, [k]: e.target.value })} /></>;
  return <div class="split" style="grid-template-columns:1fr 1fr">
    {me.staff ? <div><h2>Профиль</h2>{f('name', 'Имя')}{f('position', 'Должность')}{f('photo_url', 'Ссылка на фото')}{f('telegram_chat_id', 'Telegram chat id (для уведомлений)')}{f('email', 'Почта', 'email')}{f('meeting_url', 'Своя ссылка Телемоста (если пусто — общая)', 'url')}
      <button class="btn" style="margin-top:12px" onClick={async () => { try { await put('/staff/me/profile', p); toast('Профиль сохранён'); reload(); } catch (e: any) { toast(e.message); } }}>Сохранить</button></div> : <div><p class="muted">У этой учётной записи нет карточки сотрудника.</p></div>}
    <div><h2>Смена пароля</h2><label>Текущий пароль</label><input type="password" autocomplete="current-password" value={pw.old} onInput={(e: any) => setPw({ ...pw, old: e.target.value })} />
      <label>Новый пароль (от 8 символов)</label><input type="password" autocomplete="new-password" value={pw.new} onInput={(e: any) => setPw({ ...pw, new: e.target.value })} />
      <button class="btn sec" style="margin-top:12px" onClick={async () => { try { await post('/me/password', pw, true); toast('Пароль изменён'); setPw({ old: '', new: '' }); } catch (e: any) { toast(e.message); } }}>Сменить пароль</button></div>
  </div>;
}

/* ---------- Admin: staff ---------- */
function StaffAdmin() {
  const [list, setList] = useState<any[] | null>(null); const [ed, setEd] = useState<any>(null); const [cred, setCred] = useState<any>(null);
  const load = () => get('/admin/staff', true).then((r) => setList(Array.isArray(r) ? r : r.staff)).catch((e) => toast(e.message));
  useEffect(() => { load(); }, []);
  if (!list) return <Spinner />;
  const save = async () => {
    try { const r = ed.id ? await put('/admin/staff/' + ed.id, ed) : await post('/admin/staff', ed, true); if (r.credentials) setCred(r.credentials); setEd(null); load(); toast('Сохранено'); } catch (e: any) { toast(e.message); }
  };
  const fld = (k: string, l: string, t = 'text') => <><label>{l}</label><input type={t} value={ed[k] || ''} onInput={(e: any) => setEd({ ...ed, [k]: e.target.value })} /></>;
  return <div>
    <button class="btn" onClick={() => setEd({ name: '', position: '', photo_url: '', telegram_chat_id: '', email: '', meeting_url: '', login: '', active: true })}>+ Добавить сотрудника</button>
    <div class="scroll" style="margin-top:12px"><table class="tbl"><thead><tr><th /><th>Сотрудник</th><th>Контакты</th><th>Ссылка Телемоста</th><th /></tr></thead><tbody>
      {list.map((s) => <tr><td><Ava s={s} size={40} /></td><td><b>{s.name}</b>{!s.active && <> <span class="badge cancelled">отключён</span></>}<div class="muted sm">{s.position}</div></td>
        <td class="sm">{s.email}<div>{s.telegram_chat_id && 'TG: ' + s.telegram_chat_id}</div></td><td class="sm">{s.meeting_url || <span class="muted">общая</span>}</td>
        <td><button class="btn xs sec" onClick={() => setEd({ ...s })}>Изменить</button> <button class="btn xs ghost" onClick={async () => { if (!confirm('Выдать новый пароль для ' + s.name + '?')) return; try { const r = await post(`/admin/staff/${s.id}/reset-password`, {}, true); setCred(r.credentials); } catch (e: any) { toast(e.message); } }}>Новый пароль</button></td></tr>)}
    </tbody></table></div>
    {ed && <Modal title="Сотрудник" onClose={() => setEd(null)}><h2>{ed.id ? 'Сотрудник' : 'Новый сотрудник'}</h2>
      {fld('name', 'Имя *')}{fld('position', 'Должность')}{fld('photo_url', 'Ссылка на фото')}{fld('telegram_chat_id', 'Telegram chat id')}{fld('email', 'Почта', 'email')}{fld('meeting_url', 'Ссылка Телемоста (пусто — общая)', 'url')}
      {!ed.id && fld('login', 'Логин (пусто — сгенерируем)')}
      <label>Часовой пояс</label><select value={ed.tz || 'Europe/Moscow'} onChange={(e: any) => setEd({ ...ed, tz: e.target.value })}>{TZS.map((z) => <option value={z}>{tzLabel(z)}</option>)}</select>
      <label class="chk"><input type="checkbox" checked={ed.active !== false} onChange={(e: any) => setEd({ ...ed, active: e.target.checked })} /><span>Активен (принимает записи)</span></label>
      <div class="row"><button class="btn" disabled={!ed.name} onClick={save}>Сохранить</button><button class="btn ghost" onClick={() => setEd(null)}>Отмена</button></div></Modal>}
    {cred && <Modal title="Доступ" onClose={() => setCred(null)}><h2>Данные для входа</h2><p class="muted">Пароль показывается один раз — передайте его сотруднику.</p>
      <dl class="kv"><dt>Адрес</dt><dd>{location.origin}/admin</dd><dt>Логин</dt><dd>{cred.login}</dd><dt>Пароль</dt><dd>{cred.password}</dd></dl>
      <button class="btn" onClick={() => copy(`${location.origin}/admin\nЛогин: ${cred.login}\nПароль: ${cred.password}`)}>Скопировать</button> <button class="btn ghost" onClick={() => setCred(null)}>Закрыть</button></Modal>}
  </div>;
}

/* ---------- Admin: event types ---------- */
function TypesAdmin() {
  const [list, setList] = useState<any[] | null>(null); const [staff, setStaff] = useState<any[]>([]); const [ed, setEd] = useState<any>(null);
  const load = () => get('/admin/event-types', true).then((r) => setList(Array.isArray(r) ? r : r.event_types)).catch((e) => toast(e.message));
  useEffect(() => { load(); get('/admin/staff', true).then((r) => setStaff(Array.isArray(r) ? r : r.staff)); }, []);
  if (!list) return <Spinner />;
  const ids = (t: any) => t.staff_ids || (t.staff || []).map((s: any) => s.id) || [];
  const groupsOf = (t: any): any[] => (t.rule?.groups || []).map((g: any) => ({ name: g.name, min: g.min, staff_ids: g.staff_ids || (g.staff || []).map((s: any) => s.id) }));
  const setG = (i: number, patch: any) => setEd({ ...ed, groups: ed.groups.map((g: any, j: number) => (j === i ? { ...g, ...patch } : g)) });
  const ruleText = (t: any) => (t.rule?.groups || []).map((g: any) => g.name + ': ' + (g.staff || []).map((s: any) => s.name).join(' / ') + ' (минимум ' + g.min + ')').join('; ');
  const save = async () => { const { groups, rule, ...rest } = ed;
    const body: any = { ...rest, duration_min: Number(ed.duration_min) };
    if (ed.mode === 'team') { delete body.staff_ids; delete body.staff; body.rule = { groups: (groups || []).map((g: any) => ({ name: g.name, staff_ids: g.staff_ids, min: Number(g.min) || 1 })) }; } else { body.staff_ids = ids(ed); delete body.staff; } try { ed.id ? await put('/admin/event-types/' + ed.id, body) : await post('/admin/event-types', body, true); setEd(null); load(); toast('Сохранено'); } catch (e: any) { toast(e.message); } };
  return <div><button class="btn" onClick={() => setEd({ slug: '', title: '', description: '', duration_min: 30, mode: 'any', staff_ids: [], groups: [], active: true, sort: list.length + 1 })}>+ Новый тип встречи</button>
    <div class="scroll" style="margin-top:12px"><table class="tbl"><thead><tr><th>Название</th><th>Длит.</th><th>Кто проводит</th><th /></tr></thead><tbody>
      {list.map((t) => <tr><td><b>{t.title}</b>{t.active === false && <> <span class="badge cancelled">отключён</span></>}<div class="muted sm">{t.slug}</div></td><td>{t.duration_min} мин</td>
        <td class="sm">{t.mode === 'team' ? <>Состав встречи — {ruleText(t)}</> : <>{t.mode === 'any' ? 'Любой свободный: ' : 'Конкретный: '}{(t.staff || []).map((s: any) => s.name).join(', ')}</>}</td>
        <td><button class="btn xs sec" onClick={() => setEd({ ...t, staff_ids: ids(t), groups: groupsOf(t) })}>Изменить</button></td></tr>)}</tbody></table></div>
    {ed && <Modal title="Тип встречи" onClose={() => setEd(null)}><h2>{ed.id ? 'Тип встречи' : 'Новый тип встречи'}</h2>
      <label>Название *</label><input value={ed.title} onInput={(e: any) => setEd({ ...ed, title: e.target.value })} />
      <label>Адрес (латиницей, slug) *</label><input value={ed.slug} onInput={(e: any) => setEd({ ...ed, slug: e.target.value })} />
      <label>Описание</label><textarea value={ed.description || ''} onInput={(e: any) => setEd({ ...ed, description: e.target.value })} />
      <label>Длительность, мин</label><input type="number" min="10" step="5" value={ed.duration_min} onInput={(e: any) => setEd({ ...ed, duration_min: e.target.value })} />
      <label>Кто проводит</label><select value={ed.mode} onChange={(e: any) => setEd({ ...ed, mode: e.target.value })}><option value="any">Любой свободный из выбранных</option><option value="staff">Конкретный сотрудник</option><option value="team">Состав встречи (правило участников)</option></select>
      {ed.mode === 'team' ? <div>
        <p class="muted sm">Слот виден клиенту, только если из каждой группы свободно не меньше «минимум». На встречу назначаются все нужные участники (из группы — наименее загруженные).</p>
        {(ed.groups || []).map((g: any, i: number) => <div class="card" style="padding:12px;margin:8px 0">
          <div class="row" style="align-items:flex-end;gap:8px">
            <div style="flex:2"><label>Группа</label><input value={g.name} onInput={(e: any) => setG(i, { name: e.target.value })} /></div>
            <div style="flex:1"><label>Минимум</label><input type="number" min="1" max={Math.max(1, g.staff_ids.length)} value={g.min} onInput={(e: any) => setG(i, { min: e.target.value })} /></div>
            <button class="btn xs ghost" onClick={() => setEd({ ...ed, groups: ed.groups.filter((_: any, j: number) => j !== i) })}>Убрать группу</button>
          </div>
          <div style="margin-top:6px">{staff.map((s) => <label class="chk"><input type="checkbox" checked={g.staff_ids.includes(s.id)} onChange={(e: any) => { const c = g.staff_ids.filter((x: number) => x !== s.id); if (e.target.checked) c.push(s.id); setG(i, { staff_ids: c }); }} /><span>{s.name}</span></label>)}</div>
        </div>)}
        <button class="btn xs sec" onClick={() => setEd({ ...ed, groups: [...(ed.groups || []), { name: 'Группа ' + ((ed.groups || []).length + 1), min: 1, staff_ids: [] }] })}>+ Добавить группу</button>
      </div> :
      <div style="margin-top:6px">{staff.map((s) => <label class="chk"><input type="checkbox" checked={ids(ed).includes(s.id)} onChange={(e: any) => { const c = ids(ed).filter((x: number) => x !== s.id); if (e.target.checked) c.push(s.id); setEd({ ...ed, staff_ids: c }); }} /><span>{s.name}</span></label>)}</div>}
      <label class="chk"><input type="checkbox" checked={ed.active !== false} onChange={(e: any) => setEd({ ...ed, active: e.target.checked })} /><span>Показывать клиентам</span></label>
      <div class="row"><button class="btn" disabled={!ed.title || !ed.slug || (ed.mode === 'team' && !(ed.groups || []).length)} onClick={save}>Сохранить</button><button class="btn ghost" onClick={() => setEd(null)}>Отмена</button></div></Modal>}
  </div>;
}

/* ---------- Admin: settings ---------- */
function SettingsAdmin() {
  const [s, setS] = useState<any>(null);
  useEffect(() => { get('/admin/settings', true).then((r) => setS({ ...r, telemost_url: r.telemost_url || r.shared_meeting_url })).catch((e) => toast(e.message)); }, []);
  if (!s) return <Spinner />;
  const f = (k: string, l: string, t = 'text', hint = '') => <><label>{l}</label><input type={t} value={s[k] ?? ''} onInput={(e: any) => setS({ ...s, [k]: t === 'number' ? Number(e.target.value) : e.target.value })} />{hint && <div class="muted sm">{hint}</div>}</>;
  const c = (k: string, l: string) => <label class="chk"><input type="checkbox" checked={!!s[k]} onChange={(e: any) => setS({ ...s, [k]: e.target.checked })} /><span>{l}</span></label>;
  return <div style="max-width:560px">{f('telemost_url', 'Общая ссылка Телемоста', 'url', 'Используется, если у сотрудника нет своей.')}{f('contact_telegram', 'Telegram для связи (показываем клиенту)')}{f('contact_email', 'Почта для связи (показываем клиенту)', 'email')}
    <label>Часовой пояс по умолчанию</label><select value={s.default_tz} onChange={(e: any) => setS({ ...s, default_tz: e.target.value })}>{TZS.map((z) => <option value={z}>{tzLabel(z)}</option>)}</select>
    {f('horizon_days', 'На сколько дней вперёд открыта запись', 'number')}{f('min_notice_hours', 'Минимум часов до встречи', 'number')}{f('owner_chat_id', 'Telegram chat id владельца (уведомления)')}
    {c('notify_owner', 'Уведомлять владельца о новых записях')}{c('reminders', 'Напоминать сотрудникам за 24 ч и за 1 ч')}
    <button class="btn" onClick={async () => { try { await put('/admin/settings', { ...s, shared_meeting_url: s.telemost_url }); toast('Настройки сохранены'); } catch (e: any) { toast(e.message); } }}>Сохранить</button></div>;
}

/* ---------- Admin: all meetings ---------- */
function AllBookings() {
  const [f, setF] = useState<any>({ from: ymd(new Date(Date.now() - 7 * 864e5)), to: ymd(new Date(Date.now() + 30 * 864e5)), staff: '', status: '', q: '' });
  const [list, setList] = useState<any[] | null>(null); const [staff, setStaff] = useState<any[]>([]); const [stats, setStats] = useState<any>(null);
  const load = () => { setList(null); const q = new URLSearchParams(); Object.entries(f).forEach(([k, v]) => v && q.set(k, v as string)); get('/admin/bookings?' + q, true).then((r) => setList(r.bookings)).catch((e) => toast(e.message)); };
  useEffect(() => { load(); get('/admin/staff', true).then((r) => setStaff(Array.isArray(r) ? r : r.staff)); get('/admin/stats', true).then(setStats).catch(() => {}); }, []);
  const csv = () => {
    if (!list) return; const esc = (v: any) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const rows = [['ID', 'Дата', 'Время (МСК)', 'Статус', 'Тип', 'Сотрудник', 'Клиент', 'Телефон', 'Почта', 'Компания', 'Комментарий', 'Источник']];
    for (const b of list) rows.push([b.id, new Date(b.start).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' }), fmtTime(b.start, 'Europe/Moscow'), stLabel[b.status] || b.status, b.type?.title, b.hosts || b.staff?.name, b.client?.name, b.client?.phone, b.client?.email, b.client?.company, b.client?.comment, b.source]);
    const blob = new Blob(['﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `vstrechi-${ymd(new Date())}.csv`; a.click();
  };
  const cancel = async (b: any) => { if (!confirm('Отменить встречу с ' + b.client?.name + '?')) return; try { await post(`/staff/bookings/${b.id}/cancel`, {}, true); toast('Отменено'); load(); } catch (e: any) { toast(e.message); } };
  const inp = (k: string, l: string, t = 'text') => <div><label>{l}</label><input type={t} value={f[k]} onInput={(e: any) => setF({ ...f, [k]: e.target.value })} /></div>;
  return <div>
    {stats && <div class="stat"><div><b>{stats.today}</b>сегодня</div><div><b>{stats.week}</b>на неделе</div><div><b>{stats.upcoming}</b>впереди</div><div><b>{stats.cancelled_week}</b>отмен за неделю</div></div>}
    <div class="filters">{inp('from', 'С', 'date')}{inp('to', 'По', 'date')}
      <div><label>Сотрудник</label><select value={f.staff} onChange={(e: any) => setF({ ...f, staff: e.target.value })}><option value="">Все</option>{staff.map((s) => <option value={s.id}>{s.name}</option>)}</select></div>
      <div><label>Статус</label><select value={f.status} onChange={(e: any) => setF({ ...f, status: e.target.value })}><option value="">Все</option><option value="confirmed">Подтверждённые</option><option value="cancelled">Отменённые</option></select></div>
      {inp('q', 'Поиск (имя, телефон)')}</div>
    <div class="row" style="margin-bottom:12px"><button class="btn" onClick={load}>Показать</button><button class="btn sec" disabled={!list?.length} onClick={csv}>Скачать CSV</button></div>
    {!list ? <Spinner /> : !list.length ? <p class="muted">Ничего не найдено.</p> : <div class="scroll"><table class="tbl"><thead><tr><th>Время</th><th>Клиент</th><th>Встреча</th><th>Статус</th><th /></tr></thead><tbody>{list.map((b) => <BookRow b={b} cancel={cancel} />)}</tbody></table></div>}
  </div>;
}

/* ---------- Shell ---------- */
function AdminAvail() {
  const [staff, setStaff] = useState<any[]>([]); const [id, setId] = useState<any>('');
  useEffect(() => { get('/admin/staff', true).then((r) => { const l = Array.isArray(r) ? r : r.staff; setStaff(l); setId(l[0]?.id || ''); }); }, []);
  return <div><label>Чьё расписание</label><select value={id} onChange={(e: any) => setId(e.target.value)}>{staff.map((s) => <option value={s.id}>{s.name}</option>)}</select>
    <div style="margin-top:12px">{id && <><Availability base={'/staff/' + id} canTz /><h2 style="margin-top:24px">Исключения</h2><Exceptions base={'/staff/' + id} /></>}</div></div>;
}

export function Cabinet() {
  const [me, setMe] = useState<any>(null); const [auth, setAuth] = useState<boolean>(!!tok.get()); const [tab, setTab] = useState('');
  const load = () => get('/me', true).then((r) => { setMe(r); setTab((t) => t || (r.staff ? 'mine' : 'all')); }).catch(() => setAuth(false));
  useEffect(() => { if (auth) load(); }, [auth]);
  const out = async () => { try { await post('/auth/logout', {}, true); } catch {} tok.set(''); setMe(null); setAuth(false); setTab(''); };
  if (!auth) return <><Header /><Login onOk={() => setAuth(true)} /></>;
  if (!me) return <><Header /><Spinner /></>;
  const admin = me.user.role === 'admin';
  const tabs: [string, string][] = [];
  if (me.staff) tabs.push(['mine', 'Мои встречи'], ['avail', 'Моё время'], ['exc', 'Исключения']);
  tabs.push(['manual', 'Записать клиента']);
  if (admin) tabs.push(['all', 'Все встречи'], ['staff', 'Сотрудники'], ['avail2', 'Расписания'], ['types', 'Типы встреч'], ['settings', 'Настройки']);
  tabs.push(['profile', 'Профиль']);
  return <><Header right={<><span class="muted sm" style="max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{me.user.name}</span><button class="btn xs ghost" onClick={out}>Выйти</button></>} />
    <div class="wrap wide"><h1>Кабинет</h1>
      <div class="tabs" role="tablist">{tabs.map(([k, t]) => <button role="tab" aria-selected={tab === k} class={'tab' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{t}</button>)}</div>
      <div class="card">
        {tab === 'mine' && <MyBookings />}{tab === 'avail' && <Availability base="/staff/me" />}{tab === 'exc' && <Exceptions base="/staff/me" />}
        {tab === 'manual' && <Manual me={me} admin={admin} />}{tab === 'all' && <AllBookings />}{tab === 'staff' && <StaffAdmin />}{tab === 'avail2' && <AdminAvail />}
        {tab === 'types' && <TypesAdmin />}{tab === 'settings' && <SettingsAdmin />}{tab === 'profile' && <Profile me={me} reload={load} />}
      </div></div></>;
}
