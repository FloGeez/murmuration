# murmuration

A flock of birds that draws shapes. The birds land on a list of points, settle tight on a shape's outline and sparse inside it, circle a zone above it, shy away from the pointer, and follow the page section by section. One canvas, plain ES modules, no build, no dependency.

It is the engine behind the starlings of [florian-etourneau.dev](https://florian-etourneau.dev). Birds are only the default: give it a fish, a leaf or a dot and it becomes a school, a gust or a swarm of fireflies. **[Try the demo](https://flogeez.github.io/murmuration/demo/)**: type a word, draw a line, change the glyph, tune the flock and copy the code.

```sh
npm i @flogeez/murmuration
```

## A flock in a canvas

```js
import { createMurmuration, sampleShape, fitShape, solid, hollow } from '@flogeez/murmuration';

const ring = (g) => { solid(g); g.beginPath(); g.arc(360, 320, 260, 0, 6.2832); g.fill(); hollow(g); g.beginPath(); g.arc(360, 320, 150, 0, 6.2832); g.fill(); solid(g); };

const m = createMurmuration(canvas, { frame: 'canvas', count: 320 });
m.perch(fitShape(sampleShape(ring, 288), { width: canvas.clientWidth, height: canvas.clientHeight }), {
  rest: 'circle', zone: () => ({ x: canvas.clientWidth / 2, y: 40, rx: canvas.clientWidth * 0.3, ry: 20 }),
});
```

`m.fly()` lets the flock fly freely, `m.scatter()` sends it away, `m.setColors(colors)` and `m.setGlyph(glyph)` restyle it, `m.setCount(n)` adds or removes birds (perch again to share the places out), `m.pause()` freezes the flock where it is (nothing is computed any more, the frozen birds stay drawn, for instance under a dialog) and `m.resume()` lets it fly on, `m.destroy()` stops it and removes its listeners.

A glyph is any SVG path facing right. Birds, fish and leaves work, and so does plain geometry: a dot, a square, or a triangle that travels nose first, the classic way of drawing boids.

```js
const TRIANGLE = { path: 'M20 10 L0 2 L4 10 L0 18 Z', anchor: [8, 10], scale: 0.55, flight: 'glyph' };
m.setGlyph(TRIANGLE);
```

## With a framework

The engine owns a canvas and nothing else, so any framework only has to create it after mounting and destroy it on unmount.

```jsx
// React
function Flock({ shape }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current, m = createMurmuration(canvas, { frame: 'canvas' });
    m.perch(fitShape(sampleShape(shape, 240), { width: canvas.clientWidth, height: canvas.clientHeight }));
    return () => m.destroy();
  }, [shape]);
  return <canvas ref={ref} style={{ width: '100%', aspectRatio: '9 / 8' }} />;
}
```

```js
// Vue
onMounted(() => { m = createMurmuration(canvas.value, { frame: 'canvas' }); });
onUnmounted(() => m.destroy());
```

## Options

`createMurmuration(canvas, options)`:

| Option | Default | |
| --- | --- | --- |
| `frame` | `'page'` | `'page'`: a fixed canvas over the whole page, the birds in document coordinates. `'canvas'`: the flock lives inside the canvas, in its own coordinates, with soft walls |
| `count` | `170` | How many birds |
| `colors` | two greys | The birds' colours, in turn |
| `glyph` | `PLAIN_BIRD` | The perched bird: `{ path, anchor, scale, flight }`, an SVG path facing right, the point that sits on its place, its scale, and how it travels: `'wings'` (default, flapping wings) or `'glyph'` (the glyph itself, turned towards its heading) |
| `scale` | the glyph's | Overrides the glyph's scale |
| `debug` | `false` | Shows the places, the swarm's zone and the current scene |

`m.perch(points, options)`:

| Option | |
| --- | --- |
| `rest` | Birds without a place: `'fly'` (default), `'double'` (squeeze next to a perched one), `'circle'` (in `zone`), `'leave'` |
| `zone` | Function returning an ellipse `{ x, y, rx, ry }` or a path `{ path: [[x, y], …] }` where the swarm circles |
| `keep` | With `'circle'`: how many birds circle; the others leave |
| `anchor` | Function returning the origin `[x, y]` of the points: the shape follows a moving element |
| `shy` | Perched birds fly off when the pointer comes close, then land again |
| `instant` | Land at once |
| `centred` | Each bird's middle sits on its point, rather than its feet (the glyph's `anchor`): for a flock that fills a shape drawn underneath, exactly |

`prefers-reduced-motion` is honoured: the birds are placed without moving.

At rest, when every bird is perched or gone off screen, no frame runs at all: the flock wakes on scroll, resize, the pointer near shy birds, or any method call. A shape on an `anchor` that moves on its own is still followed: the anchor is checked a few times a second, and frame by frame while it moves. With `frame: 'canvas'`, nothing runs while the canvas is out of view.

## Shapes

A shape is a function that draws on a 720 × 640 canvas: fill the matter (`solid`), hollow out the holes (`hollow`). `sampleShape(draw, count)` turns it into about `count` landing points, cached per shape; `fitShape(points, { width, height }, { zoom, dx, dy })` centres them in a box. A shape that changes over time gives its cache key, as `draw.key()` or the `{ key }` option.

## Pictures

Any picture can become a shape: give its pixels, as `getImageData` returns them, and the flock lands on its silhouette (a logo, a cut-out) or spreads over its tones, denser where it is dark, like an engraving in dots.

```js
import { sampleImage, pixelsOf, detailOf, shareFor, fitShape } from '@flogeez/murmuration';

const pixels = pixelsOf(image);                          // an <img>, a canvas, a video frame
const count = Math.round(320 * shareFor(detailOf(pixels)));
m.perch(fitShape(sampleImage(pixels, count, { colors: true }), box), { rest: 'circle' });
```

`{ colors: true }` gives each point the picture's colour there, `[x, y, '#rrggbb']`, and the bird that lands on it wears it. `detailOf(pixels)` says how detailed the picture is, from 0 (a disc) to 1 (text, a face), and `shareFor(detail)` the share of the flock it asks for, from half to nearly all: land that many and let the others circle above. By default a picture with transparency is drawn as a silhouette, any other as tones. The engine decodes nothing: under Node, decode with any library and pass `{ width, height, data }`. Options: `mode` ('shape' or 'tones'), `invert`, `threshold`, `contrast`. In a terminal, `flock.picture(pixels, { colors: true })` does the same, landing the share the picture asks for (or `share`), and `@flogeez/murmuration/image` holds the pieces (`toneOf`, `silhouette`, `stipple`).

## In a terminal

`@flogeez/murmuration/braille` is the same flock with no canvas: each bird is a braille dot, two across and four down in each cell, and a cell takes the shade of its most crowded bird. It runs under Node and in a worker, and draws through any terminal library.

```js
import { createBraille } from '@flogeez/murmuration/braille';
import { createLettering } from '@flogeez/murmuration/lettering';
import { parse } from 'opentype.js';

const flock = createBraille({ count: 300, shades: [0x3a3a44, 0x5e5c6b, 0x8a8896, 0xb8b6c2, 0xe6e4ec] });
flock.useLettering(createLettering(parse(fontBuffer)));   // only to write words

// each frame, in a rect of columns × rows cells, the pointer in cells or null
flock.step({ time, delta, columns, rows, pointer: [column, row] });
flock.draw((column, row, char, colour) => { /* put char (a code point) at the cell, in colour (0xrrggbb) */ });
flock.write('hello');
```

`flock.form(shape)` lands on a shape of `sampleShape`, `flock.land(key, places, zone)` perches on places in the flock's pixels (`PX` of them per dot, see `atDot` and `atCell`), `flock.wire()` perches every bird on a wire along the foot of the frame and keeps it there as the frame and the count change (`{ instant: true }` for both: on their places at once), `flock.fly()` lets it fly freely, `flock.lead([x, y])` makes it follow a point and `flock.hunt([x, y])` sends a falcon through it. `@flogeez/murmuration/lettering` lays a word out in any font opentype.js reads.

Where there is no canvas (under Node, or in a worker without `OffscreenCanvas`), `form` draws the shape with `@flogeez/murmuration/pen`: a context that takes a shape's canvas calls and fills the dot grid instead of pixels. Paths, curves, arcs, ellipses, rects and round rects, SVG paths (`new Path2D(d)`), strokes with their width, caps and joins, transforms, the holes (`hollow`), and text in the lettering's font (`flock.useLettering`). Not drawn: images, gradients, clipping, the even-odd rule, SVG arcs.

```js
import { createPen } from '@flogeez/murmuration/pen';

const g = createPen(120, 80, { lettering });   // a 120 × 80 dot grid; lettering only for fillText
g.scale(120 / 720, 120 / 720); ring(g);
const { width, height, data } = g.mask();      // data holds 1 for each dot in
```

At rest, nothing needs to run. `flock.still()` says every bird is perched; then a step only matters when the pointer comes near, as it startles the perched birds, which circle and land again:

```js
// each frame: step only while something moves or the pointer is over the flock, and ask for the next frame then
const moving = !flock.still() || pointer !== null;
if (moving) flock.step({ time, delta, columns, rows, pointer });
flock.draw(put);
```

## A page in scenes

```js
import { createScenes } from '@flogeez/murmuration';

const scenes = createScenes(m, [
  { name: 'hero', active: () => scrollY < 300, pose: ({ first }) => ({ points: wirePoints(), instant: first, rest: 'circle', zone: heroOrbit }) },
  { name: 'story', active: () => inView(story), variant: () => step.dataset.shape, pose: ({ variant }) => ({ points: shapePoints(variant), anchor: origin }) },
]);
addEventListener('scroll', () => requestAnimationFrame(() => scenes.update()), { passive: true });
```

The first active scene wins; no active scene, the flock flies freely. `variant()` re-lands the flock when a scene changes without scrolling; `update(true)` lands it again after a resize.

`animate(update)` is a shared animation loop for anything else that moves: `update(dt)` returns `false` to stop.

## Demo

`npx serve .`, then open `demo/`.

## License

MIT, see [LICENSE](LICENSE).
