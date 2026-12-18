// node e2e/shots.mjs <baseUrl> <outDir> [adminLogin adminPassword]  (requires playwright-core and chromium)
import { chromium } from 'playwright-core'; import fs from 'node:fs';
const [base, out, login, pass] = [process.argv[2], process.argv[3], process.argv[4], process.argv[5]];
fs.mkdirSync(out, { recursive: true });
const exe = process.env.CHROMIUM_PATH || undefined;
const br = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const log = []; let fail = 0;
const check = (c, m) => { log.push((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
for (const [name, w, h] of [['desktop', 1280, 900], ['mobile', 390, 800]]) {
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark' && name === 'mobile') continue;
    const ctx = await br.newContext({ viewport: { width: w, height: h }, colorScheme: theme, locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
    const pg = await ctx.newPage(); const t = `${name}-${theme}`;
    pg.on('pageerror', (e) => check(false, 'JS error ' + e.message));
    await pg.goto(base + '/'); await pg.waitForSelector('.type');
    check(!(await pg.textContent('body')).includes('Сервис запускается'), t + ': нет заглушки');
    await pg.screenshot({ path: `${out}/${t}-1-types.png`, fullPage: true });
    const sw = await pg.evaluate(() => document.documentElement.scrollWidth); check(sw <= w, `${t}: нет горизонтального скролла (${sw}<=${w})`);
    await pg.click('.type >> nth=0'); await pg.waitForSelector('.day.has'); await pg.waitForSelector('.time');
    await pg.screenshot({ path: `${out}/${t}-2-slots.png`, fullPage: true });
    await pg.click('.time >> nth=1'); await pg.waitForSelector('#f-name');
    await pg.click('button.btn.block'); await pg.screenshot({ path: `${out}/${t}-3-form-errors.png`, fullPage: true });
    await pg.fill('#f-name', 'ТЕСТ Фронтенд (не звонить)'); await pg.fill('#f-phone', '89991234567');
    check((await pg.inputValue('#f-phone')) === '+7 (999) 123-45-67', t + ': маска телефона');
    await pg.fill('#f-email', 'ivan@example.ru'); await pg.fill('#f-co', 'test.alparta.ru'); await pg.fill('#f-cm', 'Хочу подключить мониторинг цен');
    await pg.check('input[type=checkbox]'); await pg.screenshot({ path: `${out}/${t}-4-form.png`, fullPage: true });
    await pg.click('button.btn.block'); await pg.waitForSelector('.ok-ic', { timeout: 15000 });
    await pg.screenshot({ path: `${out}/${t}-5-done.png`, fullPage: true });
    check(await pg.isVisible('text=Добавить в календарь'), t + ': экран подтверждения');
    const sw2 = await pg.evaluate(() => document.documentElement.scrollWidth); check(sw2 <= w, `${t}: подтверждение без гор. скролла`);
    if (theme === 'light') {
      const href = await pg.getAttribute('a:has-text("Перенести")', 'href');
      await pg.goto(base + href.replace('?a=reschedule', '')); await pg.waitForSelector('text=Ваша запись');
      await pg.screenshot({ path: `${out}/${t}-6-manage.png`, fullPage: true });
      await pg.click('text=Перенести >> nth=0'); await pg.waitForSelector('.time'); await pg.screenshot({ path: `${out}/${t}-7-resched.png`, fullPage: true });
      await pg.click('.time >> nth=2'); await pg.click('button:has-text("Перенести")'); await pg.waitForSelector('text=Готово, встреча перенесена');
      await pg.click('button:has-text("Отменить")'); await pg.click('button:has-text("Да, отменить")'); await pg.waitForSelector('text=Запись отменена');
      await pg.screenshot({ path: `${out}/${t}-8-cancelled.png`, fullPage: true }); check(true, t + ': перенос и отмена');
      await pg.goto(base + '/embed'); await pg.waitForSelector('.type'); await pg.screenshot({ path: `${out}/${t}-9-embed.png`, fullPage: true });
      check(!(await pg.isVisible('header.hdr')), t + ': /embed без шапки');
      const demo = base + '/__widget_demo.html';
      await pg.setContent(`<h1 style="font-family:sans-serif">Страница клиента</h1><p>Текст сайта…</p><script src="${base}/widget.js"></script>`, { waitUntil: 'load' });
      await pg.waitForSelector('.am-fab'); await pg.screenshot({ path: `${out}/${t}-10-widget-button.png` });
      await pg.click('.am-fab'); await pg.waitForSelector('.am-ov.on iframe'); await pg.waitForTimeout(1500);
      await pg.screenshot({ path: `${out}/${t}-11-widget-modal.png` }); check(true, t + ': виджет открывается');
    }
    if (login && theme === 'light') {
      await pg.goto(base + '/admin'); await pg.waitForSelector('#lg'); await pg.screenshot({ path: `${out}/${t}-12-login.png` });
      await pg.fill('#lg', login); await pg.fill('#pw', pass); await pg.click('button.btn.block'); await pg.waitForSelector('.tabs');
      for (const [i, tab] of ['Мои встречи', 'Моё время', 'Исключения', 'Записать клиента', 'Все встречи', 'Сотрудники', 'Расписания', 'Типы встреч', 'Настройки', 'Профиль'].entries()) {
        const el = pg.locator(`.tab:has-text("${tab}")`); if (!(await el.count())) continue; await el.first().click(); await pg.waitForTimeout(700);
        await pg.screenshot({ path: `${out}/${t}-13-cab-${String(i).padStart(2, '0')}.png`, fullPage: true });
        const s3 = await pg.evaluate(() => document.documentElement.scrollWidth); check(s3 <= w, `${t}: кабинет «${tab}» без гор. скролла (${s3})`);
      }
    }
    await ctx.close();
  }
}
await br.close(); console.log(log.join('\n')); process.exit(fail ? 1 : 0);
