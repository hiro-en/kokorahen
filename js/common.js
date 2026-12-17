// ここらへん地図：TV とスマホで共通に使うもの
(function () {
  const K = (window.K = {});

  K.params = new URLSearchParams(location.search);
  // PeerJS の ID は半角英数字と - _ しか使えないので、部屋の ID は「kokora-XXXX」にしている
  K.PREFIX = 'kokora-';
  K.CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  K.BODY_ASPECT = 1; // 図の 幅 ÷ 高さ（正方形）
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
    ['peerhost', 'peerport', 'peerpath', 'peersecure', 'n', 'pt', 'tt', 'cats'].forEach((k) => {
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
  // 分類。key は設定や URL（?cats=border,seat）で使う
  K.CATS = [
    { key: 'border', name: '線引き', note: 'どこからが「◯◯」？ 価値観のズレが見える' },
    { key: 'spectrum', name: 'どっち寄り', note: '両端のあいだのどこ？ 正解はないので言い合いになる' },
    { key: 'person', name: 'この人のこと', note: 'だれか 1 人が主役。本人の答えが正解' },
    { key: 'number', name: '意外な数字', note: '正解あり。知らなくても勘で当てにいける' },
    { key: 'year', name: 'いつの話', note: '正解あり。年表のどこ？' },
    { key: 'seat', name: '席と場所', note: '図の上で「ここ」。あるあるで盛り上がる' },
  ];
  K.catName = (key) => (K.CATS.find((c) => c.key === key) || { name: key === 'custom' ? 'オリジナル' : '' }).name;

  const rng = (a, b, s) => { const o = []; for (let v = a; v <= b + 1e-9; v += s) o.push(Math.round(v * 100) / 100); return o; };
  // 目盛りのある横棒。answer があれば正解つき（ansText は正解の見せ方）
  const line = (title, kind, min, max, step, unit, answer, ansText) => {
    const q = { type: 'line', title, scale: { kind, min, max, ticks: rng(min, max, step), unit: unit || '' } };
    if (answer != null) { q.answer = answer; if (ansText) q.ansText = ansText; }
    return q;
  };
  const spec = (title, left, right) => ({ type: 'line', title, left, right });
  const grad = (word, from, to, c1, c2) => ({ type: 'line', title: 'どこからが「' + word + '」？', left: from, right: to, gradient: [c1, c2] });
  const year = (title, answer, min, max, step) => line(title, 'year', min || 1950, max || 2025, step || 15, '年', answer);
  // 図の上で答える。hint はボットが置くときの目安（0〜1 の座標）
  const area = (title, fig, hx, hy, who) => ({ type: 'body', title, fig, hint: [hx, hy], who: who || '' });
  // {name} のところに主役の名前が入る
  const person = (q) => { q.person = true; return q; };

  K.QUESTIONS = [];
  const add = (cat, list) => list.forEach((q) => { q.cat = cat; K.QUESTIONS.push(q); });

  add('border', [
    line('待ち合わせ。何分遅れたら怒っていい？', 'num', 0, 60, 10, '分'),
    line('ラーメン 1 杯、「高い」と感じるのはいくらから？', 'yen', 700, 2000, 300),
    line('飲み会の会費、「高い」と感じるのはいくらから？', 'yen', 3000, 10000, 1000),
    line('行列に並べる限界は何分？', 'num', 0, 120, 30, '分'),
    line('「夜ふかし」は何時から？', 'time', 22, 28, 1),
    line('休みの日、「寝すぎた」と思うのは何時起きから？', 'time', 8, 15, 1),
    line('「長電話」は何分から？', 'num', 0, 180, 30, '分'),
    line('「近所」と言えるのは徒歩何分まで？', 'num', 0, 30, 5, '分'),
    line('「おじさん」「おばさん」は何歳から？', 'num', 25, 55, 5, '歳'),
    line('「もう若くない」と自分で思うのは何歳から？', 'num', 20, 60, 10, '歳'),
    line('付き合って何か月たてば、同棲してもいい？', 'num', 0, 36, 6, 'か月'),
    line('「友達」と呼べるのは、何回会ってから？', 'num', 0, 10, 2, '回'),
    line('「貯金がある」と言えるのはいくらから？', 'num', 0, 1000, 200, '万円'),
    line('「お金持ち」だと思う年収はいくらから？', 'num', 500, 5000, 500, '万円'),
    line('LINE の返信、何時間あいたら「遅い」？', 'num', 0, 48, 12, '時間'),
    line('飲み会で「そろそろ帰りたい」と思う時刻は？', 'time', 19, 25, 1),
    line('「遠出」と言えるのは片道何時間から？', 'num', 0, 6, 1, '時間'),
    line('プレゼント、「重い」と感じるのはいくらから？', 'yen', 3000, 50000, 10000),
    grad('緑', '青', '緑', '#1565FF', '#00C853'),
    grad('紫', 'ピンク', '紫', '#FF5FA8', '#7B2CFF'),
  ]);

  add('spectrum', [
    spec('ホットドッグは、サンドイッチ？', '完全にサンドイッチ', 'ぜんぜん違う'),
    spec('バナナは、おやつに入る？', '入らない', '入る'),
    spec('将棋は、スポーツ？', 'スポーツではない', 'スポーツ'),
    spec('カレーは、飲み物？', '食べ物', '飲み物'),
    spec('人のポテトを、だまって 1 本もらう', '絶対ダメ', 'ぜんぜんいい'),
    spec('からあげに、聞かずにレモンをかける', '絶対ダメ', 'ぜんぜんいい'),
    spec('映画館で、エンドロールの途中に帰る', '絶対ダメ', 'ぜんぜんいい'),
    spec('借りたビニール傘を、返さない', '絶対ダメ', 'ぜんぜんいい'),
    spec('恋人のスマホを、こっそり見る', '絶対ダメ', 'ぜんぜんいい'),
    spec('異性と 2 人でごはん。これは浮気？', '浮気ではない', '完全に浮気'),
    spec('「サウナ」の世間の評価は？', '持ち上げられすぎ', 'もっと評価されていい'),
    spec('「ディズニーランド」の世間の評価は？', '持ち上げられすぎ', 'もっと評価されていい'),
    spec('「富士山に登る」は？', '一生やらなくていい', '一度はやるべき'),
    spec('「電子レンジ」がなくなったら？', 'なくても平気', 'ないと無理'),
    spec('「お酒」がなくなったら？', 'なくても平気', 'ないと無理'),
    spec('回転寿司は、だれのもの？', '子ども向け', '大人向け'),
    spec('パイナップル入りの酢豚は？', 'ナシ', 'アリ'),
    spec('初デートで割り勘は？', 'ナシ', 'アリ'),
    spec('目玉焼きにかけるのは？', 'しょうゆ', 'ソース'),
    spec('オープンカーに乗っている人は？', 'ダサい', 'かっこいい'),
  ]);

  add('person', [
    line('{name}さんが「高い」と感じるランチは、いくらから？', 'yen', 800, 3000, 400),
    line('{name}さんが休みの日に起きる時刻は？', 'time', 5, 14, 1),
    line('{name}さんの理想の睡眠時間は？', 'num', 4, 12, 2, '時間'),
    line('{name}さんがスマホを見ている時間は、1 日どのくらい？', 'num', 0, 12, 2, '時間'),
    line('{name}さんが朝の支度にかかる時間は？', 'num', 0, 120, 30, '分'),
    line('{name}さんが趣味や推しに使うお金は、月いくら？', 'yen', 0, 100000, 20000),
    line('{name}さんは、無人島で何日もつ？（本人の見立て）', 'num', 0, 30, 5, '日'),
    line('{name}さんが 1 週間に自炊する回数は？', 'num', 0, 21, 3, '食'),
    spec('{name}さんの辛さの限界は？', '甘口で精一杯', '激辛も平気'),
    spec('{name}さんの部屋は、いまどのくらいきれい？', '足の踏み場なし', 'モデルルーム'),
    spec('{name}さんは、どっち派？', 'インドア', 'アウトドア'),
    spec('{name}さんのお酒の強さは？', '1 杯で真っ赤', '底なし'),
    spec('{name}さんは、旅行の計画をどこまで立てる？', '行き当たりばったり', '分きざみ'),
    spec('{name}さんは、朝と夜どっちが強い？', '完全に朝型', '完全に夜型'),
    spec('{name}さんの、このメンバーへの本音度は？', 'かなり猫をかぶっている', '100% 素'),
  ].map(person));

  add('number', [
    line('日本の国土のうち、森林は何 %？', 'num', 0, 100, 20, '%', 67, '約 67%'),
    line('琵琶湖は、滋賀県の面積の何 %？', 'num', 0, 100, 20, '%', 17, '約 17%（6 分の 1）'),
    line('日本の食料自給率（カロリーで計算）は何 %？', 'num', 0, 100, 20, '%', 37, '37%（2025 年度）'),
    line('日本の人口のうち、65 歳以上は何 %？', 'num', 0, 60, 10, '%', 29.6, '約 30%（29.6%）'),
    line('空気のうち、酸素は何 %？', 'num', 0, 100, 20, '%', 21, '約 21%'),
    line('日本のコンビニは、全部で何万店？', 'num', 1, 10, 1, '万店', 5.6, '約 5.6 万店'),
    line('日本の市町村は、全部でいくつ？（東京 23 区は数えない）', 'num', 500, 3000, 500, '', 1718, '1,718'),
    line('国会議員は、衆議院と参議院を合わせて何人？', 'num', 300, 1000, 100, '人', 713, '713 人（衆 465 ＋ 参 248）'),
    line('東京から大阪まで、まっすぐ測ると何 km？', 'num', 200, 800, 100, 'km', 400, '約 400 km'),
    line('山手線を 1 周すると何 km？', 'num', 10, 80, 10, 'km', 34.5, '34.5 km'),
    line('山手線の駅は、全部でいくつ？', 'num', 15, 50, 5, '駅', 30, '30 駅'),
    line('新幹線「のぞみ」、東京から新大阪までいちばん速くて何時間？', 'time', 1, 5, 1, '', 2.35, '2 時間 21 分'),
    line('月までの距離は、地球を何周するのと同じ？', 'num', 0, 30, 5, '周', 9.6, '約 10 周'),
    line('太陽の光が地球に届くまで、何分かかる？', 'num', 0, 30, 5, '分', 8.3, '約 8 分 20 秒'),
    line('富士山の頂上は、海辺の町より何℃くらい低い？', 'num', 0, 40, 10, '℃', 22, '約 22℃'),
    line('おとなの人間の骨は、全部で何個？', 'num', 100, 400, 50, '個', 206, '約 206 個'),
    line('キリンの首の骨は何個？', 'num', 0, 30, 5, '個', 7, '7 個（人間と同じ）'),
    line('ゾウがおなかに赤ちゃんを抱えている期間は、何か月？', 'num', 6, 36, 6, 'か月', 22, '約 22 か月'),
    line('1 万円札の横の長さは何 cm？', 'num', 10, 22, 2, 'cm', 16, '16 cm'),
    line('サッカーのゴールの横幅は何 m？', 'num', 3, 12, 1, 'm', 7.32, '7.32 m'),
    line('ピアノの鍵盤は、全部で何個？', 'num', 50, 120, 10, '個', 88, '88 個'),
    line('大阪の通天閣の高さは何 m？', 'num', 50, 300, 50, 'm', 108, '108 m（2016 年に 103 m から伸びた）'),
  ]);

  add('year', [
    year('カップヌードルが発売された年は？', 1971),
    year('セブン-イレブンの日本 1 号店ができた年は？', 1974),
    year('ウォークマンが発売された年は？', 1979),
    year('500 円玉が登場した年は？', 1982),
    year('ファミコンが発売された年は？', 1983),
    year('東京ディズニーランドが開園した年は？', 1983),
    year('「写ルンです」が発売された年は？', 1986),
    year('消費税が始まった年は？', 1989),
    year('初代プレイステーションが発売された年は？', 1994),
    year('プリクラが登場した年は？', 1995),
    year('ポケモンの最初のゲーム（赤・緑）が出た年は？', 1996),
    year('Suica が始まった年は？', 2001),
    year('YouTube が始まった年は？', 2005),
    year('最初の iPhone が発表された年は？', 2007),
    year('LINE が始まった年は？', 2011),
    year('東京スカイツリーが開業した年は？', 2012),
    year('東京タワーが完成した年は？', 1958),
    year('東海道新幹線が開業した年は？', 1964),
    year('富士山が最後に噴火した年は？', 1707, 1000, 1900, 150),
  ]);

  add('seat', [
    area('席替え。いちばん「当たり」の席は？', 'classroom', 0.15, 0.85),
    area('先生にいちばん当てられやすい席は？', 'classroom', 0.5, 0.32),
    area('授業中に寝てもバレない席は？', 'classroom', 0.85, 0.85),
    area('映画館でいちばんいい席は？', 'cinema', 0.5, 0.62),
    area('初デートの映画。どの席を取る？', 'cinema', 0.62, 0.8),
    area('途中でトイレに行きそうな人が取るべき席は？', 'cinema', 0.1, 0.85),
    area('知らない人が 1 人乗っている。自分はどこに立つ？', 'elevator', 0.72, 0.68, '知らない人'),
    area('社長と 2 人きり。自分はどこに立つ？', 'elevator', 0.8, 0.8, '社長'),
    area('飲み会。いちばん偉い人が座る席は？', 'table', 0.25, 0.2),
    area('飲み会。幹事が座るべき席は？', 'table', 0.75, 0.82),
    area('飲み会。いちばん気楽に飲める席は？', 'table', 0.25, 0.6),
    area('山の「中腹」はどこ？', 'mountain', 0.5, 0.58),
    area('山の「ふもと」と呼べるのは、どこまで？', 'mountain', 0.25, 0.82),
  ]);

  // 「お題|左端|右端」を 1 行 1 問で読む
  K.parseCustom = function (text) {
    const out = [];
    String(text || '')
      .split(/\r?\n/)
      .forEach((ln) => {
        const parts = ln.split(/[|｜]/).map((s) => s.trim());
        if (!parts[0]) return;
        out.push({ type: 'line', title: parts[0].slice(0, 60), left: (parts[1] || '少ない').slice(0, 14), right: (parts[2] || '多い').slice(0, 14), custom: true, cat: 'custom' });
      });
    return out;
  };

  K.fmtValue = function (scale, v, rough) {
    if (scale.kind === 'time') {
      const m = Math.round((v * 60) / 5) * 5;
      return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
    }
    if (scale.kind === 'yen') return '¥' + (Math.round(v / 100) * 100).toLocaleString('en-US');
    if (scale.kind === 'year') return Math.round(v) + (rough ? '' : '年');
    const n = scale.max - scale.min <= 12 && !rough ? Math.round(v * 10) / 10 : Math.round(v);
    return n.toLocaleString('en-US') + (rough ? '' : scale.unit);
  };
  // x（0〜1）を、そのお題の値の文字にする。目盛りのないお題は null
  K.valueAt = function (q, x) {
    if (!q || !q.scale) return null;
    return K.fmtValue(q.scale, q.scale.min + (q.scale.max - q.scale.min) * x);
  };
  K.leftLabel = (q) => (q.scale ? K.fmtValue(q.scale, q.scale.min) : q.left);
  K.rightLabel = (q) => (q.scale ? K.fmtValue(q.scale, q.scale.max) : q.right);

  // ---- 図（600×600 の正方形） ----
  const T = (x, y, s, extra) => '<text x="' + x + '" y="' + y + '" class="f-text"' + (extra || '') + '>' + s + '</text>';
  const FIGS = {
    classroom: function () {
      let s = '<rect x="170" y="18" width="260" height="34" class="f-board"/>' + T(300, 42, '黒板') + '<rect x="255" y="74" width="90" height="30" class="f-desk"/>' + T(300, 96, '教卓', ' font-size="18"');
      s += '<path d="M14 130V570" class="f-wall"/>' + T(34, 350, '窓', ' font-size="24"') + T(566, 350, '廊下', ' font-size="22" writing-mode="vertical-rl"') + T(540, 46, '出入口', ' font-size="20"');
      for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) s += '<rect x="' + (72 + c * 80) + '" y="' + (148 + r * 86) + '" width="56" height="56" class="f-seat"/>';
      return s;
    },
    cinema: function () {
      let s = '<path d="M90 52Q300 14 510 52" class="f-screen"/>' + T(300, 86, 'スクリーン') + T(64, 586, '出入口', ' font-size="20"');
      for (let r = 0; r < 7; r++) for (let c = 0; c < 10; c++) s += '<rect x="' + (44 + c * 50 + (c > 4 ? 22 : 0)) + '" y="' + (136 + r * 58) + '" width="40" height="40" class="f-seat"/>';
      return s;
    },
    elevator: function (q) {
      let s = '<path d="M210 548H60V52H540V548H390" class="f-wall"/><path d="M210 548H390" class="f-door"/>' + T(300, 586, 'ドア') +
        '<rect x="474" y="400" width="40" height="110" class="f-desk"/>' + T(494, 388, 'ボタン', ' font-size="20"');
      if (q && q.who) s += '<circle cx="150" cy="150" r="44" class="f-who"/>' + T(150, 228, q.who, ' font-size="24"');
      return s;
    },
    table: function () {
      let s = '<rect x="215" y="96" width="170" height="400" class="f-desk"/>' + T(300, 72, '奥の壁') + T(300, 586, '入口') + '<path d="M40 30H560" class="f-wall"/><path d="M250 548H350" class="f-door"/>';
      for (let i = 0; i < 4; i++) s += '<rect x="126" y="' + (108 + i * 98) + '" width="70" height="78" class="f-seat"/><rect x="404" y="' + (108 + i * 98) + '" width="70" height="78" class="f-seat"/>';
      return s;
    },
    mountain: function () {
      return '<path d="M20 560L196 268L244 310L306 70L372 236L410 196L580 560Z" class="f-hill"/><path d="M0 560H600" class="f-wall"/>' + T(306, 46, '山頂', ' font-size="24"');
    },
  };
  K.figSvg = function (q) {
    const f = FIGS[q.fig] || FIGS.classroom;
    return '<svg class="body-svg" viewBox="0 0 600 600" aria-hidden="true">' + f(q) + '</svg>';
  };

  // お題の絵を作る。area が 0〜1 の座標の箱、layer はその上に点を置く層
  K.buildFigure = function (q) {
    const root = document.createElement('div');
    if (q.type === 'body') {
      root.className = 'fig fig-body';
      root.innerHTML = '<div class="fig-area">' + K.figSvg(q) + '<div class="fig-layer"></div></div>';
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
