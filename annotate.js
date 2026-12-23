// 正解データ作り:写真の釘の頭と根元をクリックして線を引き、JSON で保存する。
// index.html をPCで直接開いたとき(file:)だけ使える。
(function () {
  if (location.protocol !== 'file:') return;

  const style = document.createElement('style');
  style.textContent = `
    #anno { display: none; }
    body.annotating > .bar, body.annotating > p, body.annotating > canvas { display: none; }
    body.annotating #anno { display: block; }
    #anno .box { height: 75vh; overflow: auto; margin: 0 8px; border: 1px solid #555; }
    #anno .stage { position: relative; }
    #anno img, #anno svg { position: absolute; left: 0; top: 0; width: 100%; height: 100%; -webkit-user-drag: none; user-select: none; }
    #anno svg { cursor: crosshair; }
    #anno line, #anno circle { vector-effect: non-scaling-stroke; fill: none; }
    #anno button.on { background: #066; }
    #annoOpen { margin: 8px 8px 0; }`;
  document.head.appendChild(style);

  const open = document.createElement('button');
  open.id = 'annoOpen'; open.textContent = '正解の線を引く';
  const root = document.createElement('div');
  root.id = 'anno';
  root.innerHTML = `
    <div class="bar">
      <label class="btn">写真を選ぶ<input type="file" id="annoFile" accept="image/*,.json" multiple></label>
      <button id="annoCenter">中心線を合わせる</button>
      <button id="annoUndo">1本戻す</button>
      <button id="annoClear">全部消す</button>
      <button id="annoIn">拡大</button>
      <button id="annoOut">縮小</button>
      <button id="annoSave">保存</button>
    </div>
    <p id="annoStatus"></p>
    <div class="box"><div class="stage"><img alt=""><svg></svg></div></div>
    <p>釘の頭 → 根元(盤面に刺さっている側)の順にクリックすると線になります。ホイールで拡大縮小、ドラッグで移動。<br>
    右クリック:引きかけを取り消し / 線の上なら、その線を削除。保存したファイルは sankou フォルダに置いてください。</p>`;
  document.querySelector('.ver').after(open, root);

  const $ = s => root.querySelector(s);
  const box = $('.box'), stage = $('.stage'), img = $('img'), svg = $('svg');
  let data = null;           // { image, width, height, centerX, nails: [{head, root}] }
  let pending = null, cursor = null, zoom = 1, centering = false, press = null;

  const key = name => 'pachikugi-anno:' + name;
  const status = text => { $('#annoStatus').textContent = text; };

  function summary() {
    if (!data) { status('写真をここにドラッグ&ドロップするか、「写真を選ぶ」で開いてください。'); return; }
    status(`${data.image} / ${data.nails.length} 本 / ` +
      (centering ? 'ヘソ釘の位置をクリックして中心線を合わせる' : pending ? '根元をクリック' : '頭をクリック'));
  }

  function el(tag, attrs) {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    svg.appendChild(e);
  }

  function draw() {
    svg.textContent = '';
    if (!data) return;
    const r = 4 / zoom;      // 画面上でおよそ4画素
    const line = (a, b, color) => el('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: color, 'stroke-width': 2 });
    const dot = (p, color) => el('circle', { cx: p[0], cy: p[1], r, stroke: color, 'stroke-width': 2 });
    line([data.centerX, 0], [data.centerX, data.height], 'rgba(255,255,255,.7)');
    for (const n of data.nails) { line(n.head, n.root, '#0f0'); dot(n.head, '#0f0'); dot(n.root, '#0cf'); }
    if (pending) { dot(pending, '#ff3'); if (cursor) line(pending, cursor, '#ff3'); }
  }

  // 途中の内容はブラウザに残し、同じ名前の写真を開き直すと戻す
  function changed() {
    if (data) try { localStorage.setItem(key(data.image), JSON.stringify(data)); } catch (e) { /* 保存できなくても続ける */ }
    draw(); summary();
  }

  function setZoom(z, cx, cy) {
    if (!data) return;
    const fit = Math.min(box.clientWidth / data.width, box.clientHeight / data.height);
    const next = Math.min(4, Math.max(fit, z));
    const b = box.getBoundingClientRect();
    const px = cx === undefined ? box.clientWidth / 2 : cx - b.left;
    const py = cy === undefined ? box.clientHeight / 2 : cy - b.top;
    const ix = (box.scrollLeft + px) / zoom, iy = (box.scrollTop + py) / zoom;
    zoom = next;
    stage.style.width = data.width * zoom + 'px'; stage.style.height = data.height * zoom + 'px';
    box.scrollLeft = ix * zoom - px; box.scrollTop = iy * zoom - py;
    draw();
  }

  const readText = f => new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ng; r.readAsText(f); });

  // 保存した JSON を一緒に渡すと、続きから直せる
  async function load(files) {
    const list = [...files];
    const photo = list.find(f => f.type.startsWith('image/'));
    const json = list.find(f => /\.json$/i.test(f.name));
    let saved = null;
    if (json) try { saved = JSON.parse(await readText(json)); } catch (e) { status('JSON を読み込めませんでした。'); return; }
    if (!photo) {
      if (saved && data && saved.image === data.image && Array.isArray(saved.nails)) { data = saved; pending = null; changed(); }
      else status('先に、対応する写真を開いてください。');
      return;
    }
    img.onload = () => {
      if (!saved) try { saved = JSON.parse(localStorage.getItem(key(photo.name))); } catch (e) { saved = null; }
      const same = saved && saved.width === img.naturalWidth && saved.height === img.naturalHeight;
      data = same ? { ...saved, image: photo.name }
        : { image: photo.name, width: img.naturalWidth, height: img.naturalHeight, centerX: img.naturalWidth / 2, nails: [] };
      pending = null; zoom = 1;
      svg.setAttribute('viewBox', `0 0 ${data.width} ${data.height}`);
      setZoom(0);            // 全体が入る大きさにする
      summary();
    };
    img.onerror = () => status('この画像は読み込めませんでした。');
    img.src = URL.createObjectURL(photo);
  }

  const point = e => {
    const b = svg.getBoundingClientRect();
    return [Math.round((e.clientX - b.left) / zoom), Math.round((e.clientY - b.top) / zoom)];
  };

  // 点 p と線分の距離
  function distance(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }

  svg.onpointerdown = e => {
    if (!data || e.button !== 0) return;
    press = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop, moved: false };
    svg.setPointerCapture(e.pointerId);
  };
  svg.onpointermove = e => {
    if (press) {
      const dx = e.clientX - press.x, dy = e.clientY - press.y;
      if (Math.hypot(dx, dy) > 5) press.moved = true;
      if (press.moved) { box.scrollLeft = press.left - dx; box.scrollTop = press.top - dy; return; }
    }
    if (pending) { cursor = point(e); draw(); }
  };
  svg.onpointerup = e => {
    const click = press && !press.moved;
    press = null;
    if (!click) return;
    const p = point(e);
    if (centering) { data.centerX = p[0]; centering = false; $('#annoCenter').classList.remove('on'); }
    else if (!pending) { pending = p; cursor = null; }
    else { data.nails.push({ head: pending, root: p }); pending = null; }
    changed();
  };
  svg.oncontextmenu = e => {
    e.preventDefault();
    if (!data) return;
    if (pending) pending = null;
    else {
      const p = point(e);
      const i = data.nails.findIndex(n => distance(p, n.head, n.root) < 8 / zoom);
      if (i >= 0) data.nails.splice(i, 1);
    }
    changed();
  };
  box.addEventListener('wheel', e => { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.25 : 0.8), e.clientX, e.clientY); }, { passive: false });

  $('#annoIn').onclick = () => setZoom(zoom * 1.25);
  $('#annoOut').onclick = () => setZoom(zoom * 0.8);
  $('#annoCenter').onclick = () => {
    if (!data) return;
    centering = !centering; pending = null;
    $('#annoCenter').classList.toggle('on', centering);
    changed();
  };
  $('#annoUndo').onclick = () => { if (!data) return; if (pending) pending = null; else data.nails.pop(); changed(); };
  $('#annoClear').onclick = () => {
    if (!data || !confirm('この写真の線を全部消しますか?')) return;
    data.nails = []; pending = null; changed();
  };
  $('#annoSave').onclick = () => {
    if (!data) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    a.download = data.image.replace(/\.[^.]*$/, '') + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
    status(`${a.download} を保存しました(${data.nails.length} 本)。`);
  };
  $('#annoFile').onchange = e => { const files = [...e.target.files]; e.target.value = ''; load(files); };

  // 線を引く画面を開いている間は、ドラッグ&ドロップの行き先を切り替える
  let appDrop = null;
  open.onclick = () => {
    const on = document.body.classList.toggle('annotating');
    open.textContent = on ? '解析の画面に戻る' : '正解の線を引く';
    if (on) {
      appDrop = window.ondrop;
      window.ondrop = e => { e.preventDefault(); document.body.classList.remove('over'); load(e.dataTransfer.files); };
      summary();
    } else window.ondrop = appDrop;
  };
})();
