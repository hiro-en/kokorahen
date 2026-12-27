// ボットだけの通しテスト：TV 1 枚にボットを 4 体足して、ロビー → 3 問 → 表彰まで進める
// 使い方は playtest.cjs と同じ（PORT / SHOTS / CHANNEL / PEER / BASE が使える）
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.env.SHOTS || path.join(__dirname, 'shots');
const PORT = Number(process.env.PORT || 8766);
const BASE = process.env.BASE || `http://localhost:${PORT}/`;
const Q = (process.env.PEER === 'public' ? '' : 'peerhost=localhost&peerport=9000&') + `n=${process.env.N || 3}&pt=5&tt=5`;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
function check(cond, msg) {
  if (!cond) throw new Error('NG: ' + msg);
  log('OK:', msg);
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((ok) => server.listen(PORT, ok));
  const browser = await chromium.launch({ channel: process.env.CHANNEL || 'msedge', headless: true });
  const errors = [];
  const tv = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  tv.on('pageerror', (e) => errors.push(e.message));
  const shot = (name) => tv.screenshot({ path: path.join(SHOTS, name + '.png') });
  const hostState = () => tv.evaluate(() => JSON.parse(localStorage.getItem('kokora.host')).S);

  await tv.goto(`${BASE}?${Q}`);
  await tv.click('#mk');
  await tv.waitForSelector('#addbot');
  await tv.click('#fsbtn');
  await tv.waitForTimeout(500);
  const fsOk = await tv.evaluate(() => !!document.fullscreenElement && document.querySelector('#fsbtn').textContent.includes('やめる'));
  await shot('19b-tv-lobby-fullscreen');
  for (let i = 0; i < 4; i++) await tv.click('#addbot');
  check((await tv.textContent('#pcount')).trim() === '4', 'ボットを 4 体足せた');
  check((await tv.locator('.slots li.bot').count()) === 4, 'ロビーにボットの印が出た');
  await tv.waitForTimeout(500);
  await shot('20-tv-lobby-bots');
  // 1 体外して足し直す
  await tv.locator('.slots li.bot button').first().click();
  check((await tv.textContent('#pcount')).trim() === '3', 'ボットを外せた');
  await tv.click('#addbot');
  check((await tv.textContent('#pcount')).trim() === '4', '足し直せた');

  await tv.click('#start');
  for (let n = 1; n <= Number(process.env.N || 3); n++) {
    await tv.waitForSelector('.phase-predict', { timeout: 20000 });
    if (n === 2) {
      // 途中で TV を読み込み直しても、ボットは残って動き続ける
      await tv.reload();
      await tv.waitForSelector('.phase-predict, .phase-tap');
    }
    await tv.waitForSelector('.phase-reveal', { timeout: 30000 });
    if (n === 1) {
      check(fsOk, '全画面ボタンで全画面になった');
      const bgm = await tv.evaluate(() => window.K.sfx.bgmState());
      check(bgm.loaded && bgm.playing, 'BGM のファイルを読み込んで再生を始めた');
      await tv.waitForSelector('#vboard li.top', { timeout: 10000 });
      await tv.waitForTimeout(3200);
      await shot('20-tv-bots-voteboard');
      check(true, '票数の発表が出た');
    }
    await tv.waitForSelector('.ov.done', { timeout: 40000 });
    const s = await hostState();
    log('第' + n + '問', s.q.cat, s.q.type, s.q.title, s.result.success ? '成功' : '失敗');
    check(Object.keys(s.result.votes).length === 4, '第' + n + '問：ボット 4 体が予想した');
    check(Object.keys(s.result.taps).length === 4, '第' + n + '問：ボット 4 体がタップした');
    await tv.waitForTimeout(600);
    await shot('21-tv-bots-reveal-' + n + '-' + (s.q.cat || ''));
    await tv.keyboard.press('Space');
  }
  await tv.waitForSelector('.final .award', { timeout: 10000 });
  await tv.waitForTimeout(2000);
  await shot('22-tv-bots-final');
  await tv.keyboard.press('Space');
  await tv.waitForSelector('.final.rank .rankcol', { timeout: 10000 });
  await tv.waitForTimeout(4500);
  await shot('23-tv-bots-rank');
  check((await tv.locator('.rankcol').count()) === 3, 'ランキング発表が 3 列出た');
  check(errors.length === 0, 'ページのエラーなし' + (errors.length ? '\n' + errors.join('\n') : ''));
  await browser.close();
  server.close();
  log('すべて通った');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
