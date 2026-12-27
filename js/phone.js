// スマホ（コントローラー）側。TV から届いた状態をそのまま映し、投票とタップだけを送る
(function () {
  const K = window.K;
  const $ = K.$;
  const esc = K.esc;

  K.startPhone = function (code) {
    let pid = localStorage.getItem('kokora.pid');
    if (!pid) {
      pid = 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem('kokora.pid', pid);
    }
    let name = localStorage.getItem('kokora.name') || '';
    let st = null; // TV から届いた最新の状態
    let peer = null;
    let conn = null;
    let gen = 0;
    let online = false;
    let lastMsg = 0;
    let connectAt = 0;
    let retryTimer = null;
    let stopped = false;
    let notFound = 0;
    let viewKey = '';
    let localDeadline = 0;
    let myTap = null;
    let myTapKey = '';
    let myVote = null;
    let fig = null;
    let sendTimer = null;

    $('#app').innerHTML =
      '<div id="ph"><header class="ph-top"><span class="ph-me" id="phme"></span><span class="ph-room" id="phroom"></span></header>' +
      '<main id="pv"></main><div class="ph-net" id="pnet" hidden></div>' +
      '<div class="ph-rename" id="prn" hidden><form id="rnf" autocomplete="off"><label>新しい名前（8 文字まで）<input id="rnname" maxlength="8" enterkeyhint="done"></label>' +
      '<div class="rn-btns"><button class="btn btn-line" type="button" id="rncancel">やめる</button><button class="btn btn-yellow" type="submit">変える</button></div></form></div></div>';

    // ---------- 名前の変更（参加したあとでも、いつでも） ----------
    function openRename() {
      if (!st) return;
      $('#rnname').value = name;
      $('#prn').hidden = false;
      $('#rnname').focus();
      $('#rnname').select();
    }
    $('#phme').addEventListener('click', openRename);
    $('#rncancel').addEventListener('click', () => ($('#prn').hidden = true));
    $('#rnf').addEventListener('submit', (e) => {
      e.preventDefault();
      const n = $('#rnname').value.trim();
      if (!n) return flash($('#rnname'));
      name = n;
      localStorage.setItem('kokora.name', name);
      send({ t: 'rename', name });
      document.activeElement && document.activeElement.blur();
      $('#prn').hidden = true;
    });

    // ---------- 参加の入力 ----------
    function showJoin(msg) {
      viewKey = 'join';
      $('#phme').textContent = '';
      $('#phroom').textContent = '';
      $('#pv').className = 'v-join';
      $('#pv').innerHTML =
        '<h1 class="logo small"><span>ここらへん</span><span>地図</span></h1>' +
        (msg ? '<p class="warn">' + esc(msg) + '</p>' : '') +
        '<form id="jf" autocomplete="off">' +
        '<label>部屋コード（TV に出ている 4 文字）<input id="jcode" inputmode="latin" autocapitalize="characters" autocorrect="off" maxlength="4" value="' + esc(code) + '"></label>' +
        '<label>名前（8 文字まで）<input id="jname" maxlength="8" value="' + esc(name) + '" enterkeyhint="go"></label>' +
        '<button class="btn btn-yellow" type="submit">参加する</button></form>';
      $('#jf').addEventListener('submit', (e) => {
        e.preventDefault();
        const c = K.cleanCode($('#jcode').value);
        const n = $('#jname').value.trim();
        if (c.length !== 4) return flash($('#jcode'));
        if (!n) return flash($('#jname'));
        code = c;
        name = n;
        localStorage.setItem('kokora.name', name);
        history.replaceState(null, '', K.baseUrl() + '?r=' + code + K.carry());
        document.activeElement && document.activeElement.blur();
        begin();
      });
    }
    function flash(el) {
      el.classList.add('bad');
      el.focus();
      setTimeout(() => el.classList.remove('bad'), 600);
    }

    // ---------- 通信 ----------
    function setNet(msg) {
      $('#pnet').hidden = !msg;
      $('#pnet').textContent = msg || '';
    }
    function begin() {
      stopped = false;
      notFound = 0;
      st = null;
      viewKey = 'wait';
      $('#pv').className = 'v-wait';
      $('#pv').innerHTML = '<p class="big">部屋 ' + esc(code) + ' につないでいます</p>';
      $('#phroom').textContent = '部屋 ' + code;
      connect();
    }
    function teardown() {
      gen++;
      online = false;
      const p = peer;
      peer = null;
      conn = null;
      if (p) { try { p.destroy(); } catch (e) {} }
    }
    function retry(delay) {
      if (stopped || retryTimer) return;
      teardown();
      if (st) setNet('つなぎ直しています');
      retryTimer = setTimeout(() => { retryTimer = null; connect(); }, delay || 1200);
    }
    function connect() {
      if (stopped) return;
      teardown();
      const g = gen;
      connectAt = Date.now();
      let p;
      try { p = peer = new Peer(K.peerOptions()); } catch (e) { return retry(2000); }
      p.on('open', () => {
        if (g !== gen) return;
        const c = (conn = p.connect(K.PREFIX + code, { reliable: true, serialization: 'json' }));
        c.on('open', () => {
          if (g !== gen) return;
          online = true;
          lastMsg = Date.now();
          notFound = 0;
          c.send({ t: 'hello', pid, name });
        });
        c.on('data', (m) => { if (g === gen) onData(m); });
        c.on('close', () => { if (g === gen) retry(); });
        c.on('error', () => { if (g === gen) retry(); });
      });
      p.on('error', (e) => {
        if (g !== gen) return;
        if (e.type === 'peer-unavailable') {
          notFound++;
          // まだ一度も入れていないなら、コードの打ち間違いかもしれない
          if (!st && notFound >= 3) { stopped = true; teardown(); return showJoin('部屋 ' + code + ' が見つかりません。TV のコードを確かめてください'); }
        }
        retry(1500);
      });
      p.on('disconnected', () => { if (g === gen && !online) retry(); });
    }
    function send(m) {
      if (conn && conn.open) { try { conn.send(m); return true; } catch (e) {} }
      return false;
    }
    // 返事が止まったら切れたとみなす。画面に戻ってきたときもすぐ確かめる
    setInterval(() => {
      if (stopped || !code || viewKey === 'join' || retryTimer) return;
      const now = Date.now();
      if (online && now - lastMsg > 7000) retry(200);
      else if (!online && now - connectAt > 9000) retry(200);
    }, 1500);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !stopped && code && viewKey !== 'join' && Date.now() - lastMsg > 4000) {
        clearTimeout(retryTimer);
        retryTimer = null;
        connect();
      }
    });
    addEventListener('pagehide', () => teardown());

    function onData(m) {
      if (!m || typeof m !== 'object') return;
      lastMsg = Date.now();
      if (m.t === 'ping') return void send({ t: 'pong' });
      if (m.t === 'full') { stopped = true; teardown(); return showJoin('この部屋は満員です（8 人まで）'); }
      if (m.t === 'kicked') { stopped = true; teardown(); return showJoin('TV 側で参加が外されました'); }
      if (m.t === 'state') {
        st = m.s;
        localDeadline = performance.now() + st.remain;
        setNet('');
        render();
      }
    }

    // ---------- 画面 ----------
    function render() {
      const me = st.players.find((p) => p.id === pid);
      $('#phme').innerHTML = me ? '<i style="background:' + me.color + '"></i>' + esc(me.name) + '<small>名前を変える</small>' : '';
      $('#phroom').textContent = '部屋 ' + st.code;
      const key = st.phase + ':' + st.qIndex + ':' + (st.revealDone ? 1 : 0);
      const qKey = st.qIndex + ':' + (st.q ? st.q.title : '');
      if (myTapKey !== qKey) { myTapKey = qKey; myTap = null; myVote = null; }
      if (st.me.vote && !myVote) myVote = st.me.vote;
      if (st.me.tap && !myTap) myTap = st.me.tap;
      // 切れているあいだに選んだ分は、つながり直したときに送り直す
      if (st.phase === 'predict' && myVote && !st.me.vote) send({ t: 'vote', target: myVote });
      if (st.phase === 'tap' && myTap && !st.me.tap) send({ t: 'tap', x: myTap.x, y: myTap.y });
      const pv = $('#pv');
      if (key !== viewKey) {
        viewKey = key;
        fig = null;
        pv.className = 'v-' + st.phase;
        if (st.phase === 'lobby') {
          pv.innerHTML = '<p class="big">参加しました</p><p class="sub">TV を見て、始まるのを待つ</p><ul class="ph-list" id="plist"></ul>';
        } else if (st.phase === 'collect') {
          const s0 = st.me.sent || {};
          pv.innerHTML =
            '<div class="pq"><small>ゲームの前に</small><b>みんなに聞きたいお題を書く</b></div><div class="ptimer"><i id="pbar"></i></div>' +
            '<form id="cf" class="cform" autocomplete="off"><label>お題（40 文字まで）<textarea id="ctitle" maxlength="40" rows="2" placeholder="例：このメンバーで無人島。何日もつ？"></textarea></label>' +
            '<div class="c2"><label>左のはし<input id="cleft" maxlength="12" placeholder="少ない"></label><label>右のはし<input id="cright" maxlength="12" placeholder="多い"></label></div>' +
            '<button class="btn btn-yellow" type="submit">送る</button></form><p class="hint" id="hint"></p>';
          $('#ctitle').value = s0.title || '';
          $('#cleft').value = s0.left || '';
          $('#cright').value = s0.right || '';
          $('#cf').addEventListener('submit', (e) => {
            e.preventDefault();
            const t = $('#ctitle').value.trim();
            if (!t) return flash($('#ctitle'));
            send({ t: 'submit', title: t, left: $('#cleft').value, right: $('#cright').value });
            document.activeElement && document.activeElement.blur();
            $('#hint').textContent = '送りました';
          });
        } else if (st.phase === 'predict') {
          pv.innerHTML = qHead() + '<p class="ask">いちばんズレそうな人は？</p><div class="votes" id="votes"></div><p class="hint" id="hint"></p>';
          $('#votes').addEventListener('click', (e) => {
            const b = e.target.closest('button');
            if (!b) return;
            myVote = b.dataset.id;
            send({ t: 'vote', target: myVote });
            update();
          });
        } else if (st.phase === 'tap') {
          pv.innerHTML = qHead() + '<div class="pad" id="pad"></div><p class="hint" id="hint"></p>';
          fig = K.buildFigure(st.q);
          $('#pad').appendChild(fig.root);
          bindPad($('#pad'));
        } else if (st.phase === 'reveal') {
          if (!st.revealDone) {
            pv.innerHTML = '<p class="big">TV を見て</p><p class="sub">みんなの「ここ」が落ちてくる</p>';
          } else {
            const R = st.result;
            const d = R.dists[pid];
            const far = R.far.map((id) => (st.players.find((p) => p.id === id) || {}).name).filter(Boolean);
            pv.innerHTML =
              '<div class="res-team ' + (R.success ? 'ok' : 'ng') + '">' + (R.success ? '成功' : '失敗') + '</div>' +
              (R.truth ? '<div class="res-row"><span>' + (R.truth.who ? '本人の答え' : '正解') + '</span><b>' + esc(R.truth.label || '') + '</b></div>' : '') +
              '<div class="res-row"><span>あなたの位置</span><b class="' + (d == null ? '' : d <= 1 ? 'ok' : 'ng') + '">' + (R.truth && R.truth.who === pid ? 'あなたが正解' : d == null ? '置かなかった' : d <= 1 ? '範囲内' : '範囲外') + '</b></div>' +
              '<div class="res-row"><span>あなたの予想</span><b class="' + (R.hits.includes(pid) ? 'ok' : '') + '">' + (R.hits.includes(pid) ? '当たり +1' : R.votes[pid] ? 'はずれ' : '予想なし') + '</b></div>' +
              (R.voteRank && R.voteRank.length ? '<div class="res-row"><span>ズレると思われていた人</span><b>' + R.voteRank.filter((v) => v.n === R.voteRank[0].n).map((v) => esc((st.players.find((p) => p.id === v.id) || {}).name || '?')).join('、') + '（' + R.voteRank[0].n + ' 票）</b></div>' : '') +
              (far.length ? '<p class="res-far">いちばん外れは <b>' + far.map(esc).join('、') + '</b></p>' : '');
          }
        } else if (st.phase === 'final') {
          const F = st.final;
          const mine = F.table.find((t) => t.id === pid);
          pv.innerHTML =
            '<div class="res-team ' + (F.win ? 'ok' : 'ng') + '">' + (F.win ? 'チームの勝ち' : 'チームの負け') + '</div>' +
            '<p class="sub">' + F.succ + ' / ' + F.total + ' 問 成功</p>' +
            (mine ? '<div class="res-row"><span>予想が当たった数</span><b>' + mine.score + '</b></div><div class="res-row"><span>いちばん遠かった数</span><b>' + mine.far + '</b></div><div class="res-row"><span>ズレると思われた票</span><b>' + (mine.voted || 0) + '</b></div>' : '') +
            F.awards.map((a) => '<div class="res-row award"><span>' + a.title + '</span><b>' + (a.names.length ? a.names.map(esc).join('、') : '該当なし') + '</b></div>').join('');
        }
      }
      update();
    }
    function qHead() {
      return '<div class="pq"><small>第 ' + (st.qIndex + 1) + ' 問 / ' + st.total + (st.q.by ? '　' + esc(st.q.by) + 'さんのお題' : st.q.cat ? '　' + esc(K.catName(st.q.cat)) : '') + '</small><b>' + esc(st.q.title) + '</b></div><div class="ptimer"><i id="pbar"></i></div>';
    }
    function update() {
      if (!st) return;
      if (st.phase === 'lobby') {
        const l = $('#plist');
        if (l) l.innerHTML = st.players.map((p) => '<li><i style="background:' + p.color + '"></i>' + esc(p.name) + '</li>').join('');
      } else if (st.phase === 'collect') {
        const h = $('#hint');
        if (h) h.textContent = st.me.sent ? '送りました。時間内なら書き直して送り直せる' : '書かなくてもいい。時間が来たら始まる';
      } else if (st.phase === 'predict') {
        const v = $('#votes');
        if (!v) return;
        v.innerHTML = st.players
          .map((p) => '<button class="vote' + (myVote === p.id ? ' sel' : '') + '" data-id="' + esc(p.id) + '" style="--c:' + p.color + '"><i></i>' + esc(p.name) + (p.id === pid ? '<small>自分</small>' : '') + '</button>')
          .join('');
        $('#hint').textContent = myVote ? '時間内なら選び直せる' : '1 人選ぶ。自分でもいい';
      } else if (st.phase === 'tap') {
        drawMine();
      }
    }
    function drawMine() {
      if (!fig) return;
      const q = st.q;
      if (myTap) {
        fig.layer.innerHTML = '<div class="pin in mine" style="left:' + myTap.x * 100 + '%;top:' + myTap.y * 100 + '%">' + K.pinHtml((st.players.find((p) => p.id === pid) || {}).color || '#FFD900', name) + '</div>';
        const val = K.valueAt(q, myTap.x);
        $('#hint').innerHTML = (val ? '<b>' + esc(val) + '</b> ' : '') + '時間内なら置き直せる';
      } else {
        fig.layer.innerHTML = '';
        $('#hint').textContent = q.subject === pid ? 'あなたが主役。正直な答えをタップ' : q.type === 'body' ? '「ここ」と思う場所をタップ' : '「ここ」と思う位置をタップ';
      }
    }
    function bindPad(pad) {
      let down = false;
      const put = (e) => {
        const r = fig.area.getBoundingClientRect();
        const x = K.clamp((e.clientX - r.left) / r.width, 0, 1);
        const y = st.q.type === 'body' ? K.clamp((e.clientY - r.top) / r.height, 0, 1) : 0.5;
        myTap = { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
        drawMine();
        if (!sendTimer) sendTimer = setTimeout(() => { sendTimer = null; if (myTap && st.phase === 'tap') send({ t: 'tap', x: myTap.x, y: myTap.y }); }, 70);
      };
      pad.addEventListener('pointerdown', (e) => { down = true; try { pad.setPointerCapture(e.pointerId); } catch (_) {} put(e); e.preventDefault(); });
      pad.addEventListener('pointermove', (e) => { if (down) put(e); });
      const up = () => { down = false; };
      pad.addEventListener('pointerup', up);
      pad.addEventListener('pointercancel', up);
      pad.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    }
    (function loop() {
      const bar = $('#pbar');
      if (bar && st && st.dur) bar.style.transform = 'scaleX(' + K.clamp((localDeadline - performance.now()) / st.dur, 0, 1) + ')';
      requestAnimationFrame(loop);
    })();

    if (code.length === 4 && name) begin();
    else showJoin();
  };
})();
