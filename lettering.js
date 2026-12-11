/* Lettering — words as places for a flock that has no canvas (braille.js, in a terminal, under Node or in a worker).
 * A font parsed by opentype.js (or anything with its charToGlyph, getKerningValue and unitsPerEm) lays the word out
 * glyph by glyph; it is filled on a dot grid, then sampled as shapes.js samples a shape: the outline tight, for
 * legibility, and the inside sparse, for the matter, with no more places than there are birds.
 *   const lettering = createLettering(opentype.parse(buffer));
 *   const word = lettering.mask('bonjour', 160, 40);    // { width, height, data }, as large as fits in 160 × 40 dots
 *   const places = placesOf(word, 300);                 // [[x, y], …] in dots
 * edgesOf and fill also fill any outline made of M, L, Q, C and Z commands on the grid. Pure JavaScript, no dependency. */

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

/** Words in `font`, an opentype.js font: mask(text, width, height) fills `text` on the dot grid, as large as fits. */
export function createLettering(font) {
  const unit = 1 / font.unitsPerEm;
  // the outline of `text` at `size` dots to the em, glyph by glyph with the font's kerning (opentype.js's shaping stops
  // on some fonts' ccmp table), and its bounds
  const outline = (text, size) => {
    const edges = [];
    let x = 0, previous = null;
    for (const char of text) {
      const glyph = font.charToGlyph(char);
      if (previous) x += font.getKerningValue(previous, glyph) * unit * size;
      edges.push(...edgesOf(glyph.getPath(x, 0, size).commands));
      x += (glyph.advanceWidth ?? 0) * unit * size;
      previous = glyph;
    }
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (let i = 0; i < edges.length; i += 2) {
      left = Math.min(left, edges[i]); right = Math.max(right, edges[i]);
      top = Math.min(top, edges[i + 1]); bottom = Math.max(bottom, edges[i + 1]);
    }
    return { edges, left, top, width: right - left, height: bottom - top };
  };
  const mask = (text, width, height) => {
    const probe = outline(text, 100), size = 100 * Math.min(width / probe.width, height / probe.height);
    const o = outline(text, size);
    return fill(o.edges, o.left, o.top, Math.ceil(o.width) + 1, Math.ceil(o.height) + 1);
  };
  return { mask };
}

/** Places on a mask, in dots, about `count` of them: the outline tight (no two closer than a spacing), then the inside on
 * a triangular grid twice as loose. The spacing is searched so that there are no more places than birds. */
export function placesOf({ width, height, data }, count) {
  const inside = (x, y) => x >= 0 && y >= 0 && x < width && y < height && data[y * width + x] === 1;
  const sample = (spacing) => {
    const points = [], cells = new Map();
    const near = (x, y, r) => {
      const cx = Math.floor(x / spacing), cy = Math.floor(y / spacing), n = Math.ceil(r / spacing);
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const [qx, qy] of cells.get((cx + i) * 4099 + cy + j) ?? []) if ((qx - x) ** 2 + (qy - y) ** 2 < r * r) return true;
      return false;
    };
    const add = (x, y) => {
      const k = Math.floor(x / spacing) * 4099 + Math.floor(y / spacing), l = cells.get(k);
      if (l) l.push([x, y]); else cells.set(k, [[x, y]]);
      points.push([x, y]);
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!inside(x, y) || (inside(x + 1, y) && inside(x - 1, y) && inside(x, y + 1) && inside(x, y - 1))) continue;
      if (!near(x, y, spacing)) add(x, y);
    }
    const loose = spacing * 2.1, dy = loose * 0.866;
    for (let y = loose / 2, r = 0; y < height; y += dy, r++) for (let x = (r % 2 ? loose / 2 : 0) + loose / 4; x < width; x += loose) {
      const ix = Math.round(x), iy = Math.round(y);
      if (inside(ix, iy) && !near(ix, iy, spacing * 1.1)) add(ix, iy);
    }
    return points;
  };
  // a spacing under a dot gives no more places: each dot is one
  let low = 1, high = 32, best = sample(high);
  const all = sample(low);
  if (all.length <= count) return all;
  for (let i = 0; i < 10; i++) {
    const spacing = (low + high) / 2, points = sample(spacing);
    if (points.length > count) low = spacing; else { high = spacing; best = points; }
  }
  return best;
}
