// A tiny earnest kitchen robot, dusted in flour, proudly holding a
// hilariously lopsided sourdough loaf. Deterministic raster drawing,
// Node stdlib only: hand-rolled PNG encoder + supersampled rasterizer.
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

// Fill every supersampled pixel in a bbox whose centre passes `inside`
// (coordinates handed to `inside` are in final-image space).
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

// Ellipse with a dark cartoon outline.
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

// Thick rounded line segment.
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

// Elliptical arc stroke between angles a0..a1 (radians, y down).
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

// Soft shadow: stacked translucent ellipses.
function shadow(cx: number, cy: number, rx: number, ry: number, strength = 0.32): void {
  for (let i = 6; i >= 1; i--) ellipse(cx, cy, rx * (0.7 + i * 0.09), ry * (0.7 + i * 0.09), C("#5a2d16"), strength / 6);
}

// Deterministic PRNG for flour speckles / grain.
let seed = 123456789;
const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

const INK = C("#4a2a18");       // warm brown outline
const CREAM = C("#fff6e6");
const FLOUR = C("#ffffff");

// ---------- backdrop: warm kitchen wall + glowing round window ----------
const top = C("#ffe9c4"), mid = C("#ffd9a3"), low = C("#f4b57e");
for (let y = 0; y < SH; y++) {
  const t = y / SH, col = t < 0.55 ? mix(top, mid, t / 0.55) : mix(mid, low, (t - 0.55) / 0.45);
  for (let x = 0; x < SW; x++) blend(x, y, col, 1);
}
// faint wall tiles
for (let ty = 96; ty < 840; ty += 96) capsule(0, ty, 1024, ty, 3, C("#e8a96f"), 0.35);
for (let tx = 64; tx < 1024; tx += 128) capsule(tx, 0, tx, 840, 3, C("#e8a96f"), 0.22);
// round window halo behind the hero
circle(512, 440, 402, C("#c97e46"), 0.55);
circle(512, 440, 388, C("#ffedb8"));
circle(512, 440, 388, C("#fff7d9"), 0.6);
arc(512, 440, 388, 388, 10, 0, Math.PI * 2, C("#b06a35"), 0.8);
capsule(512, 56, 512, 824, 8, C("#d99a58"), 0.45);   // window mullions
capsule(128, 440, 896, 440, 8, C("#d99a58"), 0.45);
// warm light wash from upper left
for (let i = 8; i >= 1; i--) circle(300, 210, i * 95, C("#fff3cf"), 0.045);
// hanging pans, kept to the edges so the hero stays clear
for (const [px, py, pr] of [[92, 210, 52], [938, 190, 60], [952, 340, 42]] as const) {
  capsule(px, py - pr - 66, px, py - pr + 6, 9, C("#8a5a33"));
  oEllipse(px, py, pr, pr, C("#b87347"), 6);
  circle(px, py, pr * 0.68, C("#d99a63"));
  ellipse(px - pr * 0.3, py - pr * 0.35, pr * 0.28, pr * 0.16, C("#ffd9ae"), 0.8, -0.6);
}
// little shelf with jars, upper right / left corners
for (const sx of [58, 806]) {
  rrect(sx + 80, 118, 176, 16, 7, C("#9c6236"));
  for (let j = 0; j < 3; j++) {
    const jx = sx + 34 + j * 52;
    oRrect(jx, 82, 38, 56, 9, [C("#e2725b"), C("#7fb069"), C("#e9c46a")][j], 5);
    rrect(jx, 52, 42, 12, 5, C("#8a5a33"));
  }
}

// ---------- counter ----------
poly([[0, 842], [1024, 842], [1024, 896], [0, 896]], C("#c98a52"));
poly([[0, 896], [1024, 896], [1024, 1024], [0, 1024]], C("#9c6236"));
capsule(0, 842, 1024, 842, 7, C("#7c4a24"));
capsule(0, 896, 1024, 896, 5, C("#7c4a24"), 0.8);
for (let i = 0; i < 26; i++) { // wood grain
  const gy = 856 + rnd() * 150, gx = rnd() * 900, gl = 60 + rnd() * 150;
  capsule(gx, gy, gx + gl, gy + (rnd() - 0.5) * 6, 3, C("#8a5527"), 0.35);
}
for (const dx of [150, 512, 874]) { // drawer fronts
  rrect(dx, 962, 280, 96, 12, C("#8a5527"), 0.55);
  rrect(dx, 962, 262, 80, 10, C("#a96c3d"));
  circle(dx, 962, 11, C("#e9c46a"));
  circle(dx, 962, 11, INK, 0.25);
}

// ---------- tipped flour sack (left) + spill ----------
shadow(168, 856, 150, 22, 0.3);
ellipse(196, 852, 138, 20, FLOUR, 0.95);            // spilled flour pool
ellipse(150, 844, 84, 15, FLOUR, 0.9);
polyline([[96, 700], [210, 664], [286, 716], [262, 842], [110, 848], [74, 766], [96, 700]], 13, INK);
poly([[96, 700], [210, 664], [286, 716], [262, 842], [110, 848], [74, 766]], C("#e8d3ac"));
poly([[96, 700], [210, 664], [240, 700], [150, 736], [88, 742]], C("#f4e4c2")); // folded mouth
ellipse(196, 706, 62, 26, FLOUR, 0.95, 0.25);       // flour mounded in the mouth
ellipse(120, 790, 40, 52, C("#d9bd8a"), 0.7, 0.3);  // sack shading
// stitched label + wheat sprig printed on the sack
rrect(170, 782, 104, 92, 12, C("#f7ead0"), 0.9, -0.04);
polyline([[122, 740], [218, 734], [222, 824], [126, 828], [122, 740]], 4, C("#c9a15e"), 0.9);
polyline([[168, 812], [172, 748]], 6, C("#b07f3c"));
for (let i = 0; i < 4; i++) {
  ellipse(156, 800 - i * 15, 13, 7, C("#c9974f"), 1, -0.7);
  ellipse(188, 800 - i * 15, 13, 7, C("#c9974f"), 1, 0.7);
}
// rolling pin (right), resting diagonally
shadow(856, 856, 140, 20, 0.3);
capsule(742, 828, 956, 772, 44, INK);
capsule(742, 828, 956, 772, 32, C("#e0aa6e"));
capsule(756, 824, 942, 776, 12, C("#f2c98d"), 0.9);
capsule(706, 838, 748, 826, 20, C("#a96c3d"));
capsule(950, 774, 990, 764, 20, C("#a96c3d"));
ellipse(850, 800, 70, 13, FLOUR, 0.55, -0.24);      // flour smear on the pin
// mixing bowl with eggs, far right, sitting on the counter
oEllipse(918, 756, 74, 30, C("#7fb069"), 6);
poly([[846, 756], [990, 756], [962, 826], [874, 826]], C("#679355"));
polyline([[846, 756], [874, 826], [962, 826], [990, 756]], 8, INK);
oEllipse(892, 744, 24, 30, CREAM, 5, -0.3);
oEllipse(938, 740, 24, 30, C("#ffe3b3"), 5, 0.35);

// ---------- the robot (standing ON the counter: it is tiny) ----------
shadow(512, 862, 215, 26, 0.38);
// feet + stubby legs
for (const fx of [440, 584]) {
  capsule(fx, 800, fx, 842, 34, C("#3d7a78"));
  capsule(fx, 800, fx, 842, 34, INK, 0.18);
  oEllipse(fx + (fx < 512 ? -12 : 12), 850, 52, 20, C("#e2725b"), 6);
  ellipse(fx + (fx < 512 ? -24 : 2), 842, 22, 8, C("#ffab91"), 0.9);
}
// body: teal enamel barrel
oRrect(512, 712, 292, 268, 92, C("#4fa8a0"), 8);
ellipse(448, 640, 66, 96, C("#8fd0c8"), 0.75, 0.35);  // enamel highlight
ellipse(596, 786, 70, 62, C("#357a74"), 0.55);        // shade
// cream apron with pocket
poly([[424, 646], [600, 646], [622, 820], [402, 820]], CREAM);
polyline([[424, 646], [402, 820], [622, 820], [600, 646]], 7, INK);
capsule(424, 646, 600, 646, 9, C("#e2725b"));          // apron strap band
rrect(512, 772, 104, 72, 14, C("#ffe9c9"));
polyline([[460, 736], [460, 808], [564, 808], [564, 736]], 6, C("#c98a52"));
circle(512, 700, 27, C("#fff6e6"));                    // chest gauge
circle(512, 700, 27, INK, 0.0);
arc(512, 700, 27, 27, 6, 0, Math.PI * 2, INK);
polyline([[512, 700], [528, 686]], 6, C("#e2725b"));   // needle: MAXIMUM PRIDE
circle(512, 700, 6, INK);
for (const bx of [452, 572]) circle(bx, 656, 8, C("#e9c46a")); // apron buttons

// arms raised high, elbows bent, straining a little (drawn before loaf)
for (const side of [-1, 1]) {
  const shX = 512 + side * 138, shY = 668;
  const elX = 512 + side * 238, elY = 540;
  const haX = side < 0 ? 386 : 716, haY = 356;
  capsule(shX, shY, elX, elY, 58, INK);
  capsule(shX, shY, elX, elY, 44, C("#4fa8a0"));
  capsule(elX, elY, haX, haY + 26, 50, INK);
  capsule(elX, elY, haX, haY + 26, 37, C("#5fb5ac"));
  circle(elX, elY, 27, C("#e9c46a"));                  // elbow joint
  arc(elX, elY, 27, 27, 6, 0, Math.PI * 2, INK);
  circle(shX, shY, 34, C("#357a74"));                  // shoulder cap
  arc(shX, shY, 34, 34, 6, 0, Math.PI * 2, INK);
}

// neck + head: big round cream shell
rrect(512, 606, 74, 44, 14, C("#357a74"));
for (const ex of [330, 694]) {                          // ear knobs
  oEllipse(ex, 512, 30, 44, C("#e9c46a"), 7);
  circle(ex, 512, 13, C("#e2725b"));
}
oEllipse(512, 500, 184, 162, C("#fff3dd"), 9);
ellipse(430, 420, 84, 58, C("#ffffff"), 0.85, -0.5);    // shell highlight
ellipse(612, 596, 96, 52, C("#f0d3a8"), 0.65, 0.3);     // warm shade
// rivets around the shell
for (let i = 0; i < 9; i++) {
  const a = Math.PI * (0.12 + i * 0.095);
  circle(512 + Math.cos(a) * 162, 500 + Math.sin(a) * 140, 6, C("#d9a05b"));
}

// face: huge eyes gazing UP at the loaf, raised brows, proud open smile
for (const side of [-1, 1]) {
  const ex = 512 + side * 72;
  oEllipse(ex, 492, 47, 58, C("#ffffff"), 6);
  ellipse(ex, 468, 30, 38, C("#33231a"));               // iris pushed up
  circle(ex - 11, 450, 11, FLOUR);                      // catchlights
  circle(ex + 13, 482, 6, FLOUR, 0.9);
  arc(ex, 414, 44, 30, 11, Math.PI * 1.12, Math.PI * 1.88, INK); // raised brow
  ellipse(512 + side * 128, 556, 34, 21, C("#ff9d8a"), 0.85);    // blush
}
ellipse(512, 572, 52, 36, C("#7a3b26"));                // wide proud grin
ellipse(512, 590, 32, 17, C("#e2725b"));                // tongue
poly([[466, 556], [558, 556], [546, 578], [478, 578]], FLOUR); // earnest teeth
arc(512, 572, 52, 36, 7, 0, Math.PI * 2, INK);
capsule(512, 556, 512, 578, 4, C("#d9c9a8"));           // tooth gap
ellipse(512, 532, 10, 7, C("#e8a87c"));                 // button nose

// chef hat, tilted rakishly to the left, flour-dusted (clear of the loaf)
const hatRot = -0.42;
for (const [hx, hy, hr] of [[262, 348, 56], [318, 312, 66], [376, 338, 54], [320, 364, 60]] as const) {
  oEllipse(hx, hy, hr, hr * 0.86, FLOUR, 7, hatRot);
  ellipse(hx - hr * 0.3, hy - hr * 0.35, hr * 0.4, hr * 0.24, C("#ffffff"), 0.9, -0.5);
  ellipse(hx + hr * 0.35, hy + hr * 0.4, hr * 0.42, hr * 0.26, C("#e6d7bd"), 0.8, 0.4);
}
oRrect(326, 402, 196, 58, 22, C("#fdf3df"), 8, hatRot); // hat band
capsule(244, 430, 410, 360, 7, C("#e3cda4"), 0.9);

// ---------- THE LOAF: oversized, hilariously lopsided ----------
shadow(566, 372, 250, 30, 0.16);
// silhouette built from unioned ellipses: small left nub, vast drooping right bulge
const loafParts: [number, number, number, number, number][] = [
  [566, 218, 262, 148, -0.10],   // main body, tilted
  [782, 292, 108, 96, 0.35],     // the great droop
  [330, 196, 72, 62, -0.3],      // apologetic little nub
  [640, 138, 170, 92, -0.16],    // high shoulder
];
for (const [x, y, rx, ry, r] of loafParts) ellipse(x, y, rx + 9, ry + 9, INK, 1, r);
for (const [x, y, rx, ry, r] of loafParts) ellipse(x, y, rx, ry, C("#c97b32"), 1, r);
for (const [x, y, rx, ry, r] of loafParts) ellipse(x - 14, y - 20, rx * 0.9, ry * 0.86, C("#dd9440"), 1, r);
ellipse(540, 150, 200, 78, C("#f0b45e"), 0.95, -0.14);  // golden top
ellipse(770, 262, 74, 56, C("#eaa84f"), 0.9, 0.35);
ellipse(600, 318, 210, 52, C("#a55f24"), 0.65, -0.06);  // toasted underside
ellipse(452, 118, 108, 36, C("#ffd98f"), 0.85, -0.22);  // sheen
// the great crack: one pale burst-open slash sweeping across the top
polyline([[398, 176], [488, 132], [584, 118], [680, 122], [762, 158]], 42, C("#f7e3b8"));
polyline([[410, 170], [494, 136], [584, 124], [672, 128], [748, 154]], 16, C("#e8c98d"));
polyline([[440, 158], [520, 134], [600, 128], [676, 134]], 6, C("#b97c33"));
// scoring slashes on the droop
for (let i = 0; i < 3; i++) {
  arc(742 + i * 34, 300 + i * 8, 30, 44, 9, Math.PI * 1.05, Math.PI * 1.75, C("#f7e3b8"), 0.95);
}
// flour dusting on the crust
for (let i = 0; i < 90; i++) {
  const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd());
  const x = 580 + Math.cos(a) * 250 * d, y = 205 + Math.sin(a) * 130 * d;
  circle(x, y, 3 + rnd() * 9, FLOUR, 0.25 + rnd() * 0.5);
}
ellipse(500, 128, 90, 26, FLOUR, 0.4, -0.2);
ellipse(716, 196, 70, 22, FLOUR, 0.35, 0.3);

// mitten hands gripping the loaf from underneath, fingers splayed
for (const [hx, hy] of [[386, 350], [716, 372]] as const) {
  oEllipse(hx, hy, 46, 38, C("#5fb5ac"), 7);
  for (let f = -1; f <= 1; f++) {
    capsule(hx + f * 28, hy - 20, hx + f * 42, hy - 70, 22, INK);
    capsule(hx + f * 28, hy - 20, hx + f * 42, hy - 70, 15, C("#6fc2ba"));
  }
  ellipse(hx - 14, hy - 12, 18, 11, C("#a8ddd6"), 0.9, -0.5);
}
// flour puffs bursting around the hands
for (const [px, py] of [[322, 330], [452, 334], [650, 350], [782, 356], [512, 360]] as const) {
  for (let i = 0; i < 4; i++) {
    circle(px + (rnd() - 0.5) * 48, py + (rnd() - 0.5) * 28, 7 + rnd() * 11, FLOUR, 0.45);
  }
}

// ---------- flour dusting all over the robot + handprints ----------
for (let i = 0; i < 110; i++) { // on head shell (kept off the eyes)
  const a = rnd() * Math.PI * 2, d = 0.45 + Math.sqrt(rnd()) * 0.55;
  const fx = 512 + Math.cos(a) * 172 * d, fy = 500 + Math.sin(a) * 150 * d;
  if (fy > 420 && fy < 570 && fx > 380 && fx < 644) continue;
  circle(fx, fy, 2 + rnd() * 5, FLOUR, 0.3 + rnd() * 0.45);
}
for (let i = 0; i < 120; i++) { // on body / apron
  circle(392 + rnd() * 240, 600 + rnd() * 232, 2 + rnd() * 5, FLOUR, 0.25 + rnd() * 0.4);
}
for (let i = 0; i < 80; i++) { // drifting in the air
  circle(180 + rnd() * 664, 120 + rnd() * 640, 2 + rnd() * 4, FLOUR, 0.2 + rnd() * 0.35);
}
// white handprint on the apron + one on the cheek
function handprint(cx: number, cy: number, s: number, rot: number): void {
  ellipse(cx, cy, 20 * s, 24 * s, FLOUR, 0.92, rot);
  for (let f = -2; f <= 2; f++) {
    const fx = cx + f * 13 * s * Math.cos(rot), fy = cy - 30 * s + Math.abs(f) * 4 * s;
    ellipse(fx, fy, 6.5 * s, 13 * s, FLOUR, 0.92, rot + f * 0.16);
  }
}
handprint(452, 758, 1.05, -0.25);
handprint(636, 528, 0.72, 0.4);
// flour footprints trailing across the counter
for (let i = 0; i < 4; i++) {
  ellipse(300 + i * 44, 868 - (i % 2) * 10, 17, 8, FLOUR, 0.75, 0.25);
  ellipse(724 - i * 40, 870 - (i % 2) * 9, 16, 8, FLOUR, 0.7, -0.25);
}

// steam curls + pride sparkles above the loaf
for (const sx of [452, 596, 724]) {
  polyline([[sx, 78], [sx - 16, 52], [sx + 12, 30], [sx - 6, 8]], 9, FLOUR, 0.75);
}
function sparkle(cx: number, cy: number, r: number): void {
  poly([[cx, cy - r], [cx + r * 0.26, cy - r * 0.26], [cx + r, cy], [cx + r * 0.26, cy + r * 0.26],
    [cx, cy + r], [cx - r * 0.26, cy + r * 0.26], [cx - r, cy], [cx - r * 0.26, cy - r * 0.26]], C("#ffb703"), 0.95);
}
sparkle(238, 150, 30); sparkle(856, 120, 36); sparkle(902, 470, 26);
sparkle(140, 470, 24); sparkle(300, 262, 20); sparkle(838, 258, 20);
// tiny heart of pride by the head
circle(742, 452, 17, C("#e2725b")); circle(772, 452, 17, C("#e2725b"));
poly([[728, 462], [786, 462], [757, 504]], C("#e2725b"));

// warm vignette
for (let y = 0; y < SH; y += 2) {
  for (let x = 0; x < SW; x += 2) {
    const dx = x / SW - 0.5, dy = y / SH - 0.52;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > 0.52) {
      const a = Math.min(0.30, (d - 0.52) * 0.85);
      blend(x, y, C("#6b3410"), a); blend(x + 1, y, C("#6b3410"), a);
      blend(x, y + 1, C("#6b3410"), a); blend(x + 1, y + 1, C("#6b3410"), a);
    }
  }
}

// ---------- downsample + PNG encode (zlib deflate, CRC32) ----------
const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  const row = y * (1 + W * 3);
  raw[row] = 0; // filter: none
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
