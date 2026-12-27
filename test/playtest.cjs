// 通しプレイの自動テスト：TV 1 枚 + スマホ 4 枚で、ロビー → 3 問 → 表彰まで遊ぶ
// 先に別の窓で `npx peer --port 9000` を動かしておく。使い方は README を参照
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.env.SHOTS || path.join(__dirname, 'shots');
const PORT = Number(process.env.PORT || 8765);
// BASE に公開 URL を入れると、公開済みのページで試す
const BASE = process.env.BASE || `http://localhost:${PORT}/`;
// PEER=public を付けると、本番と同じ PeerJS の公開サーバーで試す
const Q = (process.env.PEER === 'public' ? '' : 'peerhost=localhost&peerport=9000&') + 'n=3&pt=6&tt=6&ct=30&cats=border,spectrum,seat';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const NAMES = ['たろう', 'はなこ', 'けんじ', 'みさき'];

function serve() {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p.endsWith('/')) p += 'index.html';
      const f = path.join(ROOT, p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    });
    s.listen(PORT, () => ok(s));
  });
}
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
function check(cond, msg) {
  if (!cond) throw new Error('NG: ' + msg);
  log('OK:', msg);
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const server = await serve();
  const browser = await chromium.launch({ channel: process.env.CHANNEL || 'msedge', headless: true });
  const errors = [];
  const watch = (page, tag) => {
    page.on('pageerror', (e) => errors.push(tag + ': ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push(tag + ': ' + m.text()); });
  };
  const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });

  // --- TV ---
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const tv = await tvCtx.newPage();
  watch(tv, 'tv');
  await tv.goto(`${BASE}?${Q}`);
  await shot(tv, '00-home');
  await tv.click('#mk');
  await tv.waitForSelector('.code');
  const code = (await tv.textContent('.code')).trim();
  check(/^[A-Z0-9]{4}$/.test(code), '部屋コードが出た ' + code);
  check((await tv.locator('.qr svg').count()) === 1, 'QR コードが出た');

  // --- スマホ 4 枚 ---
  const phones = [];
  for (let i = 0; i < 4; i++) {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    const page = await ctx.newPage();
    watch(page, 'phone' + i);
    await page.goto(`${BASE}?r=${code}&${Q}`);
    if (i === 0) await shot(page, '01-phone-join');
    await page.fill('#jname', NAMES[i]);
    await page.tap('#jf button');
    phones.push(page);
  }
  await tv.waitForFunction(() => document.querySelector('#pcount') && document.querySelector('#pcount').textContent === '4', null, { timeout: 30000 });
  check(true, '4 人がロビーに入った');
  await phones[0].waitForSelector('.v-lobby');
  await tv.waitForTimeout(600);
  await shot(tv, '02-tv-lobby');
  await shot(phones[0], '03-phone-lobby');

  const pids = await Promise.all(phones.map((p) => p.evaluate(() => localStorage.getItem('kokora.pid'))));
  const hostState = () => tv.evaluate(() => JSON.parse(localStorage.getItem('kokora.host')).S);

  async function playQuestion(n, opts) {
    opts = opts || {};
    // 予想
    await Promise.all(phones.map((p) => p.waitForSelector('.v-predict .vote', { timeout: 20000 })));
    for (let i = 0; i < 4; i++) await phones[i].locator('.vote', { hasText: 'みさき' }).tap(); // 全員「みさき」がズレると予想
    await tv.waitForTimeout(250);
    if (n === 1) { await shot(tv, '04-tv-predict'); await shot(phones[0], '05-phone-predict'); }
    // タップ
    await Promise.all(phones.map((p) => p.waitForSelector('.v-tap .pad', { timeout: 20000 })));
    const st = await hostState();
    log('第' + n + '問', st.q.type, st.q.title);
    if (opts.reload) {
      await phones[1].reload();
      await phones[1].waitForSelector('.v-tap .pad', { timeout: 20000 });
      const me = (await phones[1].textContent('#phme')).replace('名前を変える', '').trim();
      check(me === NAMES[1], 'リロードしたスマホが同じ名前で戻った（' + me + '）');
      check((await phones[1].evaluate(() => localStorage.getItem('kokora.pid'))) === pids[1], 'リロード後もプレイヤー ID が同じ');
    }
    for (let i = 0; i < 4; i++) {
      const box = await phones[i].locator('.pad .fig-area').boundingBox();
      // 3 人は近くに、みさきだけ遠くに置く
      const fx = i === 3 ? 0.9 : 0.42 + i * 0.03;
      const fy = i === 3 ? 0.85 : 0.4 + i * 0.02;
      await phones[i].touchscreen.tap(box.x + box.width * fx, box.y + box.height * fy);
      if (i === 0) await phones[0].touchscreen.tap(box.x + box.width * 0.4, box.y + box.height * 0.42); // 置き直し
    }
    await phones[0].waitForSelector('.pad .pin.mine');
    await shot(phones[0], '06-phone-tap-' + n + '-' + st.q.type);
    if (n === 1) await shot(tv, '07-tv-tap');
    // 公開
    await tv.waitForSelector('.phase-reveal', { timeout: 20000 });
    await tv.waitForTimeout(2600);
    await shot(tv, '08-tv-drop-' + n);
    await tv.waitForSelector('.ov.show-stamp', { timeout: 20000 });
    await tv.waitForTimeout(400);
    await shot(tv, '09-tv-stamp-' + n);
    await tv.waitForSelector('.ov.done', { timeout: 20000 });
    await phones[0].waitForSelector('.v-reveal .res-team', { timeout: 10000 });
    await tv.waitForTimeout(900);
    await shot(tv, '10-tv-reveal-' + n + '-' + st.q.type);
    if (n === 1) { await shot(phones[0], '11-phone-result'); await shot(phones[3], '12-phone-result-far'); }
    const s2 = await hostState();
    check(Object.keys(s2.result.taps).length === 4, '第' + n + '問：4 人のタップが届いた');
    check(s2.result.far.length === 1 && s2.result.far[0] === pids[3], '第' + n + '問：いちばん遠いのは「みさき」');
    check(s2.result.success === false, '第' + n + '問：範囲外がいるので失敗の判定');
    check(s2.players.length === 4, '第' + n + '問：プレイヤーは 4 人のまま');
    check(s2.players.filter((p) => p.id !== pids[3] || true).every((p) => p.score === n), '第' + n + '問：予想が当たった全員に +1（計 ' + n + ' 点）');
    await tv.waitForTimeout(3600);
    if (n === 1) await shot(tv, '13-tv-excuse-over');
  }

  await tv.keyboard.press('Space'); // はじめる
  // お題の募集：1 人だけ書いて、しめきる
  await tv.waitForSelector('.collect');
  await phones[2].waitForSelector('#ctitle');
  await phones[2].fill('#ctitle', 'このメンバーで無人島。何日もつ？');
  await phones[2].fill('#cleft', '1 日');
  await phones[2].fill('#cright', '1 年');
  await shot(phones[2], '18-phone-collect');
  await phones[2].click('#cf button[type=submit]');
  await tv.waitForFunction(() => document.querySelectorAll('#plist em.done').length === 1, null, { timeout: 10000 });
  await shot(tv, '19-tv-collect');
  check(true, 'スマホで書いたお題が TV に届いた');
  await tv.keyboard.press('Space'); // しめきって始める
  await tv.waitForSelector('.phase-predict');
  const deck = await tv.evaluate(() => JSON.parse(localStorage.getItem('kokora.host')).S.deck);
  check(deck.some((q) => q.title === 'このメンバーで無人島。何日もつ？' && q.left === '1 日' && q.by), '集めたお題が出題に入った');
  await playQuestion(1);
  await tv.keyboard.press('Space');
  await playQuestion(2, { reload: true });
  await tv.click('#next');
  // 第 3 問の途中で TV も読み込み直してみる
  await Promise.all(phones.map((p) => p.waitForSelector('.v-predict .vote', { timeout: 20000 })));
  await tv.reload();
  await tv.waitForSelector('.phase-predict');
  await tv.waitForFunction(() => document.querySelectorAll('#plist li:not(.off)').length === 4, null, { timeout: 30000 });
  check(true, 'TV を読み込み直しても、4 人が自動でつながり直した');
  await playQuestion(3);
  await tv.keyboard.press('Space');
  await tv.waitForSelector('.final .award', { timeout: 10000 });
  await phones[0].waitForSelector('.v-final');
  await tv.waitForTimeout(2200);
  await shot(tv, '14-tv-final');
  await shot(phones[0], '15-phone-final');
  const awards = await tv.locator('.award-name').allTextContents();
  log('表彰:', awards.join(' / '));
  check(awards[1].includes('みさき'), 'ズレ王は「みさき」');
  check((await tv.textContent('.final-count b')).trim() === '0', '成功数 0 / 3 が出た');

  // もう一度 → ロビーに戻る
  await tv.click('#torank');
  await tv.waitForSelector('.final.rank .rankcol');
  await tv.waitForTimeout(3500);
  await shot(tv, '16-tv-rank');
  await tv.click('#again');
  await tv.waitForSelector('.lobby');
  // 参加したあとの名前の変更
  await phones[1].click('#phme');
  await phones[1].fill('#rnname', 'あらため');
  await shot(phones[1], '17-phone-rename');
  await phones[1].click('#rnf button[type=submit]');
  await tv.waitForFunction(() => document.querySelector('#slots').textContent.includes('あらため'), null, { timeout: 10000 });
  check(true, 'スマホで名前を変えると TV に出た');
  check((await tv.textContent('#pcount')).trim() === '4', '「もう一度」で同じ 4 人のままロビーに戻った');

  check(errors.length === 0, 'ページのエラーなし' + (errors.length ? '\n' + errors.join('\n') : ''));
  await browser.close();
  server.close();
  log('すべて通った。スクリーンショット:', SHOTS);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
