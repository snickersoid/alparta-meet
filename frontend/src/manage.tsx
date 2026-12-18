import { useEffect, useState } from 'preact/hooks';
import { get, post, detectTz, fmtDT, tzLabel } from './api';
import { Slots, Done } from './booking';
import { Spinner } from './common';

export function Manage({ token, embed }: { token: string; embed?: boolean }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [mode, setMode] = useState<string>(new URLSearchParams(location.search).get('a') || '');
  const [tz, setTz] = useState(detectTz());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState('');
  const [pick, setPick] = useState<any>(null);
  const load = () => get(`/bookings/${token}`).then(setD).catch((e) => setErr(e.status === 404 ? 'Запись не найдена. Возможно, ссылка неверна.' : e.message));
  useEffect(() => { load(); }, [token]);
  if (err) return <div class="card center"><h2>Не получилось открыть запись</h2><p class="err" role="alert">{err}</p><a class="btn sec" href="/">Записаться заново</a></div>;
  if (!d) return <Spinner />;
  const b = d.booking;
  const cancelled = b.status === 'cancelled';
  const doCancel = async () => {
    setBusy(true); setErr('');
    try { await post(`/bookings/${token}/cancel`, { reason: reason || undefined }); setMode(''); setFlash('Запись отменена. Будем рады видеть вас снова.'); await load(); }
    catch (e: any) { setFlash(e.message); } finally { setBusy(false); }
  };
  const doResched = async () => {
    setBusy(true);
    try { await post(`/bookings/${token}/reschedule`, { start: pick.start, tz }); setPick(null); setMode(''); setFlash('Готово, встреча перенесена.'); await load(); }
    catch (e: any) { setFlash(e.code === 'slot_taken' ? 'Это время только что заняли — выберите другое.' : e.message); setPick(null); } finally { setBusy(false); }
  };
  return <div class="card">
    {flash && <p class="badge ok" role="status" style="font-size:14px;margin-bottom:12px">{flash}</p>}
    {cancelled ? <div class="center"><h2>Запись отменена</h2>
      <p class="muted">Была назначена на {fmtDT(b.start, tz)} ({tzLabel(tz)}).</p><a class="btn" href="/">Записаться на другое время</a></div> :
      mode === 'cancel' ? <div><h1>Отменить звонок?</h1><p class="muted">{fmtDT(b.start, tz)} ({tzLabel(tz)}) — {b.type?.title}</p>
        <label for="rs">Причина (необязательно)</label><textarea id="rs" value={reason} onInput={(e: any) => setReason(e.target.value)} />
        <div class="row" style="margin-top:14px"><button class="btn red" disabled={busy} onClick={doCancel}>Да, отменить</button><button class="btn ghost" onClick={() => setMode('')}>Оставить запись</button></div></div> :
      mode === 'reschedule' ? (pick ? <div><h1>Подтвердите перенос</h1><p>Новое время: <b>{fmtDT(pick.start, tz)}</b> ({tzLabel(tz)})</p>
        <div class="row"><button class="btn" disabled={busy} onClick={doResched}>{busy ? 'Переносим…' : 'Перенести'}</button><button class="btn ghost" onClick={() => setPick(null)}>Другое время</button></div></div> :
        <div><button class="back" onClick={() => setMode('')}>← Назад</button><h1>Выберите новое время</h1><p class="muted">Сейчас: {fmtDT(b.start, tz)}</p>
          <Slots type={b.type} tz={tz} setTz={setTz} onPick={setPick} /></div>) :
      <div><Done b={{ ...b, token }} tz={tz} onManage={false} title="Ваша запись" />
        <p class="muted center sm">Часовой пояс: {tzLabel(tz)}</p>
        {d.can_reschedule !== false && <div class="row" style="margin-top:10px"><button class="btn ghost" onClick={() => setMode('reschedule')}>Перенести</button>{d.can_cancel !== false && <button class="btn ghost" onClick={() => setMode('cancel')}>Отменить</button>}</div>}
      </div>}
  </div>;
}
