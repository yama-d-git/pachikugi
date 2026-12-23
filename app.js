(function () {
  const $ = id => document.getElementById(id);
  const view = $('view'), ctx = view.getContext('2d');
  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', { willReadFrequently: true });
  const patch = document.createElement('canvas');   // タップ指定で元の解像度を切り出す
  const pctx = patch.getContext('2d', { willReadFrequently: true });
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.loop = true;

  const MAX = 1600;          // 解析・表示する画像の長辺
  let source = null;         // 画像か video
  let roi = null, drag = null;
  let nails = [], tracks = [];
  let tapMode = true;
  let taps = [];             // タップ指定した釘。座標は元の画像の画素
  let session = 0;

  const size = s => s === video ? [video.videoWidth, video.videoHeight] : [s.naturalWidth || s.width, s.naturalHeight || s.height];

  function grab() {
    const [sw, sh] = size(source);
    const k = Math.min(1, MAX / Math.max(sw, sh));
    const w = Math.round(sw * k), h = Math.round(sh * k);
    if (work.width !== w || work.height !== h) { work.width = view.width = w; work.height = view.height = h; }
    wctx.drawImage(source, 0, 0, w, h);
  }

  function analyze() {
    const r = roi || { x: 0, y: 0, w: work.width, h: work.height };
    const img = wctx.getImageData(r.x, r.y, r.w, r.h);
    const t = performance.now();
    const found = NailDetect.detect(img, Math.min(work.width, work.height))
      .map(n => ({ ...n, x: n.x + r.x, y: n.y + r.y }));
    return { found, ms: performance.now() - t };
  }

  // 動画では同じ釘を追いかけ、直近の値の中央値を出してちらつきを抑える
  function smooth(found) {
    const next = [];
    for (const n of found) {
      const old = tracks.find(t => !t.used && Math.hypot(t.x - n.x, t.y - n.y) < n.r * 2);
      if (old) old.used = true;
      const devs = (old ? old.devs : []).concat(n.dev === null ? [] : [n.dev]).slice(-9);
      next.push({ ...n, devs, seen: old ? old.seen + 1 : 1, used: false });
    }
    tracks = next;
    return next.filter(t => t.seen >= 3).map(t => {
      const s = [...t.devs].sort((a, b) => a - b);
      return { ...t, dev: s.length ? s[s.length >> 1] : null };
    });
  }

  // 画面上の点 p の周りを元の解像度で切り出して、1本分を読む
  function measureAt(p) {
    const [sw, sh] = size(source);
    const k = view.width / sw, unit = Math.min(sw, sh);
    const tx = p.x / k, ty = p.y / k, half = Math.ceil(unit * 0.028 * 6);
    const x0 = Math.max(0, Math.floor(tx - half)), y0 = Math.max(0, Math.floor(ty - half));
    const w = Math.min(sw, Math.ceil(tx + half)) - x0, h = Math.min(sh, Math.ceil(ty + half)) - y0;
    patch.width = w; patch.height = h;
    pctx.drawImage(source, x0, y0, w, h, 0, 0, w, h);
    const n = NailDetect.measure(pctx.getImageData(0, 0, w, h), tx - x0, ty - y0, unit);
    n.x += x0; n.y += y0;
    return n;
  }

  // 指定済みの釘を比べ直して表示する
  function showTaps() {
    const [sw, sh] = size(source);
    const k = view.width / sw;
    NailDetect.judge(taps, sw, sh);
    nails = taps.map(n => ({ ...n, x: n.x * k, y: n.y * k, r: n.r * k }));
    draw();
    const left = NailDetect.MIN_NAILS - taps.length;
    status(!taps.length ? '釘の頭をタップしてください。2本指で拡大できます。'
      : left > 0 ? `指定 ${taps.length} 本(あと ${left} 本で判定します)`
      : `指定 ${taps.length} 本 / 判定 ${taps.filter(n => n.dev !== null).length} 本(同じ釘をもう一度タップすると取り消し)`);
  }

  function tap(p) {
    const k = view.width / size(source)[0];
    const i = taps.findIndex(n => Math.hypot(n.x * k - p.x, n.y * k - p.y) < n.r * k * 1.2);
    if (i >= 0) taps.splice(i, 1); else taps.push(measureAt(p));
    showTaps();
  }

  // ヘソ釘を合わせるための中央の線。表示用の画面だけに描き、解析する画像には入れない
  function drawCenter() {
    const x = view.width / 2, y = view.height / 2;
    ctx.lineWidth = Math.max(1, view.width / 800);
    ctx.strokeStyle = 'rgba(255,255,255,.6)';
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, view.height); ctx.moveTo(0, y); ctx.lineTo(view.width, y); ctx.stroke();
  }

  function draw() {
    ctx.drawImage(work, 0, 0);
    // 「1枚で解析」で止めた画像(source が canvas)には線を出さない。符号の左右分けはチェックに従う
    if ($('center').checked && !(source instanceof HTMLCanvasElement)) drawCenter();
    ctx.lineWidth = Math.max(2, view.width / 500);
    ctx.font = `bold ${Math.max(12, view.width / 70)}px system-ui`;
    ctx.textAlign = 'center';
    for (const n of nails) {
      const a = n.dev === null ? 9 : Math.abs(n.dev);
      ctx.strokeStyle = ctx.fillStyle = n.dev === null ? '#fff' : a < 2 ? '#3f3' : a < 4 ? '#ff3' : '#f44';
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 2, 0, 2 * Math.PI); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(n.x, n.y);
      ctx.lineTo(n.x + Math.sin(n.ang) * n.r * 4, n.y - Math.cos(n.ang) * n.r * 4); ctx.stroke();
      if (n.dev !== null && a >= 2) {
        // dev は頭が左に寄るとプラス。中心線があるときは、右半分を反転して外向きをプラスにする
        const v = $('center').checked && n.x > view.width / 2 ? -n.dev : n.dev;
        ctx.fillText((v > 0 ? '+' : '') + v.toFixed(0), n.x, n.y + n.r * 3);
      }
    }
    const box = drag || roi;
    if (box) { ctx.strokeStyle = '#0cf'; ctx.strokeRect(box.x, box.y, box.w, box.h); }
  }

  const status = text => { $('status').textContent = text; };
  const report = ms => status(`釘 ${nails.length} 本 / 解析 ${ms.toFixed(0)} ミリ秒`);

  function runStill() {
    grab();
    if (tapMode) { showTaps(); return; }
    const { found, ms } = analyze();
    nails = found; draw(); report(ms);
  }

  function loop(id) {
    if (id !== session) return;
    if (video.readyState >= 2) {
      grab();
      if (tapMode) {
        nails = []; draw(); status('「1枚で解析」で止めてから、釘の頭をタップしてください。');
        setTimeout(() => requestAnimationFrame(() => loop(id)), 30);
        return;
      }
      const { found, ms } = analyze();
      nails = smooth(found); draw(); report(ms);
    }
    setTimeout(() => requestAnimationFrame(() => loop(id)), 30);
  }

  function stop() {
    session++;
    if (video.srcObject) { video.srcObject.getTracks().forEach(t => t.stop()); video.srcObject = null; }
    video.pause(); video.removeAttribute('src');
    roi = drag = null; nails = []; tracks = []; taps = [];
    source = null; $('shot').disabled = true;
  }

  function load(f) {
    if (!f) return;
    if (!/^(image|video)\//.test(f.type)) { status('写真か動画のファイルを選んでください。'); return; }
    stop();
    const url = URL.createObjectURL(f);
    if (f.type.startsWith('video/')) {
      source = video; video.src = url; video.play(); $('shot').disabled = false; loop(session);
    } else {
      const img = new Image();
      img.onload = () => { source = img; status('解析中…'); setTimeout(runStill, 30); };
      img.onerror = () => status('この画像は読み込めませんでした。');
      img.src = url;
    }
  }

  // 参考写真の画面(camera.js)へ移る前に、こちらのカメラや動画を止める
  window.PachiKugiStop = () => {
    stop();
    ctx.clearRect(0, 0, view.width, view.height);
    status('写真か動画を選ぶ(PCはドラッグ&ドロップも可)か、カメラを開始してください。');
  };

  $('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; load(f); };

  // PC: 画面のどこにファイルを落としても読み込む
  window.ondragover = e => { e.preventDefault(); document.body.classList.add('over'); };
  window.ondragleave = e => { if (!e.relatedTarget) document.body.classList.remove('over'); };
  window.ondrop = e => { e.preventDefault(); document.body.classList.remove('over'); load(e.dataTransfer.files[0]); };

  // 表示中のカメラ・動画の今の1コマを止めて解析する。囲んだ範囲は引き継ぐ。
  $('shot').onclick = () => {
    if (source !== video || video.readyState < 2) return;
    const frame = document.createElement('canvas');
    frame.width = video.videoWidth; frame.height = video.videoHeight;
    frame.getContext('2d').drawImage(video, 0, 0);
    const keep = roi;
    stop();
    source = frame; roi = keep;
    runStill();
  };

  $('camera').onclick = async () => {
    stop();
    if (!navigator.mediaDevices) { status('カメラは https か localhost で開いたときだけ使えます。'); return; }
    try {
      video.srcObject = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false
      });
      await video.play();
      source = video; $('shot').disabled = false; loop(session);
    } catch (err) { status('カメラを開始できませんでした: ' + err.message); }
  };

  const point = e => {
    const b = view.getBoundingClientRect();
    return {
      x: Math.round(Math.min(view.width, Math.max(0, (e.clientX - b.left) * view.width / b.width))),
      y: Math.round(Math.min(view.height, Math.max(0, (e.clientY - b.top) * view.height / b.height)))
    };
  };
  // タップ指定では指での拡大と移動をブラウザに任せ、ほぼ動かさずに離したときだけ指定にする
  let start = null, press = null;
  const fingers = new Set();
  function setMode(on) {
    tapMode = on;
    view.style.touchAction = on ? 'manipulation' : 'none';
    $('mode').textContent = on ? '方式: タップ指定' : '方式: 自動';
    $('reset').textContent = on ? '指定を全部消す' : '範囲を解除';
    nails = []; tracks = []; roi = drag = start = press = null;
    if (source && source !== video) runStill();
  }
  $('center').onchange = () => { if (source && work.width) draw(); };
  $('mode').onclick = () => setMode(!tapMode);
  view.onpointerdown = e => {
    if (!source) return;
    fingers.add(e.pointerId);
    if (tapMode) {
      press = fingers.size === 1 && source !== video ? { x: e.clientX, y: e.clientY } : null;
      return;
    }
    start = point(e); view.setPointerCapture(e.pointerId);
  };
  view.onpointermove = e => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) press = null;
    if (!start) return;
    const p = point(e);
    drag = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
    draw();
  };
  view.onpointerup = view.onpointercancel = e => {
    fingers.delete(e.pointerId);
    if (tapMode) {
      if (press && e.type === 'pointerup') tap(point(e));
      press = null;
      return;
    }
    if (drag && drag.w > 40 && drag.h > 40) { roi = drag; tracks = []; }
    start = drag = null;
    if (source && source !== video) runStill();
  };
  $('reset').onclick = () => { roi = null; tracks = []; taps = []; if (source && source !== video) runStill(); };
  setMode(true);
})();
