// TV（ホスト）側。ゲームの状態はすべてここで持ち、変わるたびにスマホ全員へまるごと送る
(function () {
  const K = window.K;
  const $ = K.$;
  const esc = K.esc;

  const STAGE = { w: 1380, h: 860 };
  const RECT = { body: { x: 320, y: 50, w: 740, h: 740 }, line: { x: 140, y: 370, w: 1100, h: 120 } };
  const DEF = { n: 10, tolLine: 10, tolBody: 12, tPredict: 12, tTap: 12, tCollect: 60 };
  const MAX_PLAYERS = 8;
  const LS = 'kokora.host';

  K.startHost = function (code) {
    let S = null;
    try {
      const sv = JSON.parse(localStorage.getItem(LS) || 'null');
      if (sv && sv.code === code && Date.now() - sv.at < 3 * 3600e3) S = sv.S;
    } catch (e) {}
    if (!S) {
      S = { code, phase: 'lobby', players: [], qIndex: -1, deck: [], q: null, votes: {}, taps: {}, result: null, revealDone: false, history: [], settings: Object.assign({}, DEF), custom: '' };
    }
    S.settings = Object.assign({}, DEF, S.settings);
    S.submits = S.submits || {};
    // お題の募集の秒数（?ct=0 で募集しない）
    if (K.params.get('ct') != null && Number(K.params.get('ct')) >= 0) S.settings.tCollect = Number(K.params.get('ct'));
    // テスト用に URL からも変えられる（?n=3&pt=4&tt=4&et=3）
    [['n', 'n'], ['pt', 'tPredict'], ['tt', 'tTap']].forEach(([k, f]) => {
      const v = Number(K.params.get(k));
      if (K.params.get(k) && v > 0) S.settings[f] = v;
    });
    // 出す分類をしぼる（?cats=border,seat）
    if (K.params.get('cats')) {
      const want = K.params.get('cats').split(',');
      S.cats = {};
      K.CATS.forEach((c) => (S.cats[c.key] = want.includes(c.key)));
    }
    const catOn = (k) => !S.cats || S.cats[k] !== false;
    S.players.forEach((p) => (p.connected = !!p.bot));

    const conns = {};
    const seen = {};
    let peer = null;
    let deadline = 0;
    let phaseDur = 0;
    let revealTk = 0;
    let lastTickSec = -1;
    let fig = null;

    document.body.addEventListener('pointerdown', () => K.sfx.enable(), true);
    document.body.addEventListener('keydown', () => K.sfx.enable(), true);

    $('#app').innerHTML = '<div id="tv"><div class="tv-bg"></div><section id="scr"></section><div class="tv-net" id="net" hidden></div></div>';
    const tv = $('#tv');
    function fit() {
      const s = Math.min(innerWidth / 1920, innerHeight / 1080);
      tv.style.transform = 'translate(' + (innerWidth - 1920 * s) / 2 + 'px,' + (innerHeight - 1080 * s) / 2 + 'px) scale(' + s + ')';
    }
    addEventListener('resize', fit);
    fit();

    // 全画面（F キーでも切りかえられる）
    const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
    function toggleFs() {
      const d = document.documentElement;
      try {
        if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        else (d.requestFullscreen || d.webkitRequestFullscreen).call(d);
      } catch (e) {}
    }
    function fsLabel() {
      const b = $('#fsbtn');
      if (!b) return;
      b.hidden = !(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
      b.innerHTML = (fsEl() ? '全画面をやめる' : '全画面にする') + '<small>F キー</small>';
    }
    document.addEventListener('fullscreenchange', () => { fsLabel(); fit(); });
    document.addEventListener('webkitfullscreenchange', () => { fsLabel(); fit(); });

    const player = (id) => S.players.find((p) => p.id === id);
    // 公開の演出が終わるまでは、今回の +1 を点数に見せない（結果が先に分かってしまうため）
    const shownScore = (p) => p.score - (S.phase === 'reveal' && !S.revealDone && S.result && S.result.hits.includes(p.id) ? 1 : 0);
    const tol = () => (S.q && S.q.type === 'body' ? S.settings.tolBody : S.settings.tolLine) / 100;
    const joinUrl = () => K.baseUrl() + '?r=' + code + K.carry();

    // ---------- 通信 ----------
    function setNet(msg) {
      const el = $('#net');
      el.hidden = !msg;
      el.textContent = msg || '';
    }
    function openPeer() {
      const me = (peer = new Peer(K.PREFIX + code, K.peerOptions()));
      me.on('open', () => setNet(''));
      me.on('connection', wire);
      me.on('disconnected', () => {
        if (peer === me) setNet('通信サーバーにつなぎ直しています');
      });
      me.on('error', (e) => {
        if (e.type === 'peer-unavailable') return;
        if (e.type === 'unavailable-id') setNet('部屋コード ' + code + ' を準備しています');
        else setNet('通信サーバーにつながりません。ネットワークを確認してください');
      });
    }
    // 切れたら自動でつなぎ直す。スマホとの直接の通信は生きていることが多いので、作り直すのは最後の手段
    setInterval(() => {
      if (!peer || peer.destroyed) openPeer();
      else if (peer.disconnected) {
        try { peer.reconnect(); } catch (e) {}
      }
      const now = Date.now();
      let dirty = false;
      S.players.forEach((p) => {
        if (p.bot) return;
        const c = conns[p.id];
        if (c && c.open) {
          try { c.send({ t: 'ping' }); } catch (e) {}
        }
        const alive = !!(c && c.open) && now - (seen[p.id] || 0) < 9000;
        if (p.connected !== alive) {
          p.connected = alive;
          dirty = true;
        }
      });
      if (dirty) changed();
    }, 2000);
    openPeer();

    function wire(c) {
      let pid = null;
      c.on('data', (m) => {
        if (!m || typeof m !== 'object') return;
        if (m.t === 'hello') {
          pid = String(m.pid || '').slice(0, 40);
          if (pid) join(pid, m.name, c);
          return;
        }
        if (!pid || conns[pid] !== c) return;
        seen[pid] = Date.now();
        if (m.t === 'vote') onVote(pid, m.target);
        else if (m.t === 'tap') onTap(pid, m.x, m.y);
        else if (m.t === 'rename') onRename(pid, m.name);
        else if (m.t === 'submit') onSubmit(pid, m);
      });
      c.on('close', () => {
        if (pid && conns[pid] === c) {
          delete conns[pid];
          const p = player(pid);
          if (p) p.connected = false;
          changed();
        }
      });
      c.on('error', () => {});
    }

    function cleanName(name, selfId) {
      let n = Array.from(String(name || '').replace(/\s+/g, ' ').trim()).slice(0, 8).join('') || 'ななし';
      let base = n;
      let i = 2;
      while (S.players.some((p) => p.id !== selfId && p.name === n)) n = Array.from(base).slice(0, 7).join('') + i++;
      return n;
    }
    // 参加したあとの名前の変更。主役になっている問題の文も直す
    function onRename(pid, name) {
      const p = player(pid);
      if (!p || !String(name || '').trim()) return;
      p.name = cleanName(name, pid);
      if (S.q && S.q.subject === pid && S.deck[S.qIndex]) {
        S.q.title = S.deck[S.qIndex].title.replace('{name}', p.name);
        const el = $('.qtitle span');
        if (el) el.textContent = S.q.title;
      }
      changed();
    }
    function join(pid, name, c) {
      let p = player(pid);
      if (!p) {
        if (S.players.length >= MAX_PLAYERS) {
          try { c.send({ t: 'full' }); } catch (e) {}
          return;
        }
        const used = S.players.map((x) => x.color);
        const color = K.COLORS.find((col) => !used.includes(col)) || K.COLORS[0];
        p = { id: pid, name: cleanName(name, pid), color, score: 0, far: 0, voted: 0, dsum: 0, dn: 0, connected: true };
        S.players.push(p);
        K.sfx.join();
      } else if (name) {
        p.name = cleanName(name, pid);
      }
      const old = conns[pid];
      conns[pid] = c;
      if (old && old !== c) {
        try { old.close(); } catch (e) {}
      }
      p.connected = true;
      seen[pid] = Date.now();
      changed();
    }

    // ---------- ボット（1 人で試すとき用。TV の中だけで動き、通信はしない） ----------
    function addBot() {
      if (S.phase !== 'lobby' || S.players.length >= MAX_PLAYERS) return;
      // 頭文字で見分けられるように A〜H を付ける
      const nm = 'ABCDEFGH'.split('').map((c) => c + 'ボット').find((n) => !S.players.some((p) => p.name === n));
      const used = S.players.map((x) => x.color);
      const color = K.COLORS.find((col) => !used.includes(col)) || K.COLORS[0];
      S.players.push({ id: 'bot-' + Math.random().toString(36).slice(2, 10), name: cleanName(nm, null), color, score: 0, far: 0, voted: 0, dsum: 0, dn: 0, connected: true, bot: true });
      K.sfx.join();
      changed();
    }
    // だいたい -1〜1 に収まる、真ん中に寄った乱数
    const noise = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
    function botSpot() {
      const q = S.q;
      const wild = Math.random() < 0.18 ? 3 : 1; // ときどき大きくズレる
      if (q.type === 'body') {
        const h = q.hint || [0.5, 0.5];
        let x = h[0] + noise() * 0.16 * wild;
        if (q.mirror && Math.random() < 0.5) x = 1 - x;
        return { x, y: h[1] + noise() * 0.11 * wild };
      }
      // 横棒は、その問題ごとに「みんながだいたいこのへん」を決めて、そのまわりに置く
      if (!S.botAim || S.botAim.q !== S.qIndex) {
        const truth = q.answer != null && q.scale ? (q.answer - q.scale.min) / (q.scale.max - q.scale.min) : null;
        S.botAim = { q: S.qIndex, x: truth != null ? K.clamp(truth + (Math.random() - 0.5) * 0.3, 0.05, 0.95) : 0.25 + Math.random() * 0.5 };
      }
      return { x: S.botAim.x + noise() * 0.2 * wild, y: 0.5 };
    }
    let botPlan = {};
    let botKey = '';
    function botTick(now) {
      const key = S.qIndex + S.phase;
      if (key !== botKey) { botKey = key; botPlan = {}; }
      S.players.forEach((p) => {
        if (!p.bot) return;
        const done = S.phase === 'predict' ? S.votes[p.id] : S.taps[p.id];
        if (done) return;
        if (!botPlan[p.id]) botPlan[p.id] = Math.min(now + 1200 + Math.random() * 3500, Math.max(now + 300, deadline - 800));
        if (now < botPlan[p.id]) return;
        if (S.phase === 'predict') onVote(p.id, S.players[Math.floor(Math.random() * S.players.length)].id);
        else { const s = botSpot(); onTap(p.id, s.x, s.y); }
      });
    }

    function pub(p) {
      const voted = {};
      const tapped = {};
      Object.keys(S.votes).forEach((k) => (voted[k] = true));
      Object.keys(S.taps).forEach((k) => (tapped[k] = true));
      return {
        code,
        phase: S.phase,
        players: S.players.map((x) => ({ id: x.id, name: x.name, color: x.color, connected: x.connected, score: shownScore(x) })),
        qIndex: S.qIndex,
        total: S.deck.length || S.settings.n,
        q: S.q,
        remain: Math.max(0, deadline - Date.now()),
        dur: phaseDur,
        voted,
        tapped,
        me: { id: p.id, vote: S.votes[p.id] || null, tap: S.taps[p.id] || null, sent: S.submits[p.id] || null },
        revealDone: S.revealDone,
        result: S.phase === 'reveal' && S.revealDone ? S.result : null,
        final: S.phase === 'final' ? finalData() : null,
      };
    }
    function broadcast() {
      S.players.forEach((p) => {
        const c = conns[p.id];
        if (c && c.open) {
          try { c.send({ t: 'state', s: pub(p) }); } catch (e) {}
        }
      });
    }
    function save() {
      try { localStorage.setItem(LS, JSON.stringify({ code, at: Date.now(), S })); } catch (e) {}
    }
    function changed() {
      save();
      renderDynamic();
      broadcast();
    }

    // ---------- 進行 ----------
    function setDeadline(sec) {
      phaseDur = sec * 1000;
      deadline = Date.now() + phaseDur;
      lastTickSec = -1;
    }
    function buildDeck() {
      const n = K.clamp(Math.round(S.settings.n) || 10, 1, 30);
      // スマホから集めたお題は必ず出す
      const sent = Object.keys(S.submits).filter((id) => player(id)).map((id) => Object.assign({ type: 'line', custom: true, cat: 'custom', by: player(id).name }, S.submits[id]));
      const pick = K.shuffle(sent).concat(K.shuffle(K.parseCustom(S.custom))).slice(0, n);
      // 選ばれた分類から 1 問ずつ順番に取って、かたよらないようにする
      let keys = K.shuffle(K.CATS.map((c) => c.key).filter(catOn));
      if (!keys.length) keys = K.CATS.map((c) => c.key);
      const pools = keys.map((k) => K.shuffle(K.QUESTIONS.filter((q) => q.cat === k)));
      for (let i = 0; pick.length < n && pools.some((pl) => pl.length); i++) {
        const pool = pools[i % pools.length];
        if (pool.length) pick.push(pool.pop());
      }
      return K.shuffle(pick);
    }
    // 「この人のこと」は、主役を 1 人決めて名前を入れる。まだ主役になっていない人から選ぶ
    function withSubject(q) {
      if (!q.person) return q;
      const on = S.players.filter((p) => p.connected);
      const cand = on.length ? on : S.players;
      S.subjects = S.subjects || [];
      let fresh = cand.filter((p) => !S.subjects.includes(p.id));
      if (!fresh.length) { S.subjects = []; fresh = cand; }
      const sub = fresh[Math.floor(Math.random() * fresh.length)];
      S.subjects.push(sub.id);
      return Object.assign({}, q, { title: q.title.replace('{name}', sub.name), subject: sub.id });
    }
    function startGame() {
      if (S.players.length < 2) return;
      S.deck = [];
      S.qIndex = -1;
      S.history = [];
      S.subjects = [];
      S.submits = {};
      S.players.forEach((p) => { p.score = 0; p.far = 0; p.voted = 0; p.dsum = 0; p.dn = 0; });
      // はじめに、スマホからお題を募集する（ボットだけのときは飛ばす）
      if (S.settings.tCollect > 0 && S.players.some((p) => !p.bot)) {
        S.phase = 'collect';
        S.q = null;
        setDeadline(S.settings.tCollect);
        K.sfx.phase();
        renderPhase();
        changed();
      } else beginGame();
    }
    function beginGame() {
      S.deck = buildDeck();
      S.qIndex = -1;
      nextQuestion();
    }
    function onSubmit(pid, m) {
      if (S.phase !== 'collect') return;
      const cut = (v, n) => Array.from(String(v || '').replace(/\s+/g, ' ').trim()).slice(0, n).join('');
      const title = cut(m.title, 40);
      if (!title) delete S.submits[pid];
      else S.submits[pid] = { title, left: cut(m.left, 12) || '少ない', right: cut(m.right, 12) || '多い' };
      // 全員が書いたら、残りを短くする
      const humans = S.players.filter((p) => p.connected && !p.bot);
      if (humans.length && humans.every((p) => S.submits[p.id])) deadline = Math.min(deadline, Date.now() + 2500);
      changed();
    }
    function nextQuestion() {
      revealTk++;
      S.qIndex++;
      S.votes = {};
      S.taps = {};
      S.result = null;
      S.revealDone = false;
      if (S.qIndex >= S.deck.length) {
        S.phase = 'final';
        S.finalStep = 0;
        S.q = null;
        deadline = 0;
        K.sfx.fanfare();
      } else {
        S.q = withSubject(S.deck[S.qIndex]);
        S.phase = 'predict';
        setDeadline(S.settings.tPredict);
        K.sfx.phase();
      }
      renderPhase();
      changed();
    }
    function toTap() {
      S.phase = 'tap';
      setDeadline(S.settings.tTap);
      K.sfx.phase();
      renderPhase();
      changed();
    }
    function toReveal() {
      S.phase = 'reveal';
      deadline = 0;
      S.result = computeResult();
      const R = S.result;
      S.history.push(R.success);
      R.far.forEach((id) => { const p = player(id); if (p) p.far++; });
      R.hits.forEach((id) => { const p = player(id); if (p) p.score++; });
      R.voteRank.forEach((v) => { const p = player(v.id); if (p) p.voted = (p.voted || 0) + v.n; });
      Object.keys(R.dists).forEach((id) => { const p = player(id); if (p) { p.dsum += R.dists[id]; p.dn++; } });
      renderPhase();
      changed();
      runReveal(false);
    }
    function backToLobby() {
      revealTk++;
      S.phase = 'lobby';
      S.qIndex = -1;
      S.q = null;
      S.deck = [];
      S.history = [];
      S.votes = {};
      S.taps = {};
      S.result = null;
      S.finalStep = 0;
      S.submits = {};
      S.players.forEach((p) => { p.score = 0; p.far = 0; p.voted = 0; p.dsum = 0; p.dn = 0; });
      renderPhase();
      changed();
    }
    function next() {
      if (S.phase === 'lobby') startGame();
      else if (S.phase === 'collect') beginGame();
      else if (S.phase === 'reveal') {
        if (!S.revealDone) runReveal(true);
        else nextQuestion();
      } else if (S.phase === 'final' && !S.finalStep) {
        S.finalStep = 1;
        K.sfx.fanfare();
        renderPhase();
        changed();
      }
    }

    const connectedIds = () => S.players.filter((p) => p.connected).map((p) => p.id);
    function onVote(pid, target) {
      if (S.phase !== 'predict' || !player(target)) return;
      S.votes[pid] = target;
      const ids = connectedIds();
      if (ids.length && ids.every((id) => S.votes[id])) deadline = Math.min(deadline, Date.now() + 700);
      changed();
    }
    function onTap(pid, x, y) {
      if (S.phase !== 'tap') return;
      x = Number(x); y = Number(y);
      if (!isFinite(x) || !isFinite(y)) return;
      const first = !S.taps[pid];
      S.taps[pid] = { x: K.clamp(x, 0, 1), y: S.q.type === 'body' ? K.clamp(y, 0, 1) : 0.5 };
      const ids = connectedIds();
      // 全員が置いたら残りを 2 秒に縮める（最後の置き直しはできる）
      if (ids.length && ids.every((id) => S.taps[id])) deadline = Math.min(deadline, Date.now() + 2000);
      if (first) changed();
      else save();
    }

    function computeResult() {
      const q = S.q;
      const t = tol();
      const pts = S.players.filter((p) => S.taps[p.id]).map((p) => ({ id: p.id, x: S.taps[p.id].x, y: S.taps[p.id].y }));
      const R = { type: q.type, tol: t, empty: !pts.length, success: false, center: null, far: [], hits: [], dists: {}, out: [], order: [], votes: Object.assign({}, S.votes), taps: {}, label: null };
      // だれが何票集めたか（多い順）
      const cnt = {};
      Object.keys(S.votes).forEach((k) => { const tgt = S.votes[k]; if (player(k) && player(tgt)) cnt[tgt] = (cnt[tgt] || 0) + 1; });
      R.voteRank = S.players.filter((p) => cnt[p.id]).map((p) => ({ id: p.id, n: cnt[p.id] })).sort((a, b) => b.n - a.n);
      if (!pts.length) return R;
      pts.forEach((p) => (R.taps[p.id] = { x: p.x, y: p.y }));
      const d = {};
      let judged = pts;
      if (q.type === 'body') {
        // 左右どちらにもある場所（二の腕など）は、左右を重ねてから比べる
        const fx = (x) => (q.mirror && x > 0.5 ? 1 - x : x);
        const cx = K.median(pts.map((p) => fx(p.x)));
        const cy = K.median(pts.map((p) => p.y));
        R.center = { x: cx, y: cy };
        pts.forEach((p) => (d[p.id] = Math.hypot((fx(p.x) - cx) * K.BODY_ASPECT, p.y - cy)));
      } else {
        // 正解のある問題は、正解（または主役本人の答え）からの距離で比べる
        let truth = null;
        if (q.answer != null && q.scale) truth = K.clamp((q.answer - q.scale.min) / (q.scale.max - q.scale.min), 0, 1);
        else if (q.subject && S.taps[q.subject]) truth = S.taps[q.subject].x;
        if (truth != null && q.subject) judged = pts.filter((p) => p.id !== q.subject);
        const cx = judged.length ? K.median(judged.map((p) => p.x)) : truth;
        R.center = { x: cx, y: 0.5 };
        R.label = K.valueAt(q, cx);
        if (truth != null) {
          R.truth = { x: truth, label: q.subject ? K.valueAt(q, truth) : q.ansText || K.valueAt(q, truth), who: q.subject || null };
          judged.forEach((p) => (d[p.id] = Math.abs(p.x - truth)));
          R.success = judged.length > 0 && Math.abs(cx - truth) <= t + 1e-9;
        } else {
          pts.forEach((p) => (d[p.id] = Math.abs(p.x - cx)));
        }
      }
      const max = judged.length ? Math.max.apply(null, judged.map((p) => d[p.id])) : 0;
      judged.forEach((p) => {
        R.dists[p.id] = d[p.id] / t; // 1 以下なら範囲内
        if (d[p.id] > t + 1e-9) R.out.push(p.id);
      });
      if (!R.truth) R.success = R.out.length === 0;
      if (max > 1e-6) R.far = judged.filter((p) => d[p.id] >= max - 1e-9).map((p) => p.id);
      R.order = judged.slice().sort((a, b) => d[a.id] - d[b.id]).map((p) => p.id);
      // 主役の答えは最後に落とす
      if (judged.length < pts.length) R.order.push(q.subject);
      R.hits = S.players.filter((p) => S.votes[p.id] && R.far.includes(S.votes[p.id])).map((p) => p.id);
      return R;
    }

    function finalData() {
      const total = S.history.length;
      const succ = S.history.filter(Boolean).length;
      const need = Math.ceil(total * 0.7);
      const best = (vals, pickMax) => {
        const list = vals.filter((v) => v.v != null);
        if (!list.length) return null;
        const top = pickMax ? Math.max.apply(null, list.map((v) => v.v)) : Math.min.apply(null, list.map((v) => v.v));
        return { top, names: list.filter((v) => Math.abs(v.v - top) < 1e-9).map((v) => v.name) };
      };
      const a1 = best(S.players.map((p) => ({ name: p.name, v: p.score > 0 ? p.score : null })), true);
      const a2 = best(S.players.map((p) => ({ name: p.name, v: p.far > 0 ? p.far : null })), true);
      const a3 = best(S.players.map((p) => ({ name: p.name, v: p.dn > 0 ? p.dsum / p.dn : null })), false);
      return {
        total, succ, need, win: total > 0 && succ >= need, history: S.history,
        awards: [
          { title: '予言者賞', note: 'ズレる人をいちばん当てた', names: a1 ? a1.names : [], detail: a1 ? '予想 ' + a1.top + ' 回的中' : '' },
          { title: 'ズレ王', note: 'いちばん遠かった回数が最多', names: a2 ? a2.names : [], detail: a2 ? a2.top + ' 回' : '' },
          { title: 'ど真ん中賞', note: '中心にいちばん近かった', names: a3 ? a3.names : [], detail: '' },
        ],
        table: S.players.map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score, far: p.far, voted: p.voted || 0 })),
      };
    }

    // ---------- 画面 ----------
    function renderPhase() {
      const scr = $('#scr');
      fig = null;
      if (S.phase === 'lobby') {
        const qr = qrcode(0, 'M');
        qr.addData(joinUrl());
        qr.make();
        scr.className = 'lobby';
        scr.innerHTML =
          '<button class="botbtn" id="fsbtn" hidden></button><div class="lobby-left">' +
          '<h1 class="logo"><span>ここらへん</span><span>地図</span></h1>' +
          '<p class="lobby-lead">スマホのカメラで読み取って参加</p>' +
          '<div class="joinbox"><div class="qr">' + qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true }) + '</div>' +
          '<div class="codebox"><div class="code-cap">部屋コード</div><div class="code">' + code + '</div>' +
          '<div class="url">' + esc(joinUrl().replace(/^https?:\/\//, '')) + '</div></div></div>' +
          '</div>' +
          '<div class="lobby-right"><h2>参加者 <b id="pcount">0</b> 人<small>4〜8 人で遊ぶ</small></h2>' +
          '<ol class="slots" id="slots"></ol>' +
          '<div class="lobby-actions"><button class="btn btn-yellow" id="start">はじめる</button>' +
          '<button class="btn btn-line" id="optbtn">お題の追加と設定</button></div>' +
          '<p class="keyhint"><span id="starthint"></span><button class="botbtn" id="addbot">ボットを足す<small>1 人で試すとき用</small></button></p>' +
          '<p class="credit">BGM「Sneaky Snitch」Kevin MacLeod (incompetech.com) CC BY 4.0　M キーで切る</p></div>' +
          '<div class="opts" id="opts" hidden><div class="opts-in">' +
          '<h3>自分たちのお題</h3><p>1 行に 1 問。「お題|左端のラベル|右端のラベル」の形で書く。書いたお題は必ず出る。</p>' +
          '<textarea id="custom" spellcheck="false" placeholder="部長の機嫌がいいのは何時ごろ？|9:00|18:00&#10;うちの会社の「急ぎ」は何日以内？|当日|1 か月"></textarea>' +
          '<h3>設定</h3><div class="optgrid">' +
          optNum('n', '問題の数', '問') + optNum('tPredict', '予想の時間', '秒') + optNum('tTap', 'タップの時間', '秒') + optNum('tCollect', 'お題の募集（0 で募集しない）', '秒') +
          optNum('tolLine', '横棒の許容範囲（中心から）', '%') + optNum('tolBody', '図の許容範囲（半径）', '%') +
          '</div><h3>出すお題の種類</h3><div class="catgrid">' +
          K.CATS.map((c) => '<label><input type="checkbox" id="cat-' + c.key + '"' + (catOn(c.key) ? ' checked' : '') + '><b>' + c.name + '</b><small>' + c.note + '</small></label>').join('') +
          '</div><button class="btn btn-yellow" id="optclose">保存して閉じる</button></div></div>';
        $('#custom').value = S.custom || '';
        $('#start').onclick = next;
        $('#addbot').onclick = addBot;
        $('#fsbtn').onclick = toggleFs;
        fsLabel();
        $('#optbtn').onclick = () => ($('#opts').hidden = false);
        $('#optclose').onclick = () => {
          S.custom = $('#custom').value;
          Object.keys(DEF).forEach((k) => {
            const v = Number($('#opt-' + k).value);
            if (v > 0 || (k === 'tCollect' && v === 0 && $('#opt-' + k).value !== '')) S.settings[k] = v;
          });
          S.cats = {};
          K.CATS.forEach((c) => (S.cats[c.key] = $('#cat-' + c.key).checked));
          $('#opts').hidden = true;
          changed();
        };
      } else if (S.phase === 'collect') {
        scr.className = 'collect';
        scr.innerHTML =
          '<div class="col-left"><h2 class="col-title">お題を募集中</h2>' +
          '<p class="col-lead">みんなに聞いてみたいお題を、スマホで書く。<br>書かなければ、そのまま始まる。</p>' +
          '<div class="col-ex"><b>たとえば</b><span>このメンバーで無人島。何日もつ？<small>1 日 〜 1 年</small></span><span>うちの会社の「急ぎ」は何日以内？<small>当日 〜 1 か月</small></span></div></div>' +
          '<div class="col-right"><div class="timer"><b id="tnum"></b><i id="tbar"></i></div><ul class="plist" id="plist"></ul>' +
          '<button class="btn btn-yellow btn-next" id="next">しめきって始める<small>スペースキー</small></button></div>' +
          '<button class="backbtn" id="back">ロビーに戻る</button>';
        $('#next').onclick = next;
        $('#back').onclick = backToLobby;
      } else if (S.phase === 'final' && S.finalStep) {
        // ランキング発表。下の順位から 1 人ずつ出す
        const col = (title, note, key, unit) => {
          const rows = S.players.map((p) => ({ p, v: p[key] || 0 })).sort((a, b) => b.v - a.v);
          let rk = 0;
          rows.forEach((r, i) => { if (i === 0 || r.v !== rows[i - 1].v) rk = i + 1; r.rk = rk; });
          return '<div class="rankcol"><h3>' + title + '</h3><p>' + note + '</p><ol>' +
            rows.map((r, i) => '<li class="' + (r.rk === 1 && r.v > 0 ? 'top' : '') + '" style="--c:' + r.p.color + ';--d:' + (rows.length - 1 - i) + '"><span class="rk">' + r.rk + '</span><i></i><b>' + esc(r.p.name) + '</b><span class="v">' + r.v + '<small>' + unit + '</small></span></li>').join('') +
            '</ol></div>';
        };
        scr.className = 'final rank';
        scr.innerHTML =
          '<h2 class="rank-title">ランキング発表</h2><div class="ranks">' +
          col('ズレると思われた人', '集めた票の合計', 'voted', '票') +
          col('本当にズレた人', 'いちばん外れになった回数', 'far', '回') +
          col('予言者', 'ズレる人を当てた回数', 'score', '回') +
          '</div><div class="final-foot"><button class="btn btn-yellow" id="again">ロビーに戻る<small>メンバーはそのまま</small></button></div>';
        $('#again').onclick = backToLobby;
      } else if (S.phase === 'final') {
        const F = finalData();
        scr.className = 'final';
        scr.innerHTML =
          '<div class="final-head ' + (F.win ? 'win' : 'lose') + '"><div class="final-verdict">' + (F.win ? 'チームの勝ち' : 'チームの負け') + '</div>' +
          '<div class="final-count"><b>' + F.succ + '</b><span>/ ' + F.total + ' 問 成功</span><small>' + F.need + ' 問以上で勝ち</small></div>' +
          '<div class="prog big">' + progHtml(F.history, F.total) + '</div></div>' +
          '<div class="awards">' +
          F.awards.map((a, i) =>
            '<div class="award" style="--i:' + i + '"><div class="award-title">' + a.title + '</div><div class="award-name' + (a.names.length > 2 ? ' many' : '') + '">' +
            (a.names.length ? a.names.map((n) => '<span>' + esc(n) + '</span>').join('<i>と</i>') : '該当なし') + '</div><div class="award-note">' + a.note + (a.detail ? '（' + a.detail + '）' : '') + '</div></div>'
          ).join('') +
          '</div>' +
          '<div class="final-foot"><button class="btn btn-yellow" id="torank">ランキング発表へ<small>スペースキー</small></button></div>';
        $('#torank').onclick = next;
      } else {
        const q = S.q;
        scr.className = 'game phase-' + S.phase + ' q-' + q.type;
        scr.innerHTML =
          '<header class="qhead"><div class="qno"><div class="qno-n">第<b>' + (S.qIndex + 1) + '</b>問<small>/ ' + S.deck.length + '</small></div><div class="qcat">' + esc(q.by ? q.by + 'さんのお題' : K.catName(q.cat)) + '</div></div>' +
          '<h2 class="qtitle' + (Array.from(q.title).length > 30 ? ' xlong' : Array.from(q.title).length > 15 ? ' long' : '') + '"><span>' + esc(q.title) + '</span></h2>' +
          '<div class="qright" id="qright"></div></header>' +
          '<div class="stage" id="stage"></div>' +
          '<aside class="side"><div class="prog" id="prog"></div><ul class="plist" id="plist"></ul><div class="sidepanel" id="sidepanel"></div></aside><button class="backbtn" id="back">ロビーに戻る</button>';
        fig = K.buildFigure(q);
        const r = RECT[q.type];
        fig.root.style.cssText = 'left:' + r.x + 'px;top:' + r.y + 'px;width:' + r.w + 'px;';
        fig.area.style.height = r.h + 'px';
        $('#stage').appendChild(fig.root);
        const ov = document.createElement('div');
        ov.id = 'ov';
        ov.className = 'ov';
        $('#stage').appendChild(ov);
        // 押しまちがいで消えないように、2 回押して戻る
        let armed = 0;
        $('#back').onclick = () => {
          if (Date.now() - armed < 3000) return backToLobby();
          armed = Date.now();
          $('#back').textContent = 'もう一度押すと戻る';
          setTimeout(() => { const b = $('#back'); if (b) b.textContent = 'ロビーに戻る'; }, 3000);
        };
        const who = q.subject ? player(q.subject) : null;
        const panel = $('#sidepanel');
        if (S.phase === 'predict') {
          panel.innerHTML = '<div class="telop"><b>予想タイム</b><span>いちばんズレそうな人を<br>スマホで選ぶ</span></div>';
        } else if (S.phase === 'tap') {
          panel.innerHTML = '<div class="telop"><b>タップタイム</b><span>' + (who ? esc(who.name) + 'さんは正直に。<br>ほかの人は当てにいく' : q.answer != null ? '正解はどのへん？<br>スマホでタップ' : '「ここ」と思う場所を<br>スマホでタップ') + '</span></div>';
        } else {
          panel.innerHTML = '<div class="telop" id="revpanel"><b>結果発表</b><span>みんなの「ここ」は…</span></div><button class="btn btn-yellow btn-next" id="next">次へ<small>スペースキー</small></button>';
          $('#next').onclick = next;
        }
        if (S.phase !== 'reveal') $('#qright').innerHTML = '<div class="timer"><b id="tnum"></b><i id="tbar"></i></div>';
      }
      K.sfx.bgm(S.phase === 'predict' || S.phase === 'tap' || S.phase === 'collect');
      renderDynamic();
    }
    function optNum(k, label, unit) {
      return '<label>' + label + '<span><input id="opt-' + k + '" type="number" min="' + (k === 'tCollect' ? 0 : 1) + '" value="' + S.settings[k] + '">' + unit + '</span></label>';
    }
    function progHtml(history, total) {
      let h = '';
      for (let i = 0; i < total; i++) h += '<i class="' + (i < history.length ? (history[i] ? 'ok' : 'ng') : i === history.length && S.phase !== 'final' ? 'now' : '') + '"></i>';
      return h;
    }

    // 人が増えた・投票した、などの細かい変化だけ書き換える（アニメーションを壊さない）
    function renderDynamic() {
      if (S.phase === 'lobby') {
        const slots = $('#slots');
        if (!slots) return;
        let h = '';
        for (let i = 0; i < MAX_PLAYERS; i++) {
          const p = S.players[i];
          h += p
            ? '<li class="on' + (p.connected ? '' : ' off') + (p.bot ? ' bot' : '') + '" style="--c:' + p.color + '" data-id="' + esc(p.id) + '"><i></i><b>' + esc(p.name) + '</b><button title="この人を外す">外す</button></li>'
            : '<li><i></i><b>—</b></li>';
        }
        slots.innerHTML = h;
        slots.querySelectorAll('button').forEach((b) => {
          b.onclick = () => {
            const id = b.parentNode.dataset.id;
            S.players = S.players.filter((p) => p.id !== id);
            const c = conns[id];
            delete conns[id];
            if (c) { try { c.send({ t: 'kicked' }); } catch (e) {} setTimeout(() => { try { c.close(); } catch (e) {} }, 300); }
            changed();
          };
        });
        $('#pcount').textContent = S.players.length;
        $('#start').disabled = S.players.length < 2;
        $('#addbot').disabled = S.players.length >= MAX_PLAYERS;
        $('#starthint').textContent = S.players.length < 2 ? '2 人以上そろうと始められる' : 'スペースキーでも始められる';
        return;
      }
      const list = $('#plist');
      if (!list) return;
      const R = S.result;
      const showRes = S.phase === 'reveal' && S.revealDone && R;
      list.innerHTML = S.players
        .map((p) => {
          let st = '';
          if (S.phase === 'collect') st = p.bot ? '<em>ボット</em>' : S.submits[p.id] ? '<em class="done">書いた</em>' : '<em>考え中</em>';
          else if (S.phase === 'predict') st = S.votes[p.id] ? '<em class="done">予想した</em>' : '<em>考え中</em>';
          else if (S.phase === 'tap') st = S.taps[p.id] ? '<em class="done">置いた</em>' : '<em>考え中</em>';
          else if (showRes) {
            const v = player(R.votes[p.id]);
            st = '<em class="vt">' + (v ? '予想 ' + esc(v.name) : '予想なし') + '</em>' + (R.hits.includes(p.id) ? '<strong class="plus">+1</strong>' : '');
          }
          return '<li class="' + (p.connected ? '' : 'off') + (showRes && R.far.includes(p.id) ? ' far' : '') + '" style="--c:' + p.color + '"><i>' +
            esc(Array.from(p.name)[0]) + '</i><b>' + esc(p.name) + '</b>' + st + '<span class="pts">' + shownScore(p) + '</span></li>';
        })
        .join('');
      if ($('#prog')) $('#prog').innerHTML = progHtml(S.history, S.deck.length);
    }

    // ---------- 公開の演出 ----------
    function runReveal(instant) {
      const tk = ++revealTk;
      const R = S.result;
      const q = S.q;
      const ov = $('#ov');
      const r = RECT[q.type];
      const at = (ms, fn) => setTimeout(() => { if (tk === revealTk) fn(); }, ms);
      const pts = R.order.map((id) => {
        const p = player(id) || { name: '?', color: '#fff' };
        const t = R.taps[id];
        return { id, p, px: r.x + t.x * r.w, py: r.y + t.y * r.h, tx: t.x };
      });

      // 名前ラベルの置き場所を決める
      if (q.type === 'body') {
        ['L', 'R'].forEach((side) => {
          const g = pts.filter((a) => (a.tx < 0.5 ? 'L' : 'R') === side).sort((a, b) => a.py - b.py);
          let prev = -999;
          g.forEach((a) => { a.ly = Math.max(a.py - 30, prev + 58, 24); prev = a.ly; a.side = side; });
          let over = g.length ? g[g.length - 1].ly - (STAGE.h - 120) : 0;
          for (let i = g.length - 1; i >= 0 && over > 0; i--) { g[i].ly -= over; over = i > 0 ? g[i - 1].ly + 58 - g[i].ly : 0; }
        });
      } else {
        const g = pts.slice().sort((a, b) => a.px - b.px);
        [0, 1].forEach((row) => {
          const rr = g.filter((_, i) => i % 2 === row);
          let prev = -999;
          rr.forEach((a) => { a.lx = Math.max(a.px, prev + 250, 130); prev = a.lx; a.row = row; });
          let over = rr.length ? rr[rr.length - 1].lx - (STAGE.w - 130) : 0;
          for (let i = rr.length - 1; i >= 0 && over > 0; i--) { rr[i].lx -= over; over = i > 0 ? rr[i - 1].lx + 250 - rr[i].lx : 0; }
        });
      }

      let svg = '<svg class="ov-svg" viewBox="0 0 ' + STAGE.w + ' ' + STAGE.h + '">';
      if (R.center) {
        if (q.type === 'body') {
          const rad = R.tol * r.h;
          const cxs = q.mirror && Math.abs(R.center.x - 0.5) > 0.01 ? [R.center.x, 1 - R.center.x] : [R.center.x];
          cxs.forEach((cx) => {
            const X = r.x + cx * r.w, Y = r.y + R.center.y * r.h;
            svg += '<g class="tolg" style="transform-origin:' + X + 'px ' + Y + 'px"><circle class="tol-fill" cx="' + X + '" cy="' + Y + '" r="' + rad + '"/><circle class="tol-ring" cx="' + X + '" cy="' + Y + '" r="' + rad + '"/>' +
              '<path class="tol-cross" d="M' + (X - 16) + ' ' + Y + 'H' + (X + 16) + 'M' + X + ' ' + (Y - 16) + 'V' + (Y + 16) + '"/></g>';
          });
        } else {
          const X = r.x + (R.truth || R.center).x * r.w;
          if (R.truth) {
            const XC = r.x + R.center.x * r.w;
            svg += '<g class="tolg" style="transform-origin:' + XC + 'px ' + (r.y + r.h / 2) + 'px"><path class="mid-line" d="M' + XC + ' ' + (r.y - 10) + 'V' + (r.y + r.h + 166) + '"/></g>';
          }
          const x0 = Math.max(r.x, X - R.tol * r.w), x1 = Math.min(r.x + r.w, X + R.tol * r.w);
          svg += '<g class="tolg" style="transform-origin:' + X + 'px ' + (r.y + r.h / 2) + 'px"><rect class="tol-fill" x="' + x0 + '" y="' + (r.y - 22) + '" width="' + (x1 - x0) + '" height="' + (r.h + 44) + '"/>' +
            '<rect class="tol-ring" x="' + x0 + '" y="' + (r.y - 22) + '" width="' + (x1 - x0) + '" height="' + (r.h + 44) + '"/>' +
            '<path class="tol-cross" d="M' + X + ' ' + (r.y - 22) + 'V' + (r.y + r.h + 70) + '"/></g>';
        }
      }
      pts.forEach((a, i) => {
        let x2, y2;
        if (q.type === 'body') { x2 = a.side === 'L' ? r.x - 60 : r.x + r.w + 60; y2 = a.ly + 24; }
        else { x2 = a.lx; y2 = (a.row ? 156 : 84) + 48; }
        const y1 = q.type === 'body' ? a.py - 34 : a.py - 56;
        svg += '<line class="lead" data-i="' + i + '" x1="' + a.px + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/>';
      });
      svg += '</svg>';

      let html = svg + '<div class="spot" id="spot"></div>';
      if (q.type === 'line' && R.center) {
        const chipX = (x) => K.clamp(r.x + x * r.w, 210, STAGE.w - 210);
        if (R.truth) {
          const sub = R.truth.who ? player(R.truth.who) : null;
          html += '<div class="centerchip tolchip" style="left:' + chipX(R.truth.x) + 'px;top:' + (r.y + r.h + 70) + 'px">' + (sub ? esc(sub.name) + 'さんの答え' : '正解') + (R.truth.label ? '<b>' + esc(R.truth.label) + '</b>' : '') + '</div>';
          html += '<div class="centerchip tolchip mid" style="left:' + chipX(R.center.x) + 'px;top:' + (r.y + r.h + 166) + 'px">みんなの中心' + (R.label ? '<b>' + esc(R.label) + '</b>' : '') + '</div>';
        } else {
          html += '<div class="centerchip tolchip" style="left:' + chipX(R.center.x) + 'px;top:' + (r.y + r.h + 70) + 'px">みんなの中心' + (R.label ? '<b>' + esc(R.label) + '</b>' : '') + '</div>';
        }
      }
      pts.forEach((a, i) => {
        const far = R.far.includes(a.id), out = R.out.includes(a.id);
        html += '<div class="pin' + (far ? ' far' : '') + '" data-i="' + i + '" style="left:' + a.px + 'px;top:' + a.py + 'px">' + K.pinHtml(a.p.color, a.p.name) + '</div>';
        const cls = 'plabel' + (far ? ' far' : '') + (out ? ' out' : '');
        if (q.type === 'body') {
          html += '<div class="' + cls + ' side-' + a.side + '" data-i="' + i + '" style="--c:' + a.p.color + ';top:' + a.ly + 'px;' +
            (a.side === 'L' ? 'right:' + (STAGE.w - (r.x - 60)) + 'px' : 'left:' + (r.x + r.w + 60) + 'px') + '">' + esc(a.p.name) + '</div>';
        } else {
          const val = K.valueAt(q, a.tx);
          html += '<div class="' + cls + ' side-T" data-i="' + i + '" style="--c:' + a.p.color + ';top:' + (a.row ? 156 : 84) + 'px;left:' + a.lx + 'px">' + esc(a.p.name) + (R.truth && R.truth.who === a.id ? '（本人）' : '') + (val ? '<small>' + esc(val) + '</small>' : '') + '</div>';
        }
      });
      html += '<div class="stamp ' + (R.success ? 'ok' : 'ng') + '" id="stamp"><b>' + (R.success ? '成功' : '失敗') + '</b><span>' +
        (R.empty ? 'だれも置かなかった' : R.truth ? 'みんなの中心が' + (R.truth.who ? '本人の答え' : '正解') + (R.success ? 'の近く' : 'から遠い') : R.success ? '全員が範囲内' : R.out.length + ' 人が範囲外') + '</span></div>';
      ov.innerHTML = html;
      ov.className = 'ov' + (instant ? ' noanim' : '');

      // 票数の発表。少ない人から出して、最後に 1 位
      const VR = R.voteRank || [];
      const topN = VR.length ? VR[0].n : 0;
      const topIds = VR.filter((v) => v.n === topN).map((v) => v.id);
      const vname = (id) => esc((player(id) || { name: '?' }).name);
      const boardHtml = '<div class="voteboard" id="vboard"><h3>いちばんズレると思われていたのは</h3><ol>' +
        VR.map((v, i) => '<li class="' + (v.n === topN ? 'top' : '') + '" style="--c:' + (player(v.id) || {}).color + ';--d:' + (VR.length - 1 - i) + '"><i></i><b>' + vname(v.id) + '</b><em style="width:' + Math.round((v.n / topN) * 300) + 'px"></em><span>' + v.n + '<small>票</small></span></li>').join('') +
        '</ol></div>';

      const showPin = (i) => ov.querySelectorAll('[data-i="' + i + '"]').forEach((el) => el.classList.add('in'));
      const showTol = () => ov.classList.add('show-tol');
      const showStamp = () => {
        ov.classList.add('show-stamp');
        $('#qright').innerHTML = '<div class="verdict ' + (R.success ? 'ok' : 'ng') + '">' + (R.success ? '成功' : '失敗') + '</div>';
      };
      const finish = () => {
        ov.classList.add('show-stamp', 'show-tol', 'done');
        const farPts = pts.filter((a) => R.far.includes(a.id));
        if (farPts.length) {
          $('#spot').style.background = 'radial-gradient(circle 190px at ' + farPts[0].px + 'px ' + (farPts[0].py - 20) + 'px, rgba(8,12,50,0) 0, rgba(8,12,50,0) 60%, rgba(8,12,50,.42) 100%)';
          ov.classList.add('show-spot');
          const names = farPts.map((a) => esc(a.p.name)).join('<i>と</i>');
          $('#revpanel').className = 'telop far';
          $('#revpanel').innerHTML = '<b>いちばん外れ</b><span class="exname">' + names + '</span>' +
            (VR.length ? '<small class="vline">予想の 1 位は ' + topIds.map(vname).join('、') + '（' + topN + ' 票）<u class="' + (topIds.some((id) => R.far.includes(id)) ? 'hit' : '') + '">' + (topIds.some((id) => R.far.includes(id)) ? '的中' : 'はずれ') + '</u></small>' : '');
        } else {
          $('#revpanel').innerHTML = '<b>結果発表</b><span>' + (R.empty ? 'だれも置かなかった' : '全員ぴったり同じ場所') + '</span>';
        }
        S.revealDone = true;
        changed();
      };

      if (instant) {
        pts.forEach((_, i) => showPin(i));
        showStamp();
        finish();
        return;
      }
      let t = 700;
      if (VR.length) {
        at(300, () => { ov.insertAdjacentHTML('beforeend', boardHtml); });
        VR.forEach((v, i) => at(300 + 500 + (VR.length - 1 - i) * 550, () => (i === 0 ? K.sfx.spot() : K.sfx.drop(VR.length - i))));
        const hold = 300 + 500 + (VR.length - 1) * 550 + 2600;
        at(hold, () => { const b = $('#vboard'); if (b) b.classList.add('out'); });
        at(hold + 400, () => { const b = $('#vboard'); if (b) b.remove(); });
        t = hold + 700;
      }
      pts.forEach((_, i) => { at(t, () => { showPin(i); K.sfx.drop(i); }); t += 680; });
      t += 500;
      at(t, () => { showTol(); K.sfx.ring(); });
      t += 1300;
      at(t, () => { showStamp(); R.success ? K.sfx.ok() : K.sfx.ng(); });
      t += 1900;
      at(t, () => { finish(); if (R.far.length) K.sfx.spot(); });
    }

    // ---------- 時計 ----------
    setInterval(() => {
      const now = Date.now();
      if (S.phase === 'predict' || S.phase === 'tap' || S.phase === 'collect') {
        if (S.phase !== 'collect') botTick(now);
        const remain = deadline - now;
        const sec = Math.max(0, Math.ceil(remain / 1000));
        const num = $('#tnum');
        if (num) {
          num.textContent = sec;
          num.parentNode.classList.toggle('hurry', sec <= 3);
          $('#tbar').style.transform = 'scaleX(' + K.clamp(remain / phaseDur, 0, 1) + ')';
        }
        if (sec !== lastTickSec) {
          if (sec <= 3 && sec > 0 && lastTickSec !== -1) K.sfx.tick();
          lastTickSec = sec;
        }
        if (remain <= 0) S.phase === 'collect' ? beginGame() : S.phase === 'predict' ? toTap() : toReveal();
      }
    }, 100);

    addEventListener('keydown', (e) => {
      if (/^(INPUT|TEXTAREA|BUTTON)$/.test(e.target.tagName)) {
        if (e.target.tagName !== 'BUTTON' || (e.code !== 'Space' && e.code !== 'Enter')) return;
        e.target.blur();
      }
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        if (!$('#opts') || $('#opts').hidden) next();
      } else if (e.code === 'KeyF') {
        toggleFs();
      } else if (e.code === 'KeyM') {
        K.sfx.bgmToggle();
      }
    });
    addEventListener('beforeunload', () => { try { peer && peer.destroy(); } catch (e) {} });

    // 読み込み直したときは、いまの問題の途中から続ける
    if (S.phase === 'predict') setDeadline(S.settings.tPredict);
    else if (S.phase === 'tap') setDeadline(S.settings.tTap);
    else if (S.phase === 'collect') setDeadline(S.settings.tCollect);
    renderPhase();
    if (S.phase === 'reveal' && S.result) runReveal(true);
  };
})();
