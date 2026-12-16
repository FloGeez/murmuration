/* The murmuration in braille — the same flock for a terminal: the same rules, the same constants, in the same pixels.
 * Each bird is a braille dot, two across and four down in each cell; a cell takes the shade of its most crowded bird, so
 * the heart of the flock shines and its edge fades. No canvas, no DOM, no dependency: it runs under Node and in a worker,
 * and draws through any terminal library.
 *   const flock = createBraille({ count: 300, shades: [0x3a3a44, 0x5e5c6b, 0x8a8896, 0xb8b6c2, 0xe6e4ec] });
 *   // each frame, in a rect of columns × rows cells, the pointer in cells or null:
 *   flock.step({ time, delta, columns, rows, pointer: [column, row] });
 *   flock.draw((column, row, char, colour) => setCell(cells, x + column, y + row, char, colourOf(colour)));
 *   flock.write('bonjour')    // lands on a word, given a lettering (lettering.js): useLettering(createLettering(font))
 *   flock.form(draw)          // lands on a shape of shapes.js (a 720 × 640 drawing): on a canvas, or with pen.js
 *   flock.land(key, places, zone)  // perches on places, in the flock's pixels, the spare birds circling the zone
 *   flock.picture(pixels)     // lands on a picture (RGBA pixels): its silhouette, or its tones as an engraving in dots
 *   flock.wire()              // perches on a wire along the foot of the frame, every bird; { instant: true }: at once
 *   flock.still()             // every bird is perched: step() can wait until the pointer comes near
 *   flock.fly()               // flies freely again
 *   flock.lead([x, y])        // follows a point instead of wandering; lead(null) lets it wander
 *   flock.hunt([x, y])        // a falcon there scatters the birds and takes those it touches; returns how many
 * The flock lives in pixels: a dot stands for PX of them (atDot and atCell turn dots and cells into pixels). */

import { placesOf } from './lettering.js';
import { createPen, PenPath } from './pen.js';
import { toneOf, silhouette, stipple, modeOf, colourAt, detailOf, shareFor, FOCUS } from './image.js';

// A dot stands for PX of the flock's pixels (a 9 × 18 px cell has 4.5 px dots).
export const PX = 5;
/** In the flock's pixels, from the corner of the rect it flies in: the middle of a dot, and the corner of a cell. */
export const atDot = (x, y) => [(x + 0.5) * PX, (y + 0.5) * PX];
export const atCell = (column, row) => [column * 2 * PX, row * 4 * PX];
// Flock speeds, 1 being the original setting at 60 frames/s: the free flight (murmuration.js flies at 0.8 so as not to
// draw the eye during a read; in a terminal it is the show), and the birds on their way to a place.
const SPEED_FREE = 1.1, SPEED_PERCH = 2;
// A bird's shade is how crowded its neighbourhood is (birds within 40 px); a bird on its place shines the most.
const CROWDED = 22;
// The share of the birds that writes; the others circle above the word, as the spare birds circle their zone.
const WRITERS = 0.82;
const BRAILLE = 0x2800;
// The dot of each pixel of a braille cell, by row then column.
const DOTS = [0x01, 0x08, 0x02, 0x10, 0x04, 0x20, 0x40, 0x80];
const GREYS = [0x3a3a44, 0x5e5c6b, 0x8a8896, 0xb8b6c2, 0xe6e4ec];

export function createBraille(opts = {}) {
  let shades = opts.shades || GREYS;
  const birds = [], grid = new Map();
  // the world's size in pixels, the cells it is drawn in, and per cell its dots and its most crowded bird
  let vw = 0, vh = 0, columns = 0, rows = 0, dots = new Uint8Array(0), crowd = new Uint8Array(0), tint = new Int32Array(0);
  // the clock of the last step, in ms; the pace (calm() slows it)
  let clock = 0, pace = 1;
  // what the flock holds: a word, a shape, places given by key; the zone the spare birds circle
  let lettering = opts.lettering || null, word = null, figure = null, perch = null, zone = null;
  // on the wire at the foot of the frame: kept there as the frame and the count change; at once on its first frame
  let wired = false, wireAtOnce = false;
  // the picture it holds, and how: laid out again as the frame and the count change
  let image = null;
  // the count asked for: a detailed picture may borrow more birds for a while, given back when the flock leaves it
  let base = 0;
  const muster = (n) => { while (birds.length < n) birds.push(bird()); birds.length = n; };
  const leave = () => { if (image) { image = null; if (birds.length !== base) muster(base); } };
  // the point it follows instead of its wandering one, and the falcon, with the birds it took
  let leader = null, hawk = null, taken = 0;

  const bird = () => ({
    x: vw * (0.2 + Math.random() * 0.6), y: vh * (0.2 + Math.random() * 0.5), vx: Math.random() - 0.5, vy: Math.random() - 0.5,
    // birds within 40 px; which of the two attraction points it leans to (what stretches the flock into a ribbon); its phase
    n: 0, lean: Math.random(), ph: Math.random() * 6.283,
    // its place in pixels or null; perched; until when (ms) it stays on its old place, and that place; startled until when
    t: null, perched: false, wait: 0, ot: null, fright: 0,
    // it has no place and circles above the word
    orb: false,
  });

  // the flock flies in c × r cells; when they change, the birds keep their place in the frame
  const resize = (c, r) => {
    const w = c * 2 * PX, h = Math.max(1, r) * 4 * PX;
    for (const b of birds) {
      // born before the flock had a frame: scattered in the middle of it
      b.x = vw ? (b.x * w) / vw : w * (0.2 + Math.random() * 0.6);
      b.y = vh ? (b.y * h) / vh : h * (0.2 + Math.random() * 0.5);
    }
    vw = w; vh = h; columns = c; rows = r;
    dots = new Uint8Array(c * r); crowd = new Uint8Array(c * r); tint = new Int32Array(c * r);
    reform();
  };

  // what the flock holds, laid out again for a new frame or a new count
  const reform = () => {
    if (word) write(word); else if (figure) form(figure);
    else if (image) picture(image.pixels, image.options);
    else if (wired) { const instant = wireAtOnce; wireAtOnce = false; wire({ instant }); }
  };

  const takeOff = (b) => {
    b.wait = 0; b.orb = false; b.fright = 0;
    if (b.perched) { b.vy -= 2 + Math.random() * 1.5; b.vx += (Math.random() - 0.5) * 2; }
    b.perched = false; b.t = null;
  };

  // the flock re-forms: the birds on a place leave it one after the other, from left to right, within half a second;
  // then each one flies to its new place, or freely, as perch does in murmuration.js. `instant`: each one is on its place
  // at once
  const regroup = (places, instant = false) => {
    const before = birds.map((b) => (b.perched && b.t ? b.t : null));
    birds.forEach(takeOff);
    // more places than birds: keep places spread over the whole shape, not only its left part
    const spread = places.length > birds.length ? Array.from({ length: birds.length }, (_, j) => places[Math.floor((j * places.length) / birds.length)]) : [...places];
    const targets = spread.sort((a, c) => a[0] - c[0]);
    const n = Math.min(targets.length, birds.length);
    const order = birds.map((_, k) => k).sort((a, c) => birds[a].x - birds[c].x);
    const stride = order.length / Math.max(1, n), placed = new Set();
    for (let j = 0; j < n; j++) { const k = order[Math.floor(j * stride)]; birds[k].t = targets[j]; placed.add(k); }
    if (n) birds.forEach((b, k) => (b.orb = !placed.has(k)));
    if (instant) {
      for (const b of birds) if (b.t) { b.x = b.t[0]; b.y = b.t[1]; b.vx = b.vy = 0; b.perched = true; }
      return;
    }
    const waiting = birds.map((_, k) => k).filter((k) => before[k]).sort((a, c) => before[a][0] - before[c][0]);
    waiting.forEach((k, r) => {
      const b = birds[k];
      b.ot = before[k]; b.wait = clock + (r / waiting.length) * 500 + Math.random() * 140; b.perched = true; b.vx = b.vy = 0;
    });
  };

  /** Lands on `text`, as large as fits, a little under the middle; the spare birds circle above it. */
  function write(text) {
    word = text; figure = null; perch = null; wired = false; leave();
    if (!lettering || !vw) return;
    const dw = vw / PX, dh = vh / PX;
    // a word is wide and short: in a wide frame, the height is what limits it, so it may take nearly half of it
    const mask = lettering.mask(text, dw * 0.86, dh * 0.46);
    const places = placesOf(mask, Math.round(birds.length * WRITERS));
    const ox = (dw - mask.width) / 2, oy = dh * 0.6 - mask.height / 2;
    zone = { x: vw / 2, y: (oy - mask.height * 0.55) * PX, rx: mask.width * PX * 0.36, ry: Math.max(24, mask.height * PX * 0.22) };
    regroup(places.map(([x, y]) => atDot(ox + x, oy + y)));
  }

  /** Lands on a shape drawn on a 720 × 640 canvas (shapes.js), as large as fits, a little low; the spare birds circle
   * above it. Without OffscreenCanvas (under Node), pen.js draws it, its text in the lettering's font. */
  function form(draw) {
    word = null; figure = draw; perch = null; wired = false; leave();
    if (!vw) return;
    const dw = Math.floor(vw / PX), dh = Math.floor(vh / PX);
    // a dot is a pixel of the shape's frame, scaled
    const k = Math.min((dw * 0.9) / 720, (dh * 0.84) / 640);
    const width = Math.max(1, Math.round(720 * k)), height = Math.max(1, Math.round(640 * k));
    const data = typeof OffscreenCanvas === 'undefined' ? drawnWithPen(draw, width, height, k) : drawnOnCanvas(draw, width, height, k);
    // a shape that could not be drawn: the flock flies freely
    if (!data) { fly(); return; }
    const places = placesOf({ width, height, data }, Math.round(birds.length * WRITERS));
    const ox = (dw - width) / 2, oy = (dh - height) * 0.75;
    zone = { x: vw / 2, y: Math.max(12, oy * PX * 0.5), rx: width * PX * 0.3, ry: Math.max(12, oy * PX * 0.4) };
    regroup(places.map(([x, y]) => atDot(ox + x, oy + y)));
  }

  // a shape on a canvas, scaled by k: its opaque pixels
  const drawnOnCanvas = (draw, width, height, k) => {
    const g = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.scale(k, k); g.fillStyle = g.strokeStyle = '#000'; draw(g);
    const pixels = g.getImageData(0, 0, width, height).data, data = new Uint8Array(width * height);
    for (let i = 0; i < data.length; i++) data[i] = pixels[i * 4 + 3] > 128 ? 1 : 0;
    return data;
  };
  // the same with pen.js, where there is no canvas; the shape's Path2D is the pen's while it draws. A shape asking for
  // what the pen does not draw leaves the flock flying
  const drawnWithPen = (draw, width, height, k) => {
    const g = createPen(width, height, { lettering }), own = typeof globalThis.Path2D === 'undefined';
    if (own) globalThis.Path2D = PenPath;
    try { g.scale(k, k); draw(g); return g.mask().data; } catch { return null; } finally { if (own) delete globalThis.Path2D; }
  };

  /** Perches on `places`, in pixels; the spare birds circle `spare` ({ x, y, rx, ry }). `key` names the places: landed()
   * gives it back, so that the caller lands again only when it changes. `instant`: the birds are on their places at once. */
  function land(key, places, spare, { instant = false } = {}) { word = null; figure = null; perch = key; zone = spare; wired = false; leave(); regroup(places, instant); }

  /** Lands on a picture, `pixels` as getImageData gives them ({ width, height, data } in RGBA), as large as fits, a
   * little low; the spare birds circle above it. `mode`: 'shape' lands on its silhouette (the opaque pixels of a
   * cut-out, else the dark ones), 'tones' spreads the birds denser where it is dark; by default 'shape' for a picture
   * with transparency, 'tones' for the others. `invert`: the light parts instead; `threshold` (0 to 1) and `contrast`
   * as image.js takes them. `colors: true`: each bird takes the picture's colour where it lands. `share`: the part of
   * the flock that lands, the rest circling above; by default as much as the picture's detail asks for (shareFor),
   * up to one and a half times the flock for a portrait or a text: birds then join it, and leave when it does
   * (`grow: false` keeps the flock as it is). */
  function picture(pixels, options = {}) {
    // its detail, measured once per picture
    const detail = image && image.pixels === pixels ? image.detail : detailOf(pixels);
    word = null; figure = null; perch = null; wired = false; image = { pixels, options, detail };
    // more than the whole flock: birds come to help, a few more to keep circling
    const share = options.share ?? shareFor(detail), count = Math.round(base * share);
    // never more birds than half the dots of the frame: past that, they only pile up
    const room = vw ? Math.floor((Math.floor(vw / PX) * Math.floor(vh / PX)) / 2) : Infinity;
    muster(share > 1 && options.grow !== false ? Math.max(base, Math.min(room, Math.round(count * 1.08))) : base);
    if (!vw) return;
    const dw = Math.floor(vw / PX), dh = Math.floor(vh / PX);
    const width = Math.max(1, Math.round(dw * 0.9)), height = Math.max(1, Math.round(dh * 0.84));
    const tone = toneOf(pixels, width, height);
    const mode = options.mode ?? modeOf(tone);
    // placesOf gives dots, stipple the middles of cells, which are dots here
    const places = mode === 'shape' ? placesOf(silhouette(tone, options), count) : stipple(tone, count, { focus: FOCUS, ...options }).map(([x, y]) => [x - 0.5, y - 0.5]);
    if (!places.length) { fly(); return; }
    const ox = (dw - width) / 2, oy = (dh - height) * 0.75;
    zone = { x: vw / 2, y: Math.max(12, oy * PX * 0.5), rx: width * PX * 0.3, ry: Math.max(12, oy * PX * 0.4) };
    regroup(places.map(([x, y]) => (options.colors ? [...atDot(ox + x, oy + y), colourAt(tone, x, y)] : atDot(ox + x, oy + y))));
  }

  /** Perches every bird on a wire along the foot of the frame, a third of them a dot higher, and keeps it there as the
   * frame and the count change. `instant`: on the wire at once (before its first frame, on that frame). landed() says
   * 'wire'. */
  function wire({ instant = false } = {}) {
    word = null; figure = null; perch = 'wire'; zone = null; wired = true; leave();
    if (!vw) { wireAtOnce = instant; return; }
    const n = birds.length;
    regroup(Array.from({ length: n }, (_, i) => [((i + 0.5) / n) * vw * 0.96 + vw * 0.02, vh - PX * (i % 3 === 0 ? 1.5 : 0.5)]), instant);
  }

  /** The birds leave their places and fly freely. */
  function fly() { word = null; figure = null; perch = null; zone = null; wired = false; leave(); regroup([]); }

  // one step: dt is the elapsed time in frames at 60 Hz, now the time in seconds, mx and my the pointer in pixels
  const advance = (dt, now, mx, my) => {
    const ms = clock;
    // the attraction point wanders around the middle; a second one turns around it, now close, now far, and each bird
    // leans somewhere between the two: the flock gathers into a ball, then pulls out into a ribbon that folds over itself.
    // Led, the flock gathers around its leader, in a ball that barely stretches, and is pulled harder.
    const ax = leader ? leader[0] : vw / 2 + Math.cos(now * 0.33) * vw * 0.18 + Math.cos(now * 0.87) * vw * 0.05;
    const ay = leader ? leader[1] : vh / 2 + Math.sin(now * 0.51) * vh * 0.12 + Math.sin(now * 1.13) * vh * 0.04;
    const pull = leader ? 0.0016 : 0.0006, reach = leader ? 0.12 : 0.5 + 0.5 * Math.sin(now * 0.19);
    const bx = Math.cos(now * 0.41) * vw * 0.34 * reach, by = Math.sin(now * 0.29) * vh * 0.3 * reach;
    // neighbourhood of the free birds: a 40 px grid
    grid.clear();
    for (const o of birds) {
      if (o.perched || o.t) continue;
      const c = Math.floor(o.x / 40) * 100003 + Math.floor(o.y / 40), l = grid.get(c);
      if (l) l.push(o); else grid.set(c, [o]);
    }
    for (const b of birds) {
      if (b.perched) {
        if (b.wait) {
          if (ms < b.wait) { b.x = b.ot[0]; b.y = b.ot[1]; continue; }
          b.wait = 0; b.perched = false; b.vy = -(1.5 + Math.random() * 2); b.vx = (Math.random() - 0.5) * 2;
        } else {
          b.n = CROWDED;
          // shy: a perched bird flies off when the pointer comes close, circles above its place, then lands again
          if (!(b.t && mx != null && my != null && Math.hypot(b.x - mx, b.y - my) < 56)) continue;
          b.perched = false;
          const a = Math.atan2(b.y - my, b.x - mx);
          b.vx = Math.cos(a) * 2.5 + (Math.random() - 0.5); b.vy = -2.5 - Math.random() * 1.5; b.fright = ms + 900 + Math.random() * 500;
        }
      }
      const k = dt * pace * (b.t && !b.fright ? SPEED_PERCH : SPEED_FREE);
      let fx = 0, fy = 0, homing = false;
      const tx = b.t ? b.t[0] : 0, ty = b.t ? b.t[1] : 0;
      if (b.fright && b.t && (ms < b.fright || (mx != null && my != null && Math.hypot(tx - mx, ty - my) < 90))) {
        if (ms >= b.fright) b.fright = ms + 300;
        const px = tx + Math.cos(now * 1.6 + b.ph) * 36, py = ty - 64 + Math.sin(now * 2.1 + b.ph) * 18;
        fx = (px - b.x) * 0.006 - b.vx * 0.04; fy = (py - b.y) * 0.006 - b.vy * 0.04;
        b.n = CROWDED * 0.5;
      } else if (b.t) {
        b.fright = 0; homing = true;
        const dx = tx - b.x, dy = ty - b.y, d = Math.hypot(dx, dy);
        if (d < 1.2) { b.perched = true; b.x = b.t[0]; b.y = b.t[1]; b.vx = b.vy = 0; continue; }
        const sp = Math.min(d > 300 ? 12 : 5.5, d * 0.08);
        // on the way, the flock swirls a little before landing
        const swirl = Math.min(0.75, Math.max(0, (d - 50) / 380)), ca = Math.cos(swirl), sa = Math.sin(swirl), ux = dx / d, uy = dy / d;
        fx = (ux * ca - uy * sa) * sp - b.vx; fy = (ux * sa + uy * ca) * sp - b.vy;
        const lim = d > 300 ? 1.2 : 0.45, f = Math.hypot(fx, fy);
        if (f > lim) { fx = (fx / f) * lim; fy = (fy / f) * lim; }
        b.n = CROWDED * 0.6;
      } else {
        let sx = 0, sy = 0, axx = 0, ayy = 0, cx = 0, cy = 0, n = 0;
        const gx = Math.floor(b.x / 40), gy = Math.floor(b.y / 40);
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
          const l = grid.get((gx + i) * 100003 + gy + j);
          if (!l) continue;
          for (const o of l) {
            if (o === b) continue;
            const dx = o.x - b.x, dy = o.y - b.y, d2 = dx * dx + dy * dy;
            if (d2 < 1600) {
              n++; axx += o.vx; ayy += o.vy; cx += o.x; cy += o.y;
              if (d2 < 420) { const d = Math.sqrt(d2) || 1; sx -= (dx / d) * (1 - d / 20.5); sy -= (dy / d) * (1 - d / 20.5); }
            }
          }
        }
        b.n = n;
        if (n) { fx += (axx / n - b.vx) * 0.05 + (cx / n - b.x) * 0.0007; fy += (ayy / n - b.vy) * 0.05 + (cy / n - b.y) * 0.0007; }
        if (b.orb && zone) {
          // an attraction point wandering in the zone above the word, and the swarm's rules do the rest
          const px = zone.x + Math.cos(now * 0.33) * zone.rx * 0.7 + Math.cos(now * 0.87) * zone.rx * 0.2;
          const py = zone.y + Math.sin(now * 0.51) * zone.ry * 0.7 + Math.sin(now * 1.13) * zone.ry * 0.2;
          const far = Math.hypot((b.x - zone.x) / zone.rx, (b.y - zone.y) / zone.ry) > 1.8, pz = far ? 0.004 : 0.0011;
          fx += sx * 0.35 + (px - b.x) * pz; fy += sy * 0.35 + (py - b.y) * pz;
        } else {
          fx += sx * 0.35 + (ax + bx * (b.lean * 2 - 1) - b.x) * pull; fy += sy * 0.35 + (ay + by * (b.lean * 2 - 1) - b.y) * pull;
        }
        // soft walls: a bird nearing an edge is turned back inside, so the flock is never cut by the frame
        const M = 48;
        if (b.x < M) fx += (M - b.x) * 0.01; else if (b.x > vw - M) fx -= (b.x - vw + M) * 0.01;
        if (b.y < M) fy += (M - b.y) * 0.01; else if (b.y > vh - M) fy -= (b.y - vh + M) * 0.01;
      }
      // the pointer pushes away the birds without a place, and the startled ones
      if (mx != null && my != null && (!b.t || b.fright)) {
        const dx = b.x - mx, dy = b.y - my, d2 = dx * dx + dy * dy;
        if (d2 < 7000) { const d = Math.sqrt(d2) || 1, f = (1 - d / 84) * 1.4; fx += (dx / d) * f; fy += (dy / d) * f; }
      }
      // the falcon: the birds near it burst away, late, as the real ones do; the one it touches is taken
      if (hawk && !b.t) {
        const dx = b.x - hawk[0], dy = b.y - hawk[1], d = Math.hypot(dx, dy) || 1;
        if (d < 12) { b.x = Number.NaN; taken++; continue; }
        if (d < 64) { const f = (1 - d / 64) * 2.4; fx += (dx / d) * f; fy += (dy / d) * f; }
      }
      b.vx += fx * k; b.vy += fy * k;
      const v = Math.hypot(b.vx, b.vy);
      const far = b.orb && zone && Math.hypot((b.x - zone.x) / zone.rx, (b.y - zone.y) / zone.ry) > 1.8;
      const vmax = b.fright ? 3.2 : b.t ? 12 : far ? 9 : 3.2, vmin = b.t && !b.fright ? 0 : 1.3;
      if (v > vmax) { b.vx = (b.vx / v) * vmax; b.vy = (b.vy / v) * vmax; }
      else if (v < vmin && v > 0) { b.vx = (b.vx / v) * vmin; b.vy = (b.vy / v) * vmin; }
      // a bird that would fly past its place in this step lands on it: with long steps (a slow terminal), it would
      // otherwise overshoot it again and again, and circle it
      if (homing && Math.hypot(b.t[0] - b.x, b.t[1] - b.y) <= Math.hypot(b.vx, b.vy) * k) { b.perched = true; b.x = b.t[0]; b.y = b.t[1]; b.vx = b.vy = 0; continue; }
      b.x += b.vx * k; b.y += b.vy * k;
    }
    if (taken) for (let i = birds.length - 1; i >= 0; i--) if (Number.isNaN(birds[i].x)) birds.splice(i, 1);
  };

  /** As many birds as `n`, from 20 to 20,000. */
  function setCount(n) {
    base = Math.max(20, Math.min(20000, Math.round(n)));
    muster(base);
    reform();
  }
  setCount(opts.count ?? 300);

  return {
    setCount, write, form, picture, land, wire, fly,
    /** Words for write(): a lettering of lettering.js. */
    useLettering(l) { lettering = l; if (word) write(word); },
    setShades(s) { shades = s; },
    /** One step in `columns` × `rows` cells, at `time` ms (`delta` since the last one); `pointer`, in cells, pushes the
     * free birds away and startles the perched ones. */
    step({ time, delta = 1000 / 60, columns: c, rows: r, pointer = null }) {
      clock = time;
      if (c !== columns || r !== rows) resize(c, r);
      const mx = pointer ? (pointer[0] * 2 + 1) * PX : null, my = pointer ? (pointer[1] * 4 + 2) * PX : null;
      advance(delta ? Math.min(3, delta / (1000 / 60)) : 1, time / 1000, mx, my);
    },
    /** Draws the flock: `put(column, row, char, colour)` for each cell that holds birds, colour as 0xrrggbb. */
    draw(put) {
      dots.fill(0); crowd.fill(0); tint.fill(-1);
      const dw = columns * 2, dh = rows * 4;
      for (const b of birds) {
        const x = Math.floor(b.x / PX), y = Math.floor(b.y / PX);
        if (x < 0 || y < 0 || x >= dw || y >= dh) continue;
        const at = (y >> 2) * columns + (x >> 1);
        dots[at] |= DOTS[((y & 3) << 1) | (x & 1)];
        if (b.n > crowd[at]) crowd[at] = Math.min(255, b.n);
        // a bird bound for a coloured place wears its colour
        if (b.t && b.t[2] != null) tint[at] = b.t[2];
      }
      for (let at = 0; at < dots.length; at++) {
        if (!dots[at]) continue;
        const shade = Math.min(shades.length - 1, Math.floor((crowd[at] / CROWDED) * shades.length));
        put(at % columns, Math.floor(at / columns), BRAILLE + dots[at], tint[at] >= 0 ? tint[at] : shades[shade]);
      }
    },
    /** For those who asked for less motion: the flock at a bit more than a third of its speed. */
    calm() { pace = 0.4; },
    lead(point) { leader = point; },
    hunt(at) { hawk = at; const n = taken; taken = 0; return n; },
    size: () => birds.length,
    /** Every bird is perched, none about to leave: nothing moves until the pointer comes near or the flock is told
     * something, so a step can wait. Spare birds circling a zone are never still. */
    still: () => birds.every((b) => b.perched && !b.wait),
    writing: () => word !== null,
    landed: () => perch,
    shape: () => figure,
    /** The picture it holds, if it holds one: { pixels, options }. */
    pictured: () => image,
    /** The world in pixels, and the middle of the flock. */
    world: () => [vw, vh],
    centre() {
      let x = 0, y = 0;
      for (const b of birds) { x += b.x; y += b.y; }
      return birds.length ? [x / birds.length, y / birds.length] : [vw / 2, vh / 2];
    },
  };
}
