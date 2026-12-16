/* Images — any picture as places for the flock: a silhouette (a logo, a drawing, a cut-out), or tones (a photo), the
 * birds denser where it is dark, as an engraving in dots. Pure JavaScript, no dependency, no decoding: it takes pixels
 * already decoded, { width, height, data } in RGBA as getImageData gives them (pixelsOf does it in a browser; under
 * Node, any decoder will do).
 *   const tone = toneOf(pixels, 120, 80);                 // the picture fitted in 120 × 80 cells: ink and alpha per cell
 *   const mask = silhouette(tone);                        // { width, height, data }: the cells in (see placesOf)
 *   const points = stipple(tone, 300);                    // about 300 places, [[x, y], …] in cells, denser where dark
 *   const mode = modeOf(tone);                            // 'shape' when it has transparency, else 'tones' */

/** The picture `pixels` fitted in a `width` × `height` grid, as large as fits, centred, each cell the average of the
 * pixels it covers: its ink (0 paper, 1 black, nothing where it is transparent), its alpha (0 to 1), and whether the
 * picture covers it at all, and its colour (0xrrggbb, the average of its opaque pixels). Returns
 * { width, height, ink, alpha, inside, colour }. */
export function toneOf(pixels, width, height) {
  const { width: pw, height: ph, data } = pixels;
  const ink = new Float32Array(width * height), alpha = new Float32Array(width * height), inside = new Uint8Array(width * height), colour = new Uint32Array(width * height);
  const s = Math.min(width / pw, height / ph), ox = (width - pw * s) / 2, oy = (height - ph * s) / 2;
  const x0 = Math.max(0, Math.floor(ox)), x1 = Math.min(width, Math.ceil(ox + pw * s)), y0 = Math.max(0, Math.floor(oy)), y1 = Math.min(height, Math.ceil(oy + ph * s));
  for (let cy = y0; cy < y1; cy++) {
    // the source rows this cell covers: at least one
    const sy0 = Math.max(0, Math.floor((cy - oy) / s)), sy1 = Math.min(ph, Math.max(sy0 + 1, Math.floor((cy + 1 - oy) / s)));
    for (let cx = x0; cx < x1; cx++) {
      const sx0 = Math.max(0, Math.floor((cx - ox) / s)), sx1 = Math.min(pw, Math.max(sx0 + 1, Math.floor((cx + 1 - ox) / s)));
      let a = 0, k = 0, n = 0, r = 0, g = 0, bl = 0;
      for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) {
        const i = (y * pw + x) * 4, o = data[i + 3] / 255;
        // perceived lightness (Rec. 709), weighted by opacity: a transparent pixel holds no ink
        a += o; k += o * (1 - (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255); n++;
        r += o * data[i]; g += o * data[i + 1]; bl += o * data[i + 2];
      }
      const at = cy * width + cx;
      inside[at] = 1; alpha[at] = a / n; ink[at] = a ? k / a : 0;
      if (a) colour[at] = (Math.round(r / a) << 16) | (Math.round(g / a) << 8) | Math.round(bl / a);
    }
  }
  return { width, height, ink, alpha, inside, colour };
}

/** The colour of the picture at (x, y), in cells of `tone`, as 0xrrggbb. */
export const colourAt = (tone, x, y) => tone.colour[Math.min(tone.height - 1, Math.max(0, Math.floor(y))) * tone.width + Math.min(tone.width - 1, Math.max(0, Math.floor(x)))];

/** How detailed the picture is, from 0 (a disc, a plain logo) to 1 (text, a face, a busy photo): how long its edges
 * are for the size of its subject, against a disc's, the simplest shape there is. Edges are where the tone or the
 * opacity changes sharply from a cell to the next (a soft gradient barely counts), the subject is its silhouette.
 * A picture drawn in tones (a photo) also asks for birds to render its shades: the more of it is in half-tones, the
 * more; black on white is only its edges.
 * Measured on a small grid, at the cost of one toneOf. The share of the flock a picture asks for follows from it:
 * shareFor. */
export function detailOf(pixels) {
  const N = 96, tone = toneOf(pixels, N, N), { ink, alpha, inside } = tone;
  let edges = 0;
  const pair = (i, j) => {
    if (!inside[i] || !inside[j]) return;
    const a = Math.abs(alpha[i] - alpha[j]), k = Math.abs(ink[i] - ink[j]) * Math.min(alpha[i], alpha[j]), d = Math.max(a, k);
    // sharp changes only: a gradient's small steps count for almost nothing
    if (d > 0.12) edges += Math.min(1, d);
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x;
    if (x + 1 < N) pair(i, i + 1);
    if (y + 1 < N) pair(i, i + N);
  }
  let area = 0;
  for (const v of silhouette(tone).data) area += v;
  if (!area) return 0;
  // a disc of that area has an outline of 2 √(π area), counted 4/π longer along the grid's rows and columns
  const c = edges / ((8 / Math.sqrt(Math.PI)) * Math.sqrt(area));
  const edgy = Math.min(1, Math.max(0, Math.log2(Math.max(1, c)) / 3));
  if (modeOf(tone) === 'shape') return edgy;
  // its half-tones: a photo is drawn by the density of the birds, and a portrait needs many of them to read
  let n = 0, mid = 0;
  for (let i = 0; i < ink.length; i++) if (inside[i] && alpha[i] >= 0.5) { n++; if (ink[i] > 0.12 && ink[i] < 0.88) mid++; }
  const half = n ? mid / n : 0;
  return Math.min(1, Math.max(edgy, half > 0.15 ? 0.4 + 0.8 * half : 0));
}

/** The share of the flock a picture of this detail asks for: half of it for a plain shape, the rest circling above,
 * about the whole flock for a word, up to three times it for a photo or a page of text, birds joining it: a face only
 * reads in dots with a thousand of them or more. */
export const shareFor = (detail) => (detail <= 0.5 ? 0.5 + detail : 1 + (detail - 0.5) * 4);

// a photo is drawn with its middle in focus: its subject is usually there, and its ground fades
export const FOCUS = 0.85;

/** 'shape' when a good part of the picture is transparent (a logo, a cut-out): its silhouette reads best; 'tones'
 * otherwise (a photo). */
export function modeOf(tone) {
  let cells = 0, clear = 0;
  for (let i = 0; i < tone.inside.length; i++) if (tone.inside[i]) { cells++; if (tone.alpha[i] < 0.5) clear++; }
  return cells && clear / cells > 0.03 ? 'shape' : 'tones';
}

// Otsu's threshold over the inks of the opaque cells: the one that best splits them in two groups; and how well it does,
// from 0 (one tone) to 1 (two clear-cut tones)
function otsu(tone) {
  const bins = new Float64Array(64);
  let total = 0;
  for (let i = 0; i < tone.ink.length; i++) if (tone.inside[i] && tone.alpha[i] >= 0.5) { bins[Math.min(63, Math.floor(tone.ink[i] * 64))]++; total++; }
  if (!total) return { threshold: 0.5, split: 0 };
  let sum = 0, sq = 0;
  for (let b = 0; b < 64; b++) { sum += b * bins[b]; sq += b * b * bins[b]; }
  let best = 0.5, between = -1, wb = 0, sb = 0;
  for (let b = 0; b < 63; b++) {
    wb += bins[b]; if (!wb) continue;
    const wf = total - wb; if (!wf) break;
    sb += b * bins[b];
    const mb = sb / wb, mf = (sum - sb) / wf, v = wb * wf * (mb - mf) ** 2;
    if (v > between) { between = v; best = (b + 1) / 64; }
  }
  // the share of the inks' variance the split explains, weighted by how far apart the tones are
  const variance = sq / total - (sum / total) ** 2;
  return { threshold: best, split: variance > 4 ? between / total / total / variance : 0 };
}

/** The cells in: the subject of the picture. Where its opaque part is of one tone (a cut-out, a logo in one colour),
 * all of it; where it splits in two tones, the side darker than `threshold` (0 to 1, found by Otsu's method unless
 * given), or the lighter one when the dark side covers more than half of it: the subject is the smaller part, the
 * ground the larger. `invert`: true for the light side, false for the dark one, whatever their size. Returns
 * { width, height, data }, data holding 1 for each cell in, as placesOf takes it. */
export function silhouette(tone, { threshold, invert } = {}) {
  const data = new Uint8Array(tone.width * tone.height), { threshold: found, split } = otsu(tone);
  // one tone: nothing to split, the whole opaque part is the subject (a picture without transparency is then all ground)
  const whole = threshold == null && split < 0.6 && modeOf(tone) === 'shape';
  const t = threshold ?? found;
  let opaque = 0, dark = 0;
  for (let i = 0; i < data.length; i++) if (tone.inside[i] && tone.alpha[i] >= 0.5) { opaque++; if (tone.ink[i] > t) dark++; }
  const light = invert ?? dark > opaque / 2;
  for (let i = 0; i < data.length; i++) {
    if (!tone.inside[i] || tone.alpha[i] < 0.5) continue;
    data[i] = whole || (tone.ink[i] > t) !== light ? 1 : 0;
  }
  return { width: tone.width, height: tone.height, data };
}

// the tones lighter than this hold no bird: the paper of a scan, the light ground of a photo
const PAPER = 0.08;

// the value below which a share `q` of the values lies
const quantile = (values, q) => { const s = Float32Array.from(values).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };

/** About `count` places, denser where the ink is (lighter where `invert`) and along the picture's edges, by error
 * diffusion (Floyd–Steinberg, in alternate directions): the places spread evenly at each density, and the picture reads
 * as an engraving in dots. Its tones are first stretched over the whole range, so that a dull photo reads too.
 * `edges` (0 to 1, 0.5 by default): the share of the birds that goes to the edges, where the tone changes, the eyes,
 * the mouth, the outline of a face; the rest follows the tones. `contrast` above 1 empties the light tones further,
 * below 1 fills them. `focus` (0 to 1, 0 by default): the birds gather towards the middle of the picture, where its
 * subject usually is, and its margins fade: a portrait on a busy ground reads. Returns [[x, y], …], cell middles. A
 * grid too coarse for `count` gives fewer. */
export function stipple(tone, count, { invert = false, contrast = 1.4, edges = 0.5, focus = 0 } = {}) {
  const { width, height } = tone, n = width * height, v = new Float32Array(n), t = new Float32Array(n), on = [];
  for (let i = 0; i < n; i++) if (tone.inside[i] && tone.alpha[i] >= 0.5) { t[i] = invert ? 1 - tone.ink[i] : tone.ink[i]; on.push(i); }
  if (!on.length || count < 1) return [];
  // the tones stretched: the lightest twentieth of the picture becomes paper, the darkest twentieth full ink
  const inks = on.map((i) => t[i]), lo = quantile(inks, 0.05), hi = Math.max(lo + 0.05, quantile(inks, 0.95));
  for (const i of on) t[i] = Math.min(1, Math.max(0, (t[i] - lo) / (hi - lo)));
  // the edges: how much the tone changes around each cell, against the sharpest changes of the picture
  const g = new Float32Array(n);
  for (const i of on) {
    const x = i % width, y = (i - x) / width;
    const l = t[x > 0 ? i - 1 : i], r = t[x < width - 1 ? i + 1 : i], u = t[y > 0 ? i - width : i], d = t[y < height - 1 ? i + width : i];
    g[i] = Math.hypot(r - l, d - u);
  }
  const top = quantile(on.map((i) => g[i]), 0.97) || 1;
  let sumT = 0, sumG = 0;
  for (const i of on) {
    // the paper stays empty: the faintest tones hold no bird
    t[i] = Math.pow(Math.max(0, (t[i] - PAPER) / (1 - PAPER)), contrast); sumT += t[i];
    g[i] = Math.min(1, g[i] / top); sumG += g[i];
  }
  // each part gets its share of the birds, whatever how much of it there is
  const kt = sumT ? (count * (1 - edges)) / sumT : 0, kg = sumG ? (count * edges) / sumG : 0;
  for (const i of on) v[i] = Math.min(1, t[i] * kt + g[i] * kg);
  if (focus > 0) {
    // an oval as wide as the picture, slightly high: full inside its middle, fading to 1 - focus at its corners
    let before = 0, after = 0;
    for (const i of on) {
      const x = i % width, y = (i - x) / width, dx = (x + 0.5) / width - 0.5, dy = (y + 0.5) / height - 0.45;
      const r = Math.hypot(dx / 0.5, dy / 0.55), w = 1 - focus * Math.min(1, Math.max(0, (r - 0.35) / 0.65)) ** 1.5;
      before += v[i]; v[i] *= w; after += v[i];
    }
    // as many birds as asked, gathered
    if (after) for (const i of on) v[i] = Math.min(1, (v[i] * before) / after);
  }
  const points = [];
  for (let y = 0; y < height; y++) {
    const ltr = y % 2 === 0;
    for (let m = 0; m < width; m++) {
      const x = ltr ? m : width - 1 - m, i = y * width + x, dot = v[i] >= 0.5 ? 1 : 0, e = v[i] - dot;
      if (dot) points.push([x + 0.5, y + 0.5]);
      const ahead = ltr ? 1 : -1, xa = x + ahead, xb = x - ahead;
      if (xa >= 0 && xa < width) v[i + ahead] += (e * 7) / 16;
      if (y + 1 < height) {
        if (xb >= 0 && xb < width) v[i + width - ahead] += (e * 3) / 16;
        v[i + width] += (e * 5) / 16;
        if (xa >= 0 && xa < width) v[i + width + ahead] += e / 16;
      }
    }
  }
  return points;
}

/** In a browser: the pixels of an image, a video frame, a canvas or an ImageBitmap, scaled down to at most `max`
 * pixels across, for toneOf. */
export function pixelsOf(source, max = 400) {
  const w = source.naturalWidth || source.videoWidth || source.width, h = source.naturalHeight || source.videoHeight || source.height;
  const s = Math.min(1, max / Math.max(w, h)), width = Math.max(1, Math.round(w * s)), height = Math.max(1, Math.round(h * s));
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(source, 0, 0, width, height);
  return g.getImageData(0, 0, width, height);
}
