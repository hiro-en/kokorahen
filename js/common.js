// ここらへん地図：TV とスマホで共通に使うもの
(function () {
  const K = (window.K = {});

  K.params = new URLSearchParams(location.search);
  // PeerJS の ID は半角英数字と - _ しか使えないので、部屋の ID は「kokora-XXXX」にしている
  K.PREFIX = 'kokora-';
  K.CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  K.BODY_ASPECT = 0.5; // 人体図の 幅 ÷ 高さ
  K.COLORS = ['#FF4B3A', '#FFD900', '#19C8FF', '#2FDC83', '#FF9A1F', '#FF7AC8', '#B99BFF', '#FFFFFF'];

  K.$ = (sel, root) => (root || document).querySelector(sel);
  K.esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  K.clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  K.newCode = function () {
    let s = '';
    for (let i = 0; i < 4; i++) s += K.CODE_CHARS[Math.floor(Math.random() * K.CODE_CHARS.length)];
    return s;
  };
  K.cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

  // テスト用：?peerhost=localhost&peerport=9000 で PeerJS サーバーの接続先を変える
  K.peerOptions = function () {
    const p = K.params;
    const o = { debug: 1 };
    if (p.get('peerhost')) {
      o.host = p.get('peerhost');
      o.port = Number(p.get('peerport') || 9000);
      o.path = p.get('peerpath') || '/';
      o.secure = p.get('peersecure') === '1';
    }
    return o;
  };
  // 画面を移るときに持ち回る URL パラメータ
  K.carry = function () {
    const out = [];
    ['peerhost', 'peerport', 'peerpath', 'peersecure', 'n', 'pt', 'tt', 'et'].forEach((k) => {
      if (K.params.get(k)) out.push(k + '=' + encodeURIComponent(K.params.get(k)));
    });
    return out.length ? '&' + out.join('&') : '';
  };
  K.baseUrl = () => location.origin + location.pathname;

  K.shuffle = function (a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  K.median = function (arr) {
    const a = arr.slice().sort((x, y) => x - y);
    const n = a.length;
    if (!n) return 0;
    return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
  };

  // ---- お題 ----
  // hint はボットが置くときの目安（0〜1 の座標。左右にある場所は左側）
  const body = (word, mirror, hx, hy) => ({ type: 'body', title: '「' + word + '」はどこ？', mirror: !!mirror, hint: [hx, hy] });
  const line = (title, kind, min, max, ticks, unit) => ({ type: 'line', title, scale: { kind, min, max, ticks, unit: unit || '' } });
  const grad = (word, from, to, c1, c2) => ({ type: 'line', title: 'どこからが「' + word + '」？', left: from, right: to, gradient: [c1, c2] });

  K.QUESTIONS = [
    body('腰', false, 0.5, 0.5),
    body('みぞおち', false, 0.5, 0.31),
    body('二の腕', true, 0.28, 0.3),
    body('脇腹', true, 0.36, 0.4),
    body('こめかみ', true, 0.42, 0.07),
    body('すね', true, 0.41, 0.82),
    body('肩', true, 0.33, 0.2),
    body('へそ下（丹田）', false, 0.5, 0.47),
    line('飲み会で「そろそろ帰ろうかな」と思う時刻は？', 'time', 19, 25, [19, 20, 21, 22, 23, 24, 25]),
    line('「駅近」と言えるのは徒歩何分まで？', 'num', 0, 20, [0, 5, 10, 15, 20], '分'),
    line('「高い店」と感じるのは 1 人いくらから？', 'yen', 2000, 15000, [2000, 5000, 10000, 15000]),
    line('「暑い」と感じるのは何℃から？', 'num', 20, 35, [20, 25, 30, 35], '℃'),
    line('「朝イチ」は何時まで？', 'time', 6, 12, [6, 7, 8, 9, 10, 11, 12]),
    line('「若手」は入社何年目まで？', 'num', 0, 15, [0, 5, 10, 15], '年目'),
    line('「おじさん」は何歳から？', 'num', 25, 55, [25, 30, 35, 40, 45, 50, 55], '歳'),
    line('既読スルーが許されるのは何時間まで？', 'num', 0, 48, [0, 12, 24, 36, 48], '時間'),
    grad('緑', '青', '緑', '#1565FF', '#00C853'),
    grad('オレンジ', '赤', 'オレンジ', '#E60012', '#FF9800'),
    grad('紫', 'ピンク', '紫', '#FF5FA8', '#7B2CFF'),
    grad('黄緑', '黄', '緑', '#FFE600', '#1FAA3C'),
  ];

  // 「お題|左端|右端」を 1 行 1 問で読む
  K.parseCustom = function (text) {
    const out = [];
    String(text || '')
      .split(/\r?\n/)
      .forEach((ln) => {
        const parts = ln.split(/[|｜]/).map((s) => s.trim());
        if (!parts[0]) return;
        out.push({ type: 'line', title: parts[0].slice(0, 60), left: (parts[1] || '少ない').slice(0, 14), right: (parts[2] || '多い').slice(0, 14), custom: true });
      });
    return out;
  };

  K.fmtValue = function (scale, v, rough) {
    if (scale.kind === 'time') {
      const m = Math.round((v * 60) / 5) * 5;
      return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
    }
    if (scale.kind === 'yen') return '¥' + (Math.round(v / 100) * 100).toLocaleString('en-US');
    return Math.round(v) + (rough ? '' : scale.unit);
  };
  // x（0〜1）を、そのお題の値の文字にする。目盛りのないお題は null
  K.valueAt = function (q, x) {
    if (!q || !q.scale) return null;
    return K.fmtValue(q.scale, q.scale.min + (q.scale.max - q.scale.min) * x);
  };
  K.leftLabel = (q) => (q.scale ? K.fmtValue(q.scale, q.scale.min) : q.left);
  K.rightLabel = (q) => (q.scale ? K.fmtValue(q.scale, q.scale.max) : q.right);

  const BODY_SVG =
    '<svg class="body-svg" viewBox="0 0 300 600" preserveAspectRatio="none" aria-hidden="true">' +
    '<g class="body-shape" stroke-linecap="round">' +
    '<ellipse cx="150" cy="48" rx="30" ry="37"/>' +
    '<rect x="138" y="78" width="24" height="30"/>' +
    '<path d="M98 108C120 98 180 98 202 108L206 150C204 200 192 232 190 262C190 285 198 300 200 322L100 322C102 300 110 285 110 262C108 232 96 200 94 150Z"/>' +
    '<circle cx="98" cy="126" r="20"/><circle cx="202" cy="126" r="20"/>' +
    '<line x1="92" y1="130" x2="74" y2="230" stroke-width="34"/><line x1="208" y1="130" x2="226" y2="230" stroke-width="34"/>' +
    '<line x1="74" y1="230" x2="60" y2="318" stroke-width="27"/><line x1="226" y1="230" x2="240" y2="318" stroke-width="27"/>' +
    '<ellipse cx="55" cy="340" rx="13" ry="19"/><ellipse cx="245" cy="340" rx="13" ry="19"/>' +
    '<line x1="126" y1="325" x2="124" y2="440" stroke-width="48"/><line x1="174" y1="325" x2="176" y2="440" stroke-width="48"/>' +
    '<line x1="124" y1="440" x2="122" y2="545" stroke-width="36"/><line x1="176" y1="440" x2="178" y2="545" stroke-width="36"/>' +
    '<ellipse cx="116" cy="572" rx="22" ry="13"/><ellipse cx="184" cy="572" rx="22" ry="13"/>' +
    '</g></svg>';

  // お題の絵を作る。area が 0〜1 の座標の箱、layer はその上に点を置く層
  K.buildFigure = function (q) {
    const root = document.createElement('div');
    if (q.type === 'body') {
      root.className = 'fig fig-body';
      root.innerHTML = '<div class="fig-area">' + BODY_SVG + '<div class="fig-layer"></div></div>';
    } else {
      root.className = 'fig fig-line' + (q.gradient ? ' is-grad' : '');
      let ticks = '';
      if (q.scale) {
        q.scale.ticks.forEach((t) => {
          const x = ((t - q.scale.min) / (q.scale.max - q.scale.min)) * 100;
          ticks += '<span class="tick" style="left:' + x + '%"><i></i><b>' + K.esc(K.fmtValue(q.scale, t, true)) + '</b></span>';
        });
      } else {
        for (let i = 0; i <= 10; i++) ticks += '<span class="tick minor" style="left:' + i * 10 + '%"><i></i></span>';
      }
      const bg = q.gradient ? ' style="background:linear-gradient(90deg,' + q.gradient[0] + ',' + q.gradient[1] + ')"' : '';
      root.innerHTML =
        '<div class="line-ends"><span>' + K.esc(K.leftLabel(q)) + '</span><span>' + K.esc(K.rightLabel(q)) + '</span></div>' +
        '<div class="fig-area"><div class="line-bar"' + bg + '></div><div class="fig-layer"></div></div>' +
        '<div class="line-ticks">' + ticks + '</div>';
    }
    return { root, area: K.$('.fig-area', root), layer: K.$('.fig-layer', root) };
  };

  K.pinHtml = function (color, name) {
    const ch = K.esc(Array.from(String(name || '?'))[0] || '?');
    return (
      '<div class="pin-in"><svg viewBox="0 0 44 58"><path d="M22 56C22 56 4 34 4 21A18 18 0 0 1 40 21C40 34 22 56 22 56Z" fill="' +
      color + '"/></svg><b>' + ch + '</b></div>'
    );
  };
})();
