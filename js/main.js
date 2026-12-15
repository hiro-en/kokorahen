// 入口：URL を見て、最初の画面・TV・スマホのどれを出すか決める
(function () {
  const K = window.K;
  const p = K.params;

  // iPhone の Safari で、ダブルタップやピンチで拡大されないようにする
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  let lastEnd = 0;
  document.addEventListener(
    'touchend',
    (e) => {
      const now = Date.now();
      if (now - lastEnd < 320 && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) e.preventDefault();
      lastEnd = now;
    },
    { passive: false }
  );

  const host = K.cleanCode(p.get('host'));
  if (host.length === 4) {
    document.body.className = 'is-tv';
    K.startHost(host);
    return;
  }
  if (p.has('r') || p.has('join')) {
    document.body.className = 'is-phone';
    K.startPhone(K.cleanCode(p.get('r')));
    return;
  }

  document.body.className = 'is-home';
  K.$('#app').innerHTML =
    '<main class="home">' +
    '<h1 class="logo"><span>ここらへん</span><span>地図</span></h1>' +
    '<p class="home-lead">みんなの「ここらへん」を重ねるゲーム</p>' +
    '<div class="home-btns">' +
    '<button class="btn btn-yellow" id="mk">部屋を作る<small>TV につないだ PC で</small></button>' +
    '<button class="btn btn-white" id="jn">参加する<small>自分のスマホで</small></button>' +
    '</div></main>';
  K.$('#mk').addEventListener('click', () => {
    location.href = K.baseUrl() + '?host=' + K.newCode() + K.carry();
  });
  K.$('#jn').addEventListener('click', () => {
    location.href = K.baseUrl() + '?join=1' + K.carry();
  });
})();
