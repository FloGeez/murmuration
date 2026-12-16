/* Pen — a canvas for a flock that has none (braille.js, in a terminal, under Node or in a worker without OffscreenCanvas).
 * It takes the calls a shape of shapes.js makes on a 2D context, and fills a dot grid instead of pixels: paths, lines and
 * curves, arcs, ellipses, rects and round rects, SVG paths (Path2D), strokes with their width, caps and joins, translate,
 * scale and rotate, save and restore, the holes (globalCompositeOperation 'destination-out'), and text, given a lettering.
 *   const g = createPen(120, 80, { lettering });   // a 120 × 80 dot grid; lettering (lettering.js) only for fillText
 *   g.scale(k, k); draw(g);                        // a shape draws on it as on a canvas
 *   const mask = g.mask();                         // { width, height, data }, data holding 1 for each dot in
 * Shapes build paths with `new Path2D(d)`: where there is none (under Node), PenPath stands in for it.
 * A dot is in when its middle is inside, as a pixel is opaque when the shape covers most of it. Fills follow the non-zero
 * rule, as a canvas does by default. Not drawn: images, gradients, shadows, clipping, the even-odd rule, SVG arcs (A).
 * edgesOf and fill are its core, and fill any outline made of M, L, Q, C and Z commands. Pure JavaScript, no dependency. */

/** Lines of an outline, flattened: x0, y0, x1, y1, one after the other. */
export function edgesOf(commands) {
  const edges = [];
  let sx = 0, sy = 0, px = 0, py = 0;
  const to = (x, y) => { edges.push(px, py, x, y); px = x; py = y; };
  for (const c of commands) {
    if (c.type === 'M') { sx = px = c.x; sy = py = c.y; }
    else if (c.type === 'L') to(c.x, c.y);
    else if (c.type === 'Q') {
      const x0 = px, y0 = py;
      for (let i = 1; i <= 8; i++) { const t = i / 8, u = 1 - t; to(u * u * x0 + 2 * u * t * c.x1 + t * t * c.x, u * u * y0 + 2 * u * t * c.y1 + t * t * c.y); }
    } else if (c.type === 'C') {
      const x0 = px, y0 = py;
      for (let i = 1; i <= 10; i++) {
        const t = i / 10, u = 1 - t, a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
        to(a * x0 + b * c.x1 + d * c.x2 + e * c.x, a * y0 + b * c.y1 + d * c.y2 + e * c.y);
      }
    } else if (c.type === 'Z') to(sx, sy);
  }
  return edges;
}

/** An outline filled on a `width` × `height` dot grid whose corner is at (`left`, `top`): a dot is in when its middle is
 * inside the outline (non-zero winding). Returns { width, height, data }, data holding 1 for each dot in. */
export function fill(edges, left, top, width, height) {
  const data = new Uint8Array(width * height), crossings = [];
  for (let row = 0; row < height; row++) {
    const y = top + row + 0.5;
    crossings.length = 0;
    for (let i = 0; i < edges.length; i += 4) {
      const x0 = edges[i], y0 = edges[i + 1], x1 = edges[i + 2], y1 = edges[i + 3];
      if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) crossings.push([x0 + ((y - y0) / (y1 - y0)) * (x1 - x0), y1 > y0 ? 1 : -1]);
    }
    crossings.sort((a, b) => a[0] - b[0]);
    let winding = 0;
    for (let i = 0; i < crossings.length - 1; i++) {
      winding += crossings[i][1];
      if (!winding) continue;
      const from = Math.max(0, Math.ceil(crossings[i][0] - left - 0.5)), to = Math.min(width - 1, Math.floor(crossings[i + 1][0] - left - 0.5));
      for (let col = from; col <= to; col++) data[row * width + col] = 1;
    }
  }
  return { width, height, data };
}

const TAU = Math.PI * 2;
// a point through a transform [a, b, c, d, e, f], as a canvas applies it
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
// how much a transform stretches lengths, for stroke widths and the number of segments of a curve
const stretch = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;

// A path being built, its points already through the transform `m()` gives when each call is made (as on a canvas):
// a list of subpaths, each a list of points and whether it was closed.
function createBuilder(m) {
  const subpaths = [];
  let current = null, start = null;
  const last = () => current && current.points[current.points.length - 1];
  const begin = (x, y) => { current = { points: [[x, y]], closed: false }; subpaths.push(current); start = [x, y]; };
  const add = (x, y) => { if (!current) begin(x, y); else current.points.push([x, y]); };
  // a point given in user space, through the transform
  const at = (x, y) => apply(m(), x, y);
  // a curve in user space, flattened into enough segments for its size once transformed
  const steps = (length) => Math.max(4, Math.min(256, Math.ceil((length * stretch(m())) / 3)));
  // the current point, back in user space, for curves that start from it
  let user = [0, 0];
  const b = {
    subpaths,
    beginPath() { subpaths.length = 0; current = null; },
    moveTo(x, y) { begin(...at(x, y)); user = [x, y]; },
    lineTo(x, y) { add(...at(x, y)); user = [x, y]; },
    closePath() {
      if (!current) return;
      current.closed = true;
      // the next call starts a new subpath where this one started
      const [x, y] = current.points[0];
      current = { points: [[x, y]], closed: false }; subpaths.push(current);
    },
    quadraticCurveTo(cx, cy, x, y) {
      if (!current) b.moveTo(cx, cy);
      const [x0, y0] = user, n = steps(Math.hypot(cx - x0, cy - y0) + Math.hypot(x - cx, y - cy));
      for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; add(...at(u * u * x0 + 2 * u * t * cx + t * t * x, u * u * y0 + 2 * u * t * cy + t * t * y)); }
      user = [x, y];
    },
    bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
      if (!current) b.moveTo(c1x, c1y);
      const [x0, y0] = user, n = steps(Math.hypot(c1x - x0, c1y - y0) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(x - c2x, y - c2y));
      for (let i = 1; i <= n; i++) {
        const t = i / n, u = 1 - t, a = u * u * u, p = 3 * u * u * t, q = 3 * u * t * t, e = t * t * t;
        add(...at(a * x0 + p * c1x + q * c2x + e * x, a * y0 + p * c1y + q * c2y + e * y));
      }
      user = [x, y];
    },
    ellipse(x, y, rx, ry, rotation, a0, a1, anticlockwise = false) {
      // the sweep, as a canvas reads it: a full turn or more draws the whole ellipse
      let sweep = a1 - a0;
      if (!anticlockwise) sweep = sweep >= TAU ? TAU : ((sweep % TAU) + TAU) % TAU;
      else sweep = -sweep >= TAU ? -TAU : -((((a0 - a1) % TAU) + TAU) % TAU);
      const n = steps(Math.abs(sweep) * Math.max(rx, ry)), cr = Math.cos(rotation), sr = Math.sin(rotation);
      for (let i = 0; i <= n; i++) {
        const t = a0 + (sweep * i) / n, ex = Math.cos(t) * rx, ey = Math.sin(t) * ry;
        const px = x + ex * cr - ey * sr, py = y + ex * sr + ey * cr;
        // an arc joins the current point with a line, as on a canvas
        add(...at(px, py));
        if (i === n) user = [px, py];
      }
    },
    arc(x, y, r, a0, a1, anticlockwise = false) { b.ellipse(x, y, r, r, 0, a0, a1, anticlockwise); },
    rect(x, y, w, h) { b.moveTo(x, y); b.lineTo(x + w, y); b.lineTo(x + w, y + h); b.lineTo(x, y + h); b.closePath(); },
    roundRect(x, y, w, h, radii = 0) {
      // one radius for all corners, or per corner as a canvas takes them (top-left, top-right, bottom-right, bottom-left)
      const list = [].concat(radii).map((r) => (typeof r === 'number' ? r : r.x ?? 0));
      const [tl, tr, br, bl] = list.length >= 4 ? list : list.length === 3 ? [list[0], list[1], list[2], list[1]] : list.length === 2 ? [list[0], list[1], list[0], list[1]] : [list[0] ?? 0, list[0] ?? 0, list[0] ?? 0, list[0] ?? 0];
      const fit = Math.min(1, Math.abs(w) / Math.max(1e-9, tl + tr), Math.abs(w) / Math.max(1e-9, bl + br), Math.abs(h) / Math.max(1e-9, tl + bl), Math.abs(h) / Math.max(1e-9, tr + br));
      const [a, c, d, e] = [tl * fit, tr * fit, br * fit, bl * fit];
      b.moveTo(x + a, y);
      b.lineTo(x + w - c, y); if (c) b.arc(x + w - c, y + c, c, -Math.PI / 2, 0);
      b.lineTo(x + w, y + h - d); if (d) b.arc(x + w - d, y + h - d, d, 0, Math.PI / 2);
      b.lineTo(x + e, y + h); if (e) b.arc(x + e, y + h - e, e, Math.PI / 2, Math.PI);
      b.lineTo(x, y + a); if (a) b.arc(x + a, y + a, a, Math.PI, Math.PI * 1.5);
      b.closePath();
    },
  };
  return b;
}

// the calls a path records, to replay them on a context
const PATH_CALLS = ['moveTo', 'lineTo', 'closePath', 'quadraticCurveTo', 'bezierCurveTo', 'arc', 'ellipse', 'rect', 'roundRect'];

/** A path built apart, as a canvas's Path2D: the same calls, or an SVG path (M, L, H, V, C, S, Q, T and Z, absolute or
 * relative), drawn through the context's transform when it is filled or stroked. */
export class PenPath {
  constructor(d) {
    this.calls = [];
    if (d instanceof PenPath) this.calls = [...d.calls];
    else if (typeof d === 'string') readSvg(d, this);
  }
  addPath(p) { if (p instanceof PenPath) this.calls.push(...p.calls); }
}
for (const name of PATH_CALLS) PenPath.prototype[name] = function (...args) { this.calls.push([name, args]); };

// An SVG path's commands, recorded as calls on `path`
function readSvg(d, path) {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  let i = 0, command = '', x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0, previous = '';
  const number = () => +tokens[i++];
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) command = tokens[i++];
    const rel = command === command.toLowerCase(), C = command.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'Z') { path.closePath(); x = sx; y = sy; previous = C; continue; }
    if (C === 'M') { x = ox + number(); y = oy + number(); sx = x; sy = y; path.moveTo(x, y); command = rel ? 'l' : 'L'; }
    else if (C === 'L') { x = ox + number(); y = oy + number(); path.lineTo(x, y); }
    else if (C === 'H') { x = ox + number(); path.lineTo(x, y); }
    else if (C === 'V') { y = oy + number(); path.lineTo(x, y); }
    else if (C === 'C' || C === 'S') {
      // S mirrors the last control point of a previous C or S
      const [x1, y1] = C === 'C' ? [ox + number(), oy + number()] : previous === 'C' || previous === 'S' ? [2 * x - cx, 2 * y - cy] : [x, y];
      const x2 = ox + number(), y2 = oy + number();
      x = ox + number(); y = oy + number(); cx = x2; cy = y2;
      path.bezierCurveTo(x1, y1, x2, y2, x, y);
    } else if (C === 'Q' || C === 'T') {
      const [x1, y1] = C === 'Q' ? [ox + number(), oy + number()] : previous === 'Q' || previous === 'T' ? [2 * x - cx, 2 * y - cy] : [x, y];
      x = ox + number(); y = oy + number(); cx = x1; cy = y1;
      path.quadraticCurveTo(x1, y1, x, y);
    } else if (C === 'A') {
      // not drawn: an arc's ends are joined by a line
      i += 5; x = ox + number(); y = oy + number(); path.lineTo(x, y);
    } else i++;
    previous = C;
  }
}

// A polygon turned counter-clockwise (in the grid, y down), so that overlapping ones add up instead of cancelling
function counterClockwise(points) {
  let area = 0;
  for (let i = 0; i < points.length; i++) { const [x0, y0] = points[i], [x1, y1] = points[(i + 1) % points.length]; area += x0 * y1 - x1 * y0; }
  return area < 0 ? points.reverse() : points;
}
const disc = (x, y, r) => {
  const n = Math.max(8, Math.min(48, Math.ceil(r * 2)));
  return Array.from({ length: n }, (_, i) => [x + Math.cos((i / n) * TAU) * r, y + Math.sin((i / n) * TAU) * r]);
};
// Edges of closed polygons
const edgesOfPolygons = (polygons) => {
  const edges = [];
  for (const p of polygons) for (let i = 0; i < p.length; i++) { const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length]; edges.push(x0, y0, x1, y1); }
  return edges;
};

/** A canvas-like context over a `width` × `height` dot grid. `lettering` (lettering.js), when given, draws fillText in its
 * font; without one, text is left out. mask() gives the grid. */
export function createPen(width, height, { lettering = null } = {}) {
  const data = new Uint8Array(width * height);
  let m = [1, 0, 0, 1, 0, 0];
  const saved = [];
  let path = createBuilder(() => m);

  // the polygon edges painted in, or rubbed out where the shape hollows
  const paint = (edges) => {
    const shape = fill(edges, 0, 0, width, height).data, out = g.globalCompositeOperation === 'destination-out';
    for (let i = 0; i < data.length; i++) if (shape[i]) data[i] = out ? 0 : 1;
  };
  // a Path2D, replayed through the current transform
  const replay = (p) => { const built = createBuilder(() => m); for (const [name, args] of p.calls) built[name](...args); return built.subpaths; };
  const subpathsOf = (p) => (p instanceof PenPath ? replay(p) : path.subpaths);

  const g = {
    lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', globalCompositeOperation: 'source-over', font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic',
    canvas: { width, height },
    fillStyle: '#000', strokeStyle: '#000', globalAlpha: 1,
    save() { saved.push([[...m], { ...pick(g) }]); },
    restore() { const s = saved.pop(); if (!s) return; m = s[0]; Object.assign(g, s[1]); },
    setTransform(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) { m = typeof a === 'object' ? [a.a, a.b, a.c, a.d, a.e, a.f] : [a, b, c, d, e, f]; },
    resetTransform() { m = [1, 0, 0, 1, 0, 0]; },
    transform(a, b, c, d, e, f) { m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]]; },
    translate(x, y) { g.transform(1, 0, 0, 1, x, y); },
    scale(x, y) { g.transform(x, 0, 0, y, 0, 0); },
    rotate(a) { const c = Math.cos(a), s = Math.sin(a); g.transform(c, s, -s, c, 0, 0); },
    beginPath() { path = createBuilder(() => m); },
    fill(p) {
      // every subpath, closed: a fill closes them
      const edges = [];
      for (const { points } of subpathsOf(p)) for (let i = 0; i < points.length; i++) { const [x0, y0] = points[i], [x1, y1] = points[(i + 1) % points.length]; edges.push(x0, y0, x1, y1); }
      paint(edges);
    },
    stroke(p) {
      // each segment a band of the line's width, each join and round cap a disc, each square cap a longer band
      const half = (g.lineWidth * stretch(m)) / 2, polygons = [];
      for (const { points, closed } of subpathsOf(p)) {
        const line = closed && points.length > 1 ? [...points, points[0]] : points;
        // a lone point (a moveTo, or where a closed subpath ends) draws nothing
        if (line.length === 1) continue;
        for (let i = 0; i < line.length - 1; i++) {
          let [x0, y0] = line[i], [x1, y1] = line[i + 1];
          const d = Math.hypot(x1 - x0, y1 - y0);
          if (!d) continue;
          const ux = (x1 - x0) / d, uy = (y1 - y0) / d, nx = -uy * half, ny = ux * half;
          if (g.lineCap === 'square' && !closed) {
            if (i === 0) { x0 -= ux * half; y0 -= uy * half; }
            if (i === line.length - 2) { x1 += ux * half; y1 += uy * half; }
          }
          polygons.push(counterClockwise([[x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny]]));
        }
        // joins: a disc where two segments meet, which fills a round join and the inside of the others
        for (let i = closed ? 0 : 1; i < line.length - 1; i++) polygons.push(disc(...line[i], half));
        if (!closed && g.lineCap === 'round') polygons.push(disc(...line[0], half), disc(...line[line.length - 1], half));
      }
      paint(edgesOfPolygons(polygons.map(counterClockwise)));
    },
    fillText(text, x, y) {
      if (!lettering?.outline) return;
      const size = +(/(\d+(?:\.\d+)?)px/.exec(g.font)?.[1] ?? 10);
      const o = lettering.outline(String(text), size);
      const dx = g.textAlign === 'center' ? -o.advance / 2 : g.textAlign === 'right' || g.textAlign === 'end' ? -o.advance : 0;
      // the baseline from y: the middle and the top of the em, as a canvas places them
      const ascent = o.ascent, descent = o.descent;
      // (the ascent above the baseline, the descent below it, both as lengths)
      const base = g.textBaseline === 'middle' ? y + (ascent - descent) / 2 : g.textBaseline === 'top' || g.textBaseline === 'hanging' ? y + ascent : g.textBaseline === 'bottom' || g.textBaseline === 'ideographic' ? y - descent : y;
      const edges = [];
      for (let i = 0; i < o.edges.length; i += 4) {
        const [x0, y0] = apply(m, x + dx + o.edges[i], base + o.edges[i + 1]), [x1, y1] = apply(m, x + dx + o.edges[i + 2], base + o.edges[i + 3]);
        edges.push(x0, y0, x1, y1);
      }
      paint(edges);
    },
    measureText(text) {
      const size = +(/(\d+(?:\.\d+)?)px/.exec(g.font)?.[1] ?? 10);
      return { width: lettering?.outline ? lettering.outline(String(text), size).advance : 0 };
    },
    /** The dot grid: { width, height, data }, data holding 1 for each dot in. */
    mask: () => ({ width, height, data }),
  };
  for (const name of PATH_CALLS) g[name] = (...args) => path[name](...args);
  return g;
}

// the drawing state save() keeps
const pick = (g) => ({ lineWidth: g.lineWidth, lineCap: g.lineCap, lineJoin: g.lineJoin, globalCompositeOperation: g.globalCompositeOperation, font: g.font, textAlign: g.textAlign, textBaseline: g.textBaseline, fillStyle: g.fillStyle, strokeStyle: g.strokeStyle, globalAlpha: g.globalAlpha });
