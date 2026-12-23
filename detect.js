// 釘の頭を金色で探し、軸の向きを調べて、周りの釘の向きとのずれを出す。
// ブラウザと Node の両方で使える。入力は ImageData 形式 {data, width, height}。
(function (root) {
  const DEG = Math.PI / 180;

  // 金色(色相16〜72度、彩度・明度が高め)の画素を1にする
  function goldMask(data, w, h) {
    const m = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
      if (max < 80 || d * 255 < 90 * max) continue;
      let hue;
      if (max === r) hue = 60 * (g - b) / d;
      else if (max === g) hue = 60 * (b - r) / d + 120;
      else continue;
      if (hue >= 16 && hue <= 72) m[i] = 1;
    }
    return m;
  }

  // 金色のかたまりのうち、大きさと形が釘の頭らしいものを返す
  function findHeads(mask, w, h, unit) {
    const seen = new Uint8Array(w * h), stack = new Int32Array(w * h), heads = [];
    const minSide = unit * 0.006, maxSide = unit * 0.022;
    for (let s = 0; s < w * h; s++) {
      if (!mask[s] || seen[s]) continue;
      let n = 0, area = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
      stack[n++] = s; seen[s] = 1;
      while (n) {
        const p = stack[--n], x = p % w, y = (p / w) | 0;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
          if (q >= 0 && q < w * h && mask[q] && !seen[q]) { seen[q] = 1; stack[n++] = q; }
        }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (bw < minSide || bw > maxSide || bh < minSide * 0.7 || bh > maxSide) continue;
      if (area / (bw * bh) < 0.5) continue;
      heads.push({ x: sx / area, y: sy / area, r: Math.max(bw, bh) / 2 });
    }
    return heads;
  }

  // 頭から角度 ang(0=真上、右が正)に伸びる線が、両脇とどれだけ違うか
  function lineScore(img, head, ang) {
    const { data, width: w, height: h } = img;
    const dx = Math.sin(ang), dy = -Math.cos(ang), nx = -dy, ny = dx;
    const off = Math.max(2, head.r * 0.6), step = Math.max(1, head.r / 10);
    const diffs = [];
    const at = (x, y) => {
      const xi = Math.min(w - 1, Math.max(0, Math.round(x)));
      const yi = Math.min(h - 1, Math.max(0, Math.round(y)));
      return (yi * w + xi) * 4;
    };
    for (let t = head.r * 1.4; t < head.r * 5.5; t += step) {
      const x = head.x + dx * t, y = head.y + dy * t;
      const c = at(x, y), a = at(x - nx * off, y - ny * off), b = at(x + nx * off, y + ny * off);
      let sum = 0;
      for (let k = 0; k < 3; k++) {
        const d = data[c + k] - (data[a + k] + data[b + k]) / 2;
        sum += d * d;
      }
      diffs.push(Math.sqrt(sum));
    }
    diffs.sort((p, q) => p - q);
    return diffs[diffs.length >> 1];
  }

  function searchAngle(img, head, from, to, step) {
    let best = { ang: from, score: -1 };
    const scores = [];
    for (let a = from; a <= to + 1e-9; a += step) {
      const score = lineScore(img, head, a);
      scores.push(score);
      if (score > best.score) best = { ang: a, score };
    }
    scores.sort((p, q) => p - q);
    best.peak = best.score / (scores[scores.length >> 1] + 1e-3);
    return best;
  }

  // 3x3 対称行列の最小固有ベクトル(Jacobi法)
  function smallestEigen(A) {
    const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (let it = 0; it < 30; it++) {
      for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
        if (Math.abs(A[p][q]) < 1e-15) continue;
        const th = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]);
        const c = Math.cos(th), s = Math.sin(th);
        for (const M of [A, V]) for (const row of M) {
          const u = row[p], v = row[q]; row[p] = c * u - s * v; row[q] = s * u + c * v;
        }
        for (let k = 0; k < 3; k++) {
          const u = A[p][k], v = A[q][k]; A[p][k] = c * u - s * v; A[q][k] = s * u + c * v;
        }
      }
    }
    let m = 0;
    for (let i = 1; i < 3; i++) if (A[i][i] < A[m][m]) m = i;
    return [V[0][m], V[1][m], V[2][m]];
  }

  // 釘の軸の延長線が集まる点(消失点)を同次座標で求める。平行な場合も扱える。
  function solveVP(lines) {
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const l of lines) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) A[i][j] += l[i] * l[j];
    return smallestEigen(A);
  }

  // 予測される向きから実際の向きへのずれ(度)
  function residual(p, v) {
    let ux = v[0] - v[2] * p.nx, uy = v[1] - v[2] * p.ny;
    const dx = Math.sin(p.ang), dy = -Math.cos(p.ang);
    if (ux * dx + uy * dy < 0) { ux = -ux; uy = -uy; }
    return Math.atan2(ux * dy - uy * dx, ux * dx + uy * dy) / DEG;
  }

  function fitField(nails, w, h) {
    const scale = Math.max(w, h);
    for (const p of nails) { p.nx = (p.x - w / 2) / scale; p.ny = (p.y - h / 2) / scale; }
    const lineOf = p => {
      const dx = Math.sin(p.ang), dy = -Math.cos(p.ang);
      const l = [-dy, dx, p.nx * dy - p.ny * dx];
      const n = Math.hypot(l[0], l[1], l[2]);
      return l.map(v => v / n);
    };
    const lines = nails.map(lineOf);
    let seed = 1;
    const rand = n => (seed = (seed * 48271) % 2147483647) % n;
    let best = null, bestCount = -1;
    for (let it = 0; it < 600; it++) {
      const i = rand(nails.length), j = rand(nails.length);
      if (i === j) continue;
      const v = solveVP([lines[i], lines[j]]);
      let count = 0;
      for (const p of nails) if (Math.abs(residual(p, v)) < 3) count++;
      if (count > bestCount) { bestCount = count; best = v; }
    }
    for (let k = 0; k < 5; k++) {
      const inliers = lines.filter((_, i) => Math.abs(residual(nails[i], best)) < 4);
      if (inliers.length < 3) break;
      best = solveVP(inliers);
    }
    return best;
  }

  // img全体を解析する。unit は「台の下側全体が写る幅」の画素数(頭の大きさの基準)。
  function detect(img, unit) {
    const { width: w, height: h } = img;
    const heads = findHeads(goldMask(img.data, w, h), w, h, unit || w);
    const nails = [];
    for (const head of heads) {
      const s = searchAngle(img, head, -65 * DEG, 65 * DEG, 1 * DEG);
      if (s.peak > 1.6 && s.score > 20) nails.push({ ...head, ang: s.ang, dev: null });
    }
    if (nails.length < 8) return nails;
    let v = fitField(nails, w, h);
    // 2回目: 消失点の向きの近くだけを探し直し、隣の頭を軸と取り違えるのを防ぐ
    const scale = Math.max(w, h);
    for (const p of nails) {
      let ux = v[0] - v[2] * p.nx, uy = v[1] - v[2] * p.ny;
      if (uy > 0) { ux = -ux; uy = -uy; }
      const a0 = Math.atan2(ux, -uy);
      p.ang = searchAngle(img, p, a0 - 12 * DEG, a0 + 12 * DEG, 0.5 * DEG).ang;
      p.edge = Math.abs(p.ang - a0) > 11.4 * DEG;   // 探索範囲の端は信用しない
    }
    v = fitField(nails, w, h);
    for (const p of nails) p.dev = p.edge ? null : residual(p, v);
    return nails;
  }

  // ---- タップ指定:色に頼らず、輪郭から頭の位置と軸の向きを読む ----

  // (x,y) の画素の明るさではなく色の差を使うための読み出し。画像の外は端の色。
  function diff(img, x0, y0, x1, y1) {
    const { data, width: w, height: h } = img;
    const a = (Math.min(h - 1, Math.max(0, y0 + 0.5 | 0)) * w + Math.min(w - 1, Math.max(0, x0 + 0.5 | 0))) * 4;
    const b = (Math.min(h - 1, Math.max(0, y1 + 0.5 | 0)) * w + Math.min(w - 1, Math.max(0, x1 + 0.5 | 0))) * 4;
    return Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2]);
  }

  const RING = Array.from({ length: 40 }, (_, i) => [Math.cos(i * 9 * DEG), Math.sin(i * 9 * DEG)]);

  // 円周の輪郭の強さ。一部が欠けても点が下がりすぎないように、弱い方から35%の値を使う。
  function ringScore(img, x, y, r) {
    const d = Math.max(1, r * 0.12);
    const v = RING.map(([c, s]) => diff(img, x + c * (r - d), y + s * (r - d), x + c * (r + d), y + s * (r + d)));
    v.sort((p, q) => p - q);
    return v[14];
  }

  // タップした点の近くで、いちばん頭らしい円を探す
  function findCircle(img, tx, ty, minR, maxR) {
    const reach = maxR * 0.8, coarse = Math.max(1, Math.round(minR / 6));
    let best = { x: tx, y: ty, r: minR, score: -1 };
    const tryAt = (x, y, r) => {
      const far = Math.hypot(x - tx, y - ty) / reach;
      if (far > 1) return;
      const score = ringScore(img, x, y, r) * (1 - 0.5 * far);
      if (score > best.score) best = { x, y, r, score };
    };
    for (let y = ty - reach; y <= ty + reach; y += coarse)
      for (let x = tx - reach; x <= tx + reach; x += coarse)
        for (let r = minR; r <= maxR; r += coarse) tryAt(x, y, r);
    const c = best;
    for (let y = c.y - coarse; y <= c.y + coarse; y++)
      for (let x = c.x - coarse; x <= c.x + coarse; x++)
        for (let r = Math.max(minR, c.r - coarse); r <= Math.min(maxR, c.r + coarse); r++) tryAt(x, y, r);
    return best;
  }

  // 軸は両側に輪郭を持つ平行な2本線。向き・太さ・横ずれを変えて、両側がそろって強い線を選ぶ。
  // 線と直角の色の差だけを数え、線に沿った向きの差は引く(隣の頭の丸い縁を拾いにくくする)。
  function shaftScore(img, head, ang, half, shift) {
    const dx = Math.sin(ang), dy = -Math.cos(ang), nx = -dy, ny = dx;
    const d = Math.max(1, head.r * 0.1), v = [];
    for (let t = head.r * SHAFT.from; t < head.r * SHAFT.to; t += head.r / 8) {
      const x = head.x + dx * t + nx * shift, y = head.y + dy * t + ny * shift;
      const edge = o => {
        const px = x + nx * o, py = y + ny * o;
        return diff(img, px - nx * d, py - ny * d, px + nx * d, py + ny * d)
          - SHAFT.along * diff(img, px - dx * d, py - dy * d, px + dx * d, py + dy * d);
      };
      v.push(Math.min(edge(half), edge(-half)));
    }
    v.sort((p, q) => p - q);
    return v[v.length * SHAFT.rank | 0];
  }
  const SHAFT = { from: 1.2, to: 3.6, rank: 0.4, along: 1.3 };

  // 向きごとの最高点を調べ、山になっている向きを強い順に候補として返す
  function findShafts(img, head) {
    const r = head.r, list = [];
    for (let deg = -110; deg <= 110; deg += 2) {
      const best = { deg, half: 0, shift: 0, score: -1e9 };
      for (let half = 0.24; half <= 0.49; half += 0.06)
        for (let shift = -0.2; shift <= 0.21; shift += 0.1) {
          const score = shaftScore(img, head, deg * DEG, half * r, shift * r);
          if (score > best.score) Object.assign(best, { half: half * r, shift: shift * r, score });
        }
      list.push(best);
    }
    const peaks = list.filter((p, i) => p.score > 0 &&
      list.slice(Math.max(0, i - 4), i + 5).every(q => q.score <= p.score))
      .sort((p, q) => q.score - p.score).slice(0, 5);
    if (!peaks.length) peaks.push(list.reduce((m, p) => p.score > m.score ? p : m));
    // 山の頂点のまわりを細かく調べ直す
    return peaks.map(c => {
      const best = { ang: c.deg * DEG, score: -1e9 };
      for (let a = -2; a <= 2; a += 0.25)
        for (let half = -0.03; half <= 0.031; half += 0.015)
          for (let shift = -0.05; shift <= 0.051; shift += 0.025) {
            const ang = (c.deg + a) * DEG;
            const score = shaftScore(img, head, ang, c.half + half * r, c.shift + shift * r);
            if (score > best.score) Object.assign(best, { ang, score });
          }
      return best;
    }).sort((p, q) => q.score - p.score);
  }

  // タップ位置から1本分を読む。unit は写真の短い辺の画素数。
  function measure(img, tx, ty, unit) {
    const head = findCircle(img, tx, ty, unit * 0.008, unit * 0.028);
    const cands = findShafts(img, head);
    return { x: head.x, y: head.y, r: head.r, ang: cands[0].ang, cands, dev: null };
  }

  // 指定した釘どうしを比べて、ずれを dev に入れる。本数が足りないと null のまま。
  // 軸の候補が複数あるときは、周りの釘がそろう向き(消失点)に近いものを選び直す。
  const MIN_NAILS = 6, WINDOW = 12;
  function judge(nails, w, h) {
    for (const p of nails) { p.dev = null; p.ang = p.cands[0].ang; }
    if (nails.length < MIN_NAILS) return;
    const scale = Math.max(w, h);
    for (const p of nails) { p.nx = (p.x - w / 2) / scale; p.ny = (p.y - h / 2) / scale; }
    // 消失点の向きからのずれが小さく、点の高い候補
    const pick = (p, v) => {
      let best = null, bestScore = 0;
      for (const c of p.cands) {
        const off = Math.abs(residual({ nx: p.nx, ny: p.ny, ang: c.ang }, v));
        if (off >= WINDOW) continue;
        const score = c.score / p.cands[0].score * (1 - (off / WINDOW) ** 2);
        if (score > bestScore) { bestScore = score; best = c; }
      }
      return { best, bestScore };
    };
    const lineOf = (p, ang) => {
      const dx = Math.sin(ang), dy = -Math.cos(ang);
      const l = [-dy, dx, p.nx * dy - p.ny * dx];
      const n = Math.hypot(l[0], l[1], l[2]);
      return l.map(v => v / n);
    };
    let seed = 1;
    const rand = n => (seed = (seed * 48271) % 2147483647) % n;
    let vp = null, top = -1;
    for (let it = 0; it < 1500; it++) {
      const i = rand(nails.length), j = rand(nails.length);
      if (i === j) continue;
      const v = solveVP([nails[i], nails[j]].map(p => lineOf(p, p.cands[rand(p.cands.length)].ang)));
      let total = 0;
      for (const p of nails) total += pick(p, v).bestScore;
      if (total > top) { top = total; vp = v; }
    }
    for (let k = 0; k < 3; k++) {
      const lines = [];
      for (const p of nails) {
        const c = pick(p, vp).best;
        if (c && Math.abs(residual({ nx: p.nx, ny: p.ny, ang: c.ang }, vp)) < 4) lines.push(lineOf(p, c.ang));
      }
      if (lines.length < 3) break;
      vp = solveVP(lines);
    }
    for (const p of nails) {
      const c = pick(p, vp).best;
      if (!c) continue;   // 周りと合う軸が見つからない:判定不可
      p.ang = c.ang;
      p.dev = residual(p, vp);
    }
  }

  const api = { detect, measure, judge, MIN_NAILS };
  if (typeof module !== 'undefined') module.exports = api;
  else root.NailDetect = api;
})(this);
