// "The Dough Escaped" — iteration v2, a changed hinge from v1's proud
// loaf-hoist: the yeast won. A giant risen dough blob has burst out of
// its bowl and taken over the counter, and the tiny robot is surfing on
// top of it, rolling pin raised like a rodeo rider, chef hat flying off.
// Deterministic raster drawing, Node stdlib only: hand-rolled PNG
// encoder + supersampled rasterizer.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const W = 1024, H = 1024, S = 2; // supersample x2, box-downsample
const SW = W * S, SH = H * S;
const buf = new Uint8ClampedArray(SW * SH * 3);

type Col = [number, number, number];
const C = (hex: string): Col => [
  parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
];
const mix = (a: Col, b: Col, t: number): Col => [
  a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t,
];

function blend(x: number, y: number, col: Col, a: number): void {
  if (x < 0 || y < 0 || x >= SW || y >= SH || a <= 0) return;
  const i = (y * SW + x) * 3, ia = 1 - a;
  buf[i] = buf[i] * ia + col[0] * a;
  buf[i + 1] = buf[i + 1] * ia + col[1] * a;
  buf[i + 2] = buf[i + 2] * ia + col[2] * a;
}

function fill(x0: number, y0: number, x1: number, y1: number,
  inside: (x: number, y: number) => boolean, col: Col, a = 1): void {
  const ix0 = Math.max(0, Math.floor(x0 * S)), ix1 = Math.min(SW - 1, Math.ceil(x1 * S));
  const iy0 = Math.max(0, Math.floor(y0 * S)), iy1 = Math.min(SH - 1, Math.ceil(y1 * S));
  for (let y = iy0; y <= iy1; y++) {
    const fy = (y + 0.5) / S;
    for (let x = ix0; x <= ix1; x++) {
      if (inside((x + 0.5) / S, fy)) blend(x, y, col, a);
    }
  }
}

function ellipse(cx: number, cy: number, rx: number, ry: number, col: Col, a = 1, rot = 0): void {
  const cs = Math.cos(rot), sn = Math.sin(rot), R = Math.max(rx, ry) + 2;
  fill(cx - R, cy - R, cx + R, cy + R, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const u = (dx * cs + dy * sn) / rx, v = (-dx * sn + dy * cs) / ry;
    return u * u + v * v <= 1;
  }, col, a);
}
const circle = (cx: number, cy: number, r: number, col: Col, a = 1): void =>
  ellipse(cx, cy, r, r, col, a);

function oEllipse(cx: number, cy: number, rx: number, ry: number, col: Col, ow = 7, rot = 0, a = 1): void {
  ellipse(cx, cy, rx + ow, ry + ow, INK, a, rot);
  ellipse(cx, cy, rx, ry, col, a, rot);
}

function rrect(cx: number, cy: number, w: number, h: number, r: number, col: Col, a = 1, rot = 0): void {
  const cs = Math.cos(rot), sn = Math.sin(rot), R = Math.hypot(w, h) / 2 + 2;
  const hw = w / 2 - r, hh = h / 2 - r;
  fill(cx - R, cy - R, cx + R, cy + R, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const u = Math.abs(dx * cs + dy * sn) - hw, v = Math.abs(-dx * sn + dy * cs) - hh;
    const ox = Math.max(u, 0), oy = Math.max(v, 0);
    return ox * ox + oy * oy <= r * r && u <= r && v <= r;
  }, col, a);
}
function oRrect(cx: number, cy: number, w: number, h: number, r: number, col: Col, ow = 7, rot = 0): void {
  rrect(cx, cy, w + ow * 2, h + ow * 2, r + ow, INK, 1, rot);
  rrect(cx, cy, w, h, r, col, 1, rot);
}

function poly(pts: [number, number][], col: Col, a = 1): void {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  fill(x0, y0, x1, y1, (x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }, col, a);
}

function capsule(x1: number, y1: number, x2: number, y2: number, w: number, col: Col, a = 1): void {
  const r = w / 2, dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy || 1;
  fill(Math.min(x1, x2) - r - 2, Math.min(y1, y2) - r - 2,
    Math.max(x1, x2) + r + 2, Math.max(y1, y2) + r + 2, (x, y) => {
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2));
      const px = x1 + dx * t - x, py = y1 + dy * t - y;
      return px * px + py * py <= r * r;
    }, col, a);
}
function polyline(pts: [number, number][], w: number, col: Col, a = 1): void {
  for (let i = 0; i + 1 < pts.length; i++) capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], w, col, a);
}

function arc(cx: number, cy: number, rx: number, ry: number, w: number,
  a0: number, a1: number, col: Col, alpha = 1): void {
  const R = Math.max(rx, ry) + w;
  fill(cx - R, cy - R, cx + R, cy + R, (x, y) => {
    const dx = x - cx, dy = y - cy;
    let ang = Math.atan2(dy / ry, dx / rx);
    if (ang < a0) ang += Math.PI * 2;
    if (ang > a1) return false;
    const u = dx / rx, v = dy / ry, d = Math.abs(Math.sqrt(u * u + v * v) - 1) * Math.min(rx, ry);
    return d <= w / 2;
  }, col, alpha);
}

function shadow(cx: number, cy: number, rx: number, ry: number, strength = 0.32): void {
  for (let i = 6; i >= 1; i--) ellipse(cx, cy, rx * (0.7 + i * 0.09), ry * (0.7 + i * 0.09), C("#3d2412"), strength / 6);
}

let seed = 987654321;
const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

const INK = C("#4a2a18");
const CREAM = C("#fff6e6");
const FLOUR = C("#ffffff");
const DOUGH = C("#f6dcab");
const DOUGH_HI = C("#ffefc9");
const DOUGH_SH = C("#e3b878");

// ---------- backdrop: teal kitchen wall so the pale dough pops ----------
const top = C("#bfe6da"), mid = C("#7fc4b5"), low = C("#4f9a8e");
for (let y = 0; y < SH; y++) {
  const t = y / SH, col = t < 0.55 ? mix(top, mid, t / 0.55) : mix(mid, low, (t - 0.55) / 0.45);
  for (let x = 0; x < SW; x++) blend(x, y, col, 1);
}
for (let ty = 96; ty < 840; ty += 96) capsule(0, ty, 1024, ty, 3, C("#3f8578"), 0.35);
for (let tx = 64; tx < 1024; tx += 128) capsule(tx, 0, tx, 840, 3, C("#3f8578"), 0.22);
// big round sunny window behind the dough monster
circle(512, 470, 404, C("#2f6f64"), 0.55);
circle(512, 470, 390, C("#ffe9b0"));
circle(512, 470, 390, C("#fff6d8"), 0.55);
arc(512, 470, 390, 390, 10, 0, Math.PI * 2, C("#8a5a33"), 0.85);
capsule(512, 86, 512, 854, 8, C("#d99a58"), 0.4);
capsule(128, 470, 896, 470, 8, C("#d99a58"), 0.4);
for (let i = 8; i >= 1; i--) circle(300, 200, i * 95, C("#fff3cf"), 0.045);
// hanging copper pans at the edges
for (const [px, py, pr] of [[92, 250, 50], [938, 230, 58], [952, 386, 40]] as const) {
  capsule(px, py - pr - 66, px, py - pr + 6, 9, C("#6b4423"));
  oEllipse(px, py, pr, pr, C("#b87347"), 6);
  circle(px, py, pr * 0.68, C("#d99a63"));
  ellipse(px - pr * 0.3, py - pr * 0.35, pr * 0.28, pr * 0.16, C("#ffd9ae"), 0.8, -0.6);
}
// corner shelves with jars
for (const sx of [58, 806]) {
  rrect(sx + 80, 118, 176, 16, 7, C("#7c4a24"));
  for (let j = 0; j < 3; j++) {
    const jx = sx + 34 + j * 52;
    oRrect(jx, 82, 38, 56, 9, [C("#e2725b"), C("#e9c46a"), C("#e2725b")][j], 5);
    rrect(jx, 52, 42, 12, 5, C("#6b4423"));
  }
}

// ---------- counter ----------
poly([[0, 842], [1024, 842], [1024, 896], [0, 896]], C("#c98a52"));
poly([[0, 896], [1024, 896], [1024, 1024], [0, 1024]], C("#9c6236"));
capsule(0, 842, 1024, 842, 7, C("#7c4a24"));
capsule(0, 896, 1024, 896, 5, C("#7c4a24"), 0.8);
for (let i = 0; i < 26; i++) {
  const gy = 856 + rnd() * 150, gx = rnd() * 900, gl = 60 + rnd() * 150;
  capsule(gx, gy, gx + gl, gy + (rnd() - 0.5) * 6, 3, C("#8a5527"), 0.35);
}
for (const dx of [150, 512, 874]) {
  rrect(dx, 962, 280, 96, 12, C("#8a5527"), 0.55);
  rrect(dx, 962, 262, 80, 10, C("#a96c3d"));
  circle(dx, 962, 11, C("#e9c46a"));
}

// flour pools already spilled on the counter
ellipse(150, 852, 130, 18, FLOUR, 0.9);
ellipse(884, 854, 120, 17, FLOUR, 0.9);

// ---------- THE DOUGH: risen out of control, alive, alarmed ----------
// wobble motion arcs either side of the blob
arc(512, 590, 408, 330, 9, Math.PI * 0.72, Math.PI * 1.28, C("#ffffff"), 0.75);
arc(512, 590, 408, 330, 9, Math.PI * -0.28, Math.PI * 0.28, C("#ffffff"), 0.75);
arc(512, 590, 452, 368, 7, Math.PI * 0.82, Math.PI * 1.18, C("#ffffff"), 0.5);
arc(512, 590, 452, 368, 7, Math.PI * -0.18, Math.PI * 0.18, C("#ffffff"), 0.5);

shadow(512, 868, 380, 30, 0.4);
// unioned-ellipse silhouette: vast body, summit lobe, side drips pooling
const doughParts: [number, number, number, number, number][] = [
  [512, 612, 348, 282, 0],        // main body, bottom spills past counter line
  [470, 428, 238, 150, -0.12],    // summit lobe the robot surfs on
  [706, 452, 150, 118, 0.25],     // right shoulder bulge
  [262, 700, 138, 150, 0.15],     // left drip mass
  [772, 706, 132, 146, -0.15],    // right drip mass
  [228, 826, 128, 62, 0],         // pool left
  [800, 828, 124, 60, 0],         // pool right
];
for (const [x, y, rx, ry, r] of doughParts) ellipse(x, y, rx + 10, ry + 10, INK, 1, r);
for (const [x, y, rx, ry, r] of doughParts) ellipse(x, y, rx, ry, DOUGH, 1, r);
// soft shading low, highlights high (kept inside the silhouette)
ellipse(512, 782, 300, 112, DOUGH_SH, 0.65);
ellipse(300, 760, 96, 96, DOUGH_SH, 0.5);
ellipse(742, 764, 92, 92, DOUGH_SH, 0.5);
ellipse(448, 520, 238, 168, DOUGH_HI, 0.9, -0.1);
ellipse(452, 404, 158, 92, DOUGH_HI, 0.95, -0.12);
ellipse(700, 428, 96, 66, DOUGH_HI, 0.8, 0.25);
ellipse(392, 356, 92, 34, FLOUR, 0.75, -0.25);   // sheen on the summit
// dough dripping over the front edge of the counter
for (const [dx, len, w] of [[398, 104, 78], [540, 66, 56], [700, 122, 84]] as const) {
  capsule(dx, 800, dx, 812 + len, w + 16, INK);
  capsule(dx, 800, dx, 812 + len, w, DOUGH);
  ellipse(dx, 818, w * 0.62, 30, DOUGH);                     // erase the seam: drip grows out of the blob
  ellipse(dx, 806, w * 0.5, 22, DOUGH_HI, 0.7);
  capsule(dx - w * 0.22, 836, dx - w * 0.22, 800 + len, w * 0.28, DOUGH_HI, 0.9);
  circle(dx, 812 + len, w * 0.3, DOUGH_HI, 0.5);
}
// rising bubbles pocking the surface
for (const [bx, by, br] of [[330, 560, 26], [676, 588, 32], [596, 700, 22], [386, 716, 18],
  [742, 512, 18], [286, 650, 16], [640, 372, 15], [356, 452, 14]] as const) {
  circle(bx, by, br, DOUGH_SH, 0.55);
  arc(bx, by, br, br * 0.82, 5, Math.PI * 1.05, Math.PI * 1.95, C("#c99a55"), 0.8);
  ellipse(bx - br * 0.35, by - br * 0.4, br * 0.4, br * 0.22, FLOUR, 0.8, -0.5);
}
// a wooden spoon planted in the dough like a flag of surrender
capsule(756, 470, 842, 300, 30, INK);
capsule(756, 470, 842, 300, 20, C("#c98a52"));
oEllipse(858, 272, 34, 52, C("#e0aa6e"), 7, 0.45);
ellipse(848, 254, 16, 26, C("#f2c98d"), 0.9, 0.45);

// dough face: huge eyes rolled UP at the robot riding it, wobbly "o" mouth
for (const side of [-1, 1]) {
  const ex = 512 + side * 104;
  oEllipse(ex, 566, 56, 68, C("#ffffff"), 7);
  ellipse(ex - side * 6, 534, 32, 42, C("#33231a"));      // pupils pushed up/inward
  circle(ex - side * 6 - 12, 516, 12, FLOUR);
  circle(ex - side * 6 + 14, 548, 6, FLOUR, 0.9);
  arc(ex, 474, 52, 34, 12, Math.PI * 1.1, Math.PI * 1.9, INK); // alarmed brows
  ellipse(512 + side * 196, 646, 44, 26, C("#ff9d8a"), 0.8);   // blush
}
oEllipse(512, 676, 34, 44, C("#7a3b26"), 7);               // "o" of alarm
ellipse(512, 694, 20, 18, C("#e2725b"));                   // tongue
// flour dusting across the dough
for (let i = 0; i < 110; i++) {
  const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd());
  circle(512 + Math.cos(a) * 320 * d, 600 + Math.sin(a) * 250 * d, 3 + rnd() * 8, FLOUR, 0.2 + rnd() * 0.4);
}

// ---------- the tiny robot, surfing the summit, rolling pin raised ----------
// legs spread wide for balance, red shoes planted in the dough
capsule(478, 318, 420, 372, 40, INK);
capsule(478, 318, 420, 372, 29, C("#357a74"));
capsule(552, 318, 618, 366, 40, INK);
capsule(552, 318, 618, 366, 29, C("#357a74"));
oEllipse(406, 382, 46, 19, C("#e2725b"), 6, -0.18);
oEllipse(636, 376, 46, 19, C("#e2725b"), 6, 0.15);
ellipse(520, 392, 190, 26, DOUGH_HI, 0.65);                // dough squished underfoot
// left arm windmilling down-back for balance (behind body)
capsule(452, 252, 372, 300, 46, INK);
capsule(452, 252, 372, 300, 34, C("#4fa8a0"));
circle(412, 276, 22, C("#e9c46a"));
arc(412, 276, 22, 22, 5, 0, Math.PI * 2, INK);
oEllipse(356, 310, 34, 29, C("#5fb5ac"), 6);
for (let f = -1; f <= 1; f++) {
  capsule(356 + f * 20, 292, 344 + f * 30, 252, 18, INK);
  capsule(356 + f * 20, 292, 344 + f * 30, 252, 12, C("#6fc2ba"));
}
// body: teal enamel barrel + cream apron
oRrect(512, 272, 168, 152, 56, C("#4fa8a0"), 8);
ellipse(466, 232, 36, 54, C("#8fd0c8"), 0.75, 0.35);
poly([[462, 238], [562, 238], [574, 336], [450, 336]], CREAM);
polyline([[462, 238], [450, 336], [574, 336], [562, 238]], 6, INK);
capsule(462, 238, 562, 238, 8, C("#e2725b"));
circle(512, 272, 20, C("#fff6e6"));
arc(512, 272, 20, 20, 5, 0, Math.PI * 2, INK);
polyline([[512, 272], [526, 260]], 5, C("#e2725b"));       // gauge: FULL PANIC
circle(512, 272, 5, INK);
rrect(512, 314, 62, 38, 10, C("#ffe9c9"));
polyline([[481, 295], [481, 333], [543, 333], [543, 295]], 5, C("#c98a52"));
// right arm thrust skyward gripping the rolling pin
capsule(578, 240, 652, 168, 46, INK);
capsule(578, 240, 652, 168, 34, C("#4fa8a0"));
circle(616, 204, 22, C("#e9c46a"));
arc(616, 204, 22, 22, 5, 0, Math.PI * 2, INK);
// rolling pin held aloft like a lance
capsule(628, 196, 806, 66, 52, INK);
capsule(628, 196, 806, 66, 40, C("#e0aa6e"));
capsule(646, 184, 792, 76, 14, C("#f2c98d"), 0.95);
capsule(600, 214, 632, 194, 24, C("#a96c3d"));
capsule(800, 70, 838, 46, 24, C("#a96c3d"));
ellipse(724, 122, 52, 11, FLOUR, 0.6, -0.62);              // flour smear on pin
oEllipse(652, 168, 34, 30, C("#5fb5ac"), 6);               // gripping mitten
for (let f = -1; f <= 1; f++) {
  capsule(652 + f * 18, 150, 646 + f * 26, 116, 17, INK);
  capsule(652 + f * 18, 150, 646 + f * 26, 116, 11, C("#6fc2ba"));
}
// neck + big round cream head, tilted with effort
rrect(512, 196, 48, 30, 10, C("#357a74"));
for (const ex of [402, 622]) {
  oEllipse(ex, 146, 21, 31, C("#e9c46a"), 6);
  circle(ex, 146, 9, C("#e2725b"));
}
oEllipse(512, 140, 112, 98, C("#fff3dd"), 8);
ellipse(462, 92, 50, 34, C("#ffffff"), 0.85, -0.5);
ellipse(572, 198, 56, 30, C("#f0d3a8"), 0.65, 0.3);
for (let i = 0; i < 7; i++) {
  const a = Math.PI * (0.15 + i * 0.115);
  circle(512 + Math.cos(a) * 98, 140 + Math.sin(a) * 84, 5, C("#d9a05b"));
}
// face: wide determined eyes, gritted grin, sweat flying
for (const side of [-1, 1]) {
  const ex = 512 + side * 44;
  oEllipse(ex, 132, 29, 36, C("#ffffff"), 5);
  ellipse(ex + side * 4, 138, 18, 24, C("#33231a"));
  circle(ex + side * 4 - 7, 126, 7, FLOUR);
  arc(ex, 84, 28, 18, 9, Math.PI * 1.08, Math.PI * 1.92, INK);
  ellipse(512 + side * 78, 172, 21, 13, C("#ff9d8a"), 0.85);
}
ellipse(512, 184, 34, 24, C("#7a3b26"));                    // gritted grin
poly([[484, 172], [540, 172], [534, 192], [490, 192]], FLOUR);
arc(512, 184, 34, 24, 6, 0, Math.PI * 2, INK);
capsule(498, 174, 498, 190, 4, C("#d9c9a8"));
capsule(512, 174, 512, 192, 4, C("#d9c9a8"));
capsule(526, 174, 526, 190, 4, C("#d9c9a8"));
ellipse(512, 160, 7, 5, C("#e8a87c"));
// sweat drops flung off the head
for (const [sx, sy, sr] of [[372, 84, 13], [340, 140, 10], [656, 96, 11]] as const) {
  poly([[sx, sy - sr * 1.7], [sx - sr, sy + sr * 0.6], [sx + sr, sy + sr * 0.6]], C("#7fd4e8"));
  circle(sx, sy + sr * 0.5, sr, C("#7fd4e8"));
  ellipse(sx - sr * 0.35, sy + sr * 0.25, sr * 0.35, sr * 0.2, FLOUR, 0.9, -0.5);
}
// chef hat flying off to the left, motion arcs trailing it
arc(356, 118, 92, 70, 7, Math.PI * 0.15, Math.PI * 0.75, C("#ffffff"), 0.8);
arc(356, 118, 122, 94, 6, Math.PI * 0.2, Math.PI * 0.7, C("#ffffff"), 0.55);
const hatRot = -0.55;
for (const [hx, hy, hr] of [[238, 96, 40], [282, 66, 48], [326, 90, 38], [282, 112, 42]] as const) {
  oEllipse(hx, hy, hr, hr * 0.86, FLOUR, 6, hatRot);
  ellipse(hx + hr * 0.32, hy + hr * 0.38, hr * 0.4, hr * 0.24, C("#e6d7bd"), 0.8, 0.4);
}
oRrect(288, 140, 142, 42, 17, C("#fdf3df"), 7, hatRot);

// flour puffs bursting where the dough is still growing
for (const [px, py] of [[196, 560], [836, 566], [300, 380], [742, 352], [512, 330]] as const) {
  for (let i = 0; i < 4; i++) {
    circle(px + (rnd() - 0.5) * 52, py + (rnd() - 0.5) * 30, 7 + rnd() * 12, FLOUR, 0.45);
  }
}
// drifting flour in the air
for (let i = 0; i < 70; i++) {
  circle(140 + rnd() * 744, 90 + rnd() * 700, 2 + rnd() * 4, FLOUR, 0.2 + rnd() * 0.35);
}
// pride sparkles — it is, technically, still baking
function sparkle(cx: number, cy: number, r: number): void {
  poly([[cx, cy - r], [cx + r * 0.26, cy - r * 0.26], [cx + r, cy], [cx + r * 0.26, cy + r * 0.26],
    [cx, cy + r], [cx - r * 0.26, cy + r * 0.26], [cx - r, cy], [cx - r * 0.26, cy - r * 0.26]], C("#ffb703"), 0.95);
}
sparkle(150, 470, 26); sparkle(884, 470, 28); sparkle(128, 660, 20); sparkle(902, 660, 20);

// ---------- supporting gag: a mini loaf fleeing the scene (right) ----------
for (const [mx, my] of [[796, 742], [788, 782], [800, 820]] as const) {
  capsule(mx, my, mx + 44, my, 8, C("#ffffff"), 0.8);       // speed lines
}
capsule(884, 818, 862, 856, 22, INK);                        // scampering legs
capsule(884, 818, 862, 856, 15, C("#8a5a33"));
capsule(930, 818, 952, 852, 22, INK);
capsule(930, 818, 952, 852, 15, C("#8a5a33"));
oEllipse(856, 862, 24, 10, C("#e2725b"), 5, -0.2);          // tiny shoes
oEllipse(958, 858, 24, 10, C("#e2725b"), 5, 0.2);
ellipse(908, 786, 74, 58, INK, 1, 0.12);                     // golden loaf body
ellipse(908, 786, 66, 50, C("#c97b32"), 1, 0.12);
ellipse(900, 766, 54, 36, C("#dd9440"), 1, 0.12);
ellipse(884, 750, 34, 15, C("#f0b45e"), 0.95, -0.15);
polyline([[862, 752], [902, 738], [944, 746]], 15, C("#f7e3b8")); // burst crack
polyline([[874, 750], [904, 742], [934, 748]], 6, C("#e8c98d"));
// face glancing back in terror at the dough monster
for (const ex of [878, 916]) {
  oEllipse(ex, 786, 15, 19, C("#ffffff"), 4);
  ellipse(ex - 5, 782, 8, 11, C("#33231a"));
  circle(ex - 8, 776, 4, FLOUR);
}
arc(878, 760, 15, 10, 6, Math.PI * 1.1, Math.PI * 1.9, INK);
arc(916, 760, 15, 10, 6, Math.PI * 1.1, Math.PI * 1.9, INK);
oEllipse(897, 820, 11, 14, C("#7a3b26"), 4);                 // little scream
ellipse(852, 806, 15, 9, C("#ff9d8a"), 0.85);
ellipse(942, 806, 15, 9, C("#ff9d8a"), 0.85);
for (let i = 0; i < 22; i++) {                               // flour trail behind it
  circle(800 + rnd() * 90, 800 + rnd() * 56, 2 + rnd() * 5, FLOUR, 0.35 + rnd() * 0.4);
}

// ---------- the culprit: tipped yeast packet spilling sparkles (left) ----------
shadow(132, 856, 104, 18, 0.3);
oRrect(126, 776, 118, 148, 16, C("#e2725b"), 7, -0.38);     // packet, knocked over
oRrect(126, 776, 92, 122, 12, C("#f4a261"), 4, -0.38);
sparkle(126, 752, 30);                                       // star emblem
circle(126, 752, 9, C("#fff6e6"));
for (let i = 0; i < 3; i++) {                                // printed stripes
  capsule(92 + i * 4, 806 + i * 18, 158 + i * 4, 780 + i * 18, 9, C("#fff6e6"), 0.9);
}
polyline([[70, 716], [104, 690], [146, 700], [118, 730]], 8, INK); // torn-open top
poly([[70, 716], [104, 690], [146, 700], [118, 730]], C("#c7513a"));
for (let i = 0; i < 26; i++) {                               // yeast granules spilling out
  circle(150 + rnd() * 110, 700 + rnd() * 130, 3 + rnd() * 6, C("#e9c46a"), 0.55 + rnd() * 0.45);
}
sparkle(216, 692, 16); sparkle(248, 748, 12); sparkle(196, 800, 13);
// the mixing bowl it burst out of, knocked upside-down on the counter:
// a half-dome clipped at the counter line
fill(158, 786, 346, 844, (x, y) => {
  const u = (x - 252) / 92, v = (y - 842) / 56;
  return u * u + v * v <= 1 && y <= 842;
}, INK);
fill(166, 792, 338, 844, (x, y) => {
  const u = (x - 252) / 84, v = (y - 842) / 49;
  return u * u + v * v <= 1 && y <= 842;
}, C("#7fb069"));
ellipse(220, 814, 38, 15, C("#a8d69a"), 0.9, -0.25);         // enamel sheen
ellipse(298, 828, 28, 11, DOUGH, 0.95, 0.2);                 // dough smear left on the bowl
circle(252, 790, 12, C("#679355"));                          // little foot knob on top
arc(252, 790, 12, 12, 5, 0, Math.PI * 2, INK);
capsule(164, 842, 340, 842, 7, INK);

// warm vignette
for (let y = 0; y < SH; y += 2) {
  for (let x = 0; x < SW; x += 2) {
    const dx = x / SW - 0.5, dy = y / SH - 0.52;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > 0.52) {
      const a = Math.min(0.28, (d - 0.52) * 0.8);
      blend(x, y, C("#274d45"), a); blend(x + 1, y, C("#274d45"), a);
      blend(x, y + 1, C("#274d45"), a); blend(x + 1, y + 1, C("#274d45"), a);
    }
  }
}

// ---------- downsample + PNG encode (zlib deflate, CRC32) ----------
const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  const row = y * (1 + W * 3);
  raw[row] = 0;
  for (let x = 0; x < W; x++) {
    const o = row + 1 + x * 3;
    for (let ch = 0; ch < 3; ch++) {
      let sum = 0;
      for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) {
        sum += buf[((y * S + dy) * SW + x * S + dx) * 3 + ch];
      }
      raw[o + ch] = Math.round(sum / (S * S));
    }
  }
}
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
console.log(`entry.png ${W}x${H} ${png.length} bytes -> ${join(outDir, "entry.png")}`);
