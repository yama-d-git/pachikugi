// 参考写真の撮影:中央の縦横線とスマホの傾きを表示して、線の入らない写真を保存する。
(function () {
  const style = document.createElement('style');
  style.textContent = `
    #shoot { display: none; }
    body.shooting > .bar, body.shooting > p, body.shooting > canvas, body.shooting > #anno, body.shooting > #annoOpen { display: none; }
    body.shooting #shoot { display: block; }
    body.annotating > #shootOpen { display: none; }
    #shootOpen { margin: 8px 8px 0; }
    #shoot .tilt { display: flex; flex-wrap: wrap; gap: 16px; padding: 0 8px 8px; font-size: 22px; font-variant-numeric: tabular-nums; }
    #shoot .ok { color: #3f3; }
    #shoot .view { position: relative; width: fit-content; margin: 0 auto; }
    #shoot video { display: block; max-width: 100%; max-height: 65vh; }
    #shoot .v, #shoot .h { position: absolute; background: rgba(255,255,255,.7); pointer-events: none; }
    #shoot .v { left: 50%; top: 0; bottom: 0; width: 1px; }
    #shoot .h { top: 50%; left: 0; right: 0; height: 1px; }`;
  document.head.appendChild(style);

  const open = document.createElement('button');
  open.id = 'shootOpen'; open.textContent = '参考写真を撮る';
  const root = document.createElement('div');
  root.id = 'shoot';
  root.innerHTML = `
    <div class="bar"><button id="shootTake" disabled>撮る</button><button id="shootBase" disabled>基準にする</button><button id="shootClear">基準を消す</button></div>
    <div class="tilt"><span id="shootRoll">左右 --</span><span id="shootPitch">前後 --</span><span id="shootDiff"></span></div>
    <div class="view"><video muted playsinline></video><div class="v"></div><div class="h"></div></div>
    <p id="shootStatus"></p>
    <p id="shootRaw"></p>
    <p>左右:0度で水平です(1度以内で緑)。前後:0度でスマホが垂直、「下向き」は上からのぞいている角度です。<br>
    「基準にする」を押すと今の前後の角度を記憶して、差を表示します(1度以内で緑、プラスは基準より下向き)。保存する写真に線は入りません。</p>`;
  document.querySelector('.ver').after(open, root);

  const $ = s => root.querySelector(s);
  const video = $('video'), take = $('#shootTake');
  const status = text => { $('#shootStatus').textContent = text; };
  const DEG = Math.PI / 180;
  let up = null, roll = null, pitch = null, session = 0;
  let tiltText = '向き --', gravityText = '重力 --';

  // 前後の基準の角度。次に開いたときも使えるようにブラウザに残す
  const BASE = 'pachikugi-base-pitch';
  let base = null;
  try { const v = parseFloat(localStorage.getItem(BASE)); if (Number.isFinite(v)) base = v; } catch (e) { /* 残せなくても使える */ }
  function showDiff() {
    const e = $('#shootDiff');
    if (base === null) { e.textContent = ''; return; }
    const d = pitch === null ? null : Math.round((pitch - base) * 10) / 10 || 0;
    e.textContent = d === null ? '基準との差 --' : `基準との差 ${d > 0 ? '+' : ''}${d.toFixed(1)}度`;
    e.classList.toggle('ok', d !== null && Math.abs(d) <= 1);
  }
  function setBase(v) {
    base = v;
    try { if (v === null) localStorage.removeItem(BASE); else localStorage.setItem(BASE, v); } catch (e) { /* 残せなくても使える */ }
    showDiff();
  }

  // 調査用:センサーの値をそのまま表示する
  const fix = v => v === null || v === undefined ? '--' : v.toFixed(1);
  const showRaw = () => { $('#shootRaw').textContent = `調査用: ${tiltText} / ${gravityText}`; };
  function onMotion(e) {
    const g = e.accelerationIncludingGravity;
    if (!g) return;
    gravityText = `重力 x${fix(g.x)} y${fix(g.y)} z${fix(g.z)}`;
    showRaw();
  }

  // 端末の向き(beta, gamma)から「真上」の向きを求め、画面の回転を打ち消して角度にする
  function onTilt(e) {
    if (e.beta === null || e.gamma === null) return;
    const turn = screen.orientation ? screen.orientation.angle : window.orientation;
    tiltText = `向き β${fix(e.beta)} γ${fix(e.gamma)} 画面${turn}(旧${window.orientation})`;
    showRaw();
    const b = e.beta * DEG, g = e.gamma * DEG;
    const now = [-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g)];
    up = up ? up.map((v, i) => v * 0.7 + now[i] * 0.3) : now;     // 手ぶれで数字が暴れないようにならす
    const a = ((screen.orientation ? screen.orientation.angle : window.orientation) || 0) * DEG;
    const sx = up[0] * Math.cos(a) - up[1] * Math.sin(a), sy = up[0] * Math.sin(a) + up[1] * Math.cos(a);
    roll = Math.atan2(sx, sy) / DEG;                             // プラスは左下がり
    pitch = Math.asin(Math.max(-1, Math.min(1, up[2] / Math.hypot(...up)))) / DEG;   // プラスは下向き
    const r = Math.abs(roll), p = Math.abs(pitch);
    $('#shootRoll').textContent = `左右 ${r.toFixed(1)}度${r < 0.05 ? '' : roll > 0 ? ' 左下がり' : ' 右下がり'}`;
    $('#shootRoll').classList.toggle('ok', r <= 1);
    $('#shootBase').disabled = false;
    showDiff();
    $('#shootPitch').textContent = `前後 ${p.toFixed(1)}度${p < 0.05 ? '' : pitch > 0 ? ' 下向き' : ' 上向き'}`;
  }

  async function start() {
    const id = ++session;
    up = roll = pitch = null;
    $('#shootRoll').textContent = '左右 --'; $('#shootPitch').textContent = '前後 --';
    showDiff();
    status('');
    tiltText = '向き --'; gravityText = '重力 --'; showRaw();
    // iPhone はボタンを押した直後でないと許可を聞けないので、カメラより先に呼ぶ
    const D = window.DeviceOrientationEvent;
    const asked = D && D.requestPermission ? D.requestPermission().catch(() => 'denied') : Promise.resolve(D ? 'granted' : 'denied');
    const M = window.DeviceMotionEvent;
    const askedMotion = M && M.requestPermission ? M.requestPermission().catch(() => 'denied') : Promise.resolve('granted');
    askedMotion.then(a => { if (a === 'granted' && id === session) window.addEventListener('devicemotion', onMotion); });
    if (await asked === 'granted') window.addEventListener('deviceorientation', onTilt);
    else status('傾きセンサーが使えないため、角度は表示できません。');
    if (!navigator.mediaDevices) { status('カメラは https か localhost で開いたときだけ使えます。'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 4032 }, height: { ideal: 3024 } }, audio: false
      });
      if (id !== session) { stream.getTracks().forEach(t => t.stop()); return; }
      video.srcObject = stream;
      await video.play();
      take.disabled = false;
      setTimeout(() => { if (id === session && roll === null) status('傾きが取れません(パソコンなどセンサーのない端末)。'); }, 1500);
    } catch (err) { status('カメラを開始できませんでした: ' + err.message); }
  }

  function end() {
    session++;
    window.removeEventListener('deviceorientation', onTilt);
    window.removeEventListener('devicemotion', onMotion);
    if (video.srcObject) { video.srcObject.getTracks().forEach(t => t.stop()); video.srcObject = null; }
    take.disabled = true;
    $('#shootBase').disabled = true;
  }

  // ファイル名に撮影時刻と傾きを残す。r は左右(プラスは左下がり)、p は前後(プラスは下向き)
  function fileName() {
    const d = new Date(), two = n => String(n).padStart(2, '0');
    const time = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
    return `kugi_${time}${roll === null ? '' : `_r${roll.toFixed(1)}_p${pitch.toFixed(1)}`}.jpg`;
  }

  $('#shootBase').onclick = () => { if (pitch !== null) setBase(pitch); };
  $('#shootClear').onclick = () => setBase(null);

  take.onclick = () => {
    if (video.readyState < 2) return;
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    const name = fileName();
    c.toBlob(async blob => {
      const file = new File([blob], name, { type: 'image/jpeg' });
      const done = `${c.width}×${c.height} ${name}`;
      // スマホは共有メニューから「画像を保存」を選べるようにする
      if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); status('保存の操作をしました: ' + done); }
        catch (e) { status('保存を取りやめました。'); }
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      status('ダウンロードしました: ' + done);
    }, 'image/jpeg', 0.95);
  };

  open.onclick = () => {
    const on = document.body.classList.toggle('shooting');
    open.textContent = on ? '解析の画面に戻る' : '参考写真を撮る';
    if (on) { window.PachiKugiStop(); start(); } else end();
  };
})();
