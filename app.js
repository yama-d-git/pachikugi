(function () {
  const $ = id => document.getElementById(id);
  const view = $('view'), ctx = view.getContext('2d');
  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', { willReadFrequently: true });
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.loop = true;

  const MAX = 1600;          // 解析・表示する画像の長辺
  let source = null;         // 画像か video
  let roi = null, drag = null;
  let nails = [], tracks = [];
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

  function draw() {
    ctx.drawImage(work, 0, 0);
    ctx.lineWidth = Math.max(2, view.width / 500);
    ctx.font = `bold ${Math.max(12, view.width / 70)}px system-ui`;
    ctx.textAlign = 'center';
    for (const n of nails) {
      const a = n.dev === null ? 9 : Math.abs(n.dev);
      ctx.strokeStyle = ctx.fillStyle = n.dev === null ? '#fff' : a < 2 ? '#3f3' : a < 4 ? '#ff3' : '#f44';
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 2, 0, 2 * Math.PI); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(n.x, n.y);
      ctx.lineTo(n.x + Math.sin(n.ang) * n.r * 5, n.y - Math.cos(n.ang) * n.r * 5); ctx.stroke();
      if (n.dev !== null && a >= 2) ctx.fillText((n.dev > 0 ? '+' : '') + n.dev.toFixed(0), n.x, n.y + n.r * 3);
    }
    const box = drag || roi;
    if (box) { ctx.strokeStyle = '#0cf'; ctx.strokeRect(box.x, box.y, box.w, box.h); }
  }

  const status = text => { $('status').textContent = text; };
  const report = ms => status(`釘 ${nails.length} 本 / 解析 ${ms.toFixed(0)} ミリ秒`);

  function runStill() {
    grab();
    const { found, ms } = analyze();
    nails = found; draw(); report(ms);
  }

  function loop(id) {
    if (id !== session) return;
    if (video.readyState >= 2) {
      grab();
      const { found, ms } = analyze();
      nails = smooth(found); draw(); report(ms);
    }
    setTimeout(() => requestAnimationFrame(() => loop(id)), 30);
  }

  function stop() {
    session++;
    if (video.srcObject) { video.srcObject.getTracks().forEach(t => t.stop()); video.srcObject = null; }
    video.pause(); video.removeAttribute('src');
    roi = drag = null; nails = []; tracks = [];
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
  let start = null;
  view.onpointerdown = e => { if (source) { start = point(e); view.setPointerCapture(e.pointerId); } };
  view.onpointermove = e => {
    if (!start) return;
    const p = point(e);
    drag = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
    draw();
  };
  view.onpointerup = view.onpointercancel = () => {
    if (drag && drag.w > 40 && drag.h > 40) { roi = drag; tracks = []; }
    start = drag = null;
    if (source && source !== video) runStill();
  };
  $('reset').onclick = () => { roi = null; tracks = []; if (source && source !== video) runStill(); };
})();
