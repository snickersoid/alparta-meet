import { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

export function setTheme(t: string) {
  try { t ? localStorage.setItem('am-theme', t) : localStorage.removeItem('am-theme'); } catch {}
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
}
export function curTheme() {
  const d = document.documentElement.dataset.theme;
  if (d) return d;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
export function ThemeBtn() {
  const [t, st] = useState(curTheme());
  return <button class="icon" aria-label={t === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'} title="Тема"
    onClick={() => { const n = t === 'dark' ? 'light' : 'dark'; setTheme(n); st(n); }}>{t === 'dark' ? '☀' : '☾'}</button>;
}
export function Header({ right }: { right?: ComponentChildren }) {
  return <header class="hdr">
    <a class="logo" href="/" aria-label="ALPARTA — запись на звонок">
      <img src="/mark-96.png" alt="" width="30" height="30" />
      <img class="w w-light" src="/word-sm-300.png" alt="Alparta" />
      <img class="w w-dark" src="/word-white-300.png" alt="Alparta" />
    </a>
    <div class="row" style="flex:none;flex-wrap:nowrap;align-items:center">{right}<ThemeBtn /></div>
  </header>;
}
export function Spinner() { return <div class="center" style="padding:30px" role="status" aria-label="Загрузка"><span class="spin" /></div>; }
export function Ava({ s, size }: { s: any; size?: number }) {
  const st = size ? `width:${size}px;height:${size}px` : '';
  if (s?.photo_url) return <img class="ava" style={st} src={s.photo_url} alt="" />;
  return <div class="ava" style={st} aria-hidden="true">{(s?.name || '?').trim().slice(0, 1).toUpperCase()}</div>;
}
let toastT: any;
export function toast(msg: string) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg; el.style.display = 'block';
  clearTimeout(toastT); toastT = setTimeout(() => { el!.style.display = 'none'; }, 3500);
}
export function Modal({ children, onClose, title }: { children: ComponentChildren; onClose: () => void; title: string }) {
  return <div class="modal" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div class="card" role="dialog" aria-modal="true" aria-label={title}>{children}</div>
  </div>;
}
export const copy = async (t: string) => { try { await navigator.clipboard.writeText(t); toast('Скопировано'); } catch { toast(t); } };
