// 効果音（Web Audio で作る。音声ファイルは使わない）
(function () {
  const K = window.K;
  let ctx = null;

  function tone(freq, dur, type, vol, delay, slideTo) {
    if (!ctx) return;
    const t0 = ctx.currentTime + (delay || 0);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.2, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  K.sfx = {
    // ブラウザは、クリックなどの操作のあとでないと音を出せない
    enable() {
      try {
        if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') ctx.resume();
      } catch (e) {}
    },
    join() { tone(660, 0.12, 'triangle', 0.18); tone(990, 0.16, 'triangle', 0.18, 0.09); },
    phase() { tone(523, 0.1, 'square', 0.1); tone(784, 0.18, 'square', 0.1, 0.1); },
    tick() { tone(1200, 0.05, 'square', 0.07); },
    drop(i) { tone(520 + (i || 0) * 40, 0.22, 'sine', 0.3, 0, 140); tone(90, 0.12, 'triangle', 0.3, 0.02); },
    ring() { tone(300, 0.5, 'sawtooth', 0.06, 0, 900); },
    ok() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.28, 'square', 0.12, i * 0.11)); tone(1319, 0.6, 'triangle', 0.2, 0.44); },
    ng() { tone(196, 0.5, 'sawtooth', 0.16); tone(185, 0.5, 'sawtooth', 0.16, 0.02); },
    spot() { tone(880, 0.08, 'square', 0.1); tone(880, 0.08, 'square', 0.1, 0.14); tone(1175, 0.3, 'square', 0.1, 0.28); },
    end() { tone(440, 0.5, 'triangle', 0.2, 0, 220); },
    fanfare() { [392, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 'square', 0.12, i * 0.14)); },
  };
})();
