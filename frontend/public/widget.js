/* ALPARTA Meet - booking widget. Embed: <script src="https://meet.alparta.ru/widget.js" async></script>
   Optional: data-text="Записаться на звонок" data-type="intro-30" data-color="#0a5bd8" data-position="right|left" */
(function () {
  var s = document.currentScript || (function () { var a = document.getElementsByTagName('script'); return a[a.length - 1]; })();
  var origin = new URL(s.src).origin;
  var text = s.getAttribute('data-text') || 'Записаться на звонок';
  var color = s.getAttribute('data-color') || '#0a5bd8';
  var type = s.getAttribute('data-type');
  var left = s.getAttribute('data-position') === 'left';
  if (window.__alpartaMeet) return; window.__alpartaMeet = true;
  var css = document.createElement('style');
  css.textContent = '.am-fab{position:fixed;bottom:20px;' + (left ? 'left' : 'right') + ':20px;z-index:2147483000;min-height:52px;padding:0 22px;border:0;border-radius:30px;background:' + color + ';color:#fff;font:700 16px/1 system-ui,Manrope,sans-serif;cursor:pointer;box-shadow:0 8px 24px rgba(10,40,100,.35)}.am-fab:hover{filter:brightness(1.1)}.am-fab:focus-visible{outline:3px solid #18b0f5;outline-offset:2px}' +
    '.am-ov{position:fixed;inset:0;background:rgba(5,12,30,.6);z-index:2147483001;display:none;align-items:center;justify-content:center;padding:12px}.am-ov.on{display:flex}' +
    '.am-box{position:relative;width:100%;max-width:760px;height:min(760px,94vh);background:#fff;border-radius:16px;overflow:hidden}.am-box iframe{width:100%;height:100%;border:0}' +
    '.am-x{position:absolute;top:6px;right:8px;width:40px;height:40px;border:0;border-radius:20px;background:rgba(15,27,51,.08);font-size:22px;cursor:pointer;z-index:2;color:#0f1b33}' +
    '@media(max-width:600px){.am-ov{padding:0}.am-box{height:100%;max-width:none;border-radius:0}}';
  document.head.appendChild(css);
  var b = document.createElement('button'); b.className = 'am-fab'; b.type = 'button'; b.textContent = text; b.setAttribute('aria-haspopup', 'dialog');
  var ov = document.createElement('div'); ov.className = 'am-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', text);
  ov.innerHTML = '<div class="am-box"><button class="am-x" type="button" aria-label="Закрыть">×</button></div>';
  var box = ov.firstChild, fr = null;
  function open() {
    if (!fr) {
      fr = document.createElement('iframe'); fr.title = text; fr.allow = 'clipboard-write';
      var q = []; if (type) q.push('type=' + encodeURIComponent(type));
      try { q.push('ref=' + encodeURIComponent(location.href)); } catch (e) {}
      fr.src = origin + '/embed' + (q.length ? '?' + q.join('&') : ''); box.appendChild(fr);
    }
    ov.classList.add('on'); document.documentElement.style.overflow = 'hidden';
  }
  function close() { ov.classList.remove('on'); document.documentElement.style.overflow = ''; b.focus(); }
  b.addEventListener('click', open);
  ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
  box.firstChild.addEventListener('click', close);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && ov.classList.contains('on')) close(); });
  function mount() { document.body.appendChild(b); document.body.appendChild(ov); }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
  window.AlpartaMeet = { open: open, close: close };
  // external buttons: <a data-alparta-meet>
  document.addEventListener('click', function (e) { var t = e.target.closest && e.target.closest('[data-alparta-meet]'); if (t) { e.preventDefault(); open(); } });
})();
