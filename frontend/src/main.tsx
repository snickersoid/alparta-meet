import { render } from 'preact';
import './styles.css';
import { BookingFlow } from './booking';
import { Manage } from './manage';
import { Cabinet } from './cabinet';
import { Header } from './common';

function App() {
  const p = location.pathname.replace(/\/+$/, '') || '/';
  if (p === '/admin' || p.startsWith('/admin/') || p === '/cabinet') return <Cabinet />;
  const m = p.match(/^\/(?:b|cancel|reschedule)\/([^/]+)$/);
  if (m) {
    if (p.startsWith('/cancel/') && !location.search) history.replaceState(null, '', `/b/${m[1]}?a=cancel`);
    if (p.startsWith('/reschedule/') && !location.search) history.replaceState(null, '', `/b/${m[1]}?a=reschedule`);
    return <><Header /><div class="wrap"><Manage token={m[1]} /></div></>;
  }
  if (p === '/embed') { document.body.classList.add('embed'); return <div class="embed"><div class="wrap"><BookingFlow embed /></div></div>; }
  return <><Header /><div class="wrap"><BookingFlow /></div>
    <footer class="center muted sm" style="padding:0 16px 24px">ALPARTA · звонок проходит в Яндекс Телемосте</footer></>;
}
render(<App />, document.getElementById('app')!);
