// AI posters draw this artwork directly. Run scripts/generate-poster-art.mjs
// after changing it to refresh the smaller, cross-platform sentence assets.
type Brush = CanvasRenderingContext2D;

function fill(c: Brush, paint: string | CanvasGradient, d: string) {
  c.fillStyle = paint;
  c.fill(new Path2D(d));
}

export function sparkle(c: Brush, x: number, y: number, radius: number, color: string) {
  c.save();
  c.translate(x, y);
  c.scale(radius, radius);
  fill(c, color, 'M0 -1 Q.12 -.12 .87 0 Q.12 .12 0 1 Q-.12 .12 -.87 0 Q-.12 -.12 0 -1Z');
  c.restore();
}

export function bookMark(c: Brush, x: number, y: number) {
  c.save();
  c.translate(x, y);
  for (const side of [1, -1]) {
    c.save();
    c.scale(side, 1);
    fill(c, '#156453', 'M.65 8 Q3 1 13 0 L16 15 Q7 14 0.65 19Z');
    fill(c, '#569886', 'M15 4 L17.5 4 21 20 Q11 17 2 21 Q9 16 18 17 Z');
    c.restore();
  }
  sparkle(c, 0, -4, 8, '#c28a39');
  c.restore();
}

function mill(c: Brush, x: number, y: number, scale: number) {
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  const dark = '#346f63';
  fill(c, '#fff1cd', 'M-10 2 L-6 -34 H6 L10 2Z');
  fill(c, '#85aa93', 'M0 -33 H6 L10 2 H2Z');
  fill(c, dark, 'M-8 -33 L0 -44 8 -33Z M-4 2 V-6 Q-1 -10 2 -6 V2Z M-3 -21 H0 V-16 H-3Z');
  c.translate(0, -33);
  c.rotate(-0.63);
  for (let i = 0; i < 4; i++) {
    fill(c, dark, 'M-.9 0 V-33 H.9 V-32 H7 L4 -8 H.9 V0Z');
    c.rotate(Math.PI / 2);
  }
  c.fillStyle = '#d4a04f';
  c.beginPath();
  c.arc(0, 0, 2.5, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

function grove(c: Brush, x: number, y: number, height: number, ink: string) {
  c.save();
  c.translate(x, y);
  c.scale(height / 20, height / 20);
  fill(c, ink, 'M0 -20 L3 -11 1.7 -12 4.2 -6 2.5 -7 5 0 1 -1 1 3 -1 3 -1 -1 -5 0 -2.5 -7 -4.2 -6 -1.7 -12 -3 -11Z');
  c.restore();
}

export function landscape(c: Brush, bottom: number, compact = false) {
  c.save();
  const ratio = compact ? 0.75 : 1;
  c.translate(0, bottom - 108 * ratio);
  // Compress the ridgelines only. Keep the sun circular and the sails square.
  c.save();
  c.translate(320, 49 * ratio);
  c.scale(ratio, ratio);
  c.translate(-320, -49);
  const sun = c.createLinearGradient(0, 17, 0, 74);
  sun.addColorStop(0, '#f5cd84');
  sun.addColorStop(1, '#fff4d7');
  c.fillStyle = sun;
  c.beginPath();
  c.arc(320, 49, 25, 0, Math.PI * 2);
  c.fill();
  c.restore();
  c.scale(1, ratio);
  fill(c, '#e6ebd9', 'M0 40 L25 46 53 31 80 48 92 46 114 55 164 40 200 54 232 47 269 57 302 43 322 53 336 50 365 64 432 32 480 46 V110 H0Z');
  fill(c, '#cddfcd', 'M0 47 L35 52 54 46 75 52 94 49 145 65 191 53 235 62 265 57 313 70 360 58 405 65 453 40 480 35 V110 H0Z');
  fill(c, '#a5cbb9', 'M0 66 Q53 40 126 69 T267 78 T415 66 L480 60 V110 H0Z');
  fill(c, '#77ad99', 'M0 64 Q65 55 142 83 Q202 99 287 85 L480 69 V110 H0Z');
  for (const [x, y, h] of [[38, 63, 15], [44, 64, 10], [67, 67, 13], [58, 66, 21], [93, 72, 10]]) {
    grove(c, x, y, h, '#77ad99');
  }
  for (const [x, y, h] of [[352, 76, 10], [359, 75, 16], [366, 74, 9], [423, 71, 17], [431, 68, 25], [444, 67, 15], [450, 64, 32], [461, 60, 20]]) {
    grove(c, x, y, h, '#478979');
  }
  c.save();
  c.scale(1, 1 / ratio);
  mill(c, 395, 70 * ratio, ratio);
  c.restore();
  fill(c, '#478979', 'M0 108 Q184 112 268 93 C331 80 351 63 410 68 Q445 71 480 47 V110 H0Z');
  fill(c, '#246e61', 'M0 69 Q42 68 130 94 Q200 115 265 102 Q301 97 348 93 Q433 92 480 69 V110 H0Z');
  fill(c, '#185548', 'M0 84 Q91 105 164 108 H0Z M323 108 Q427 102 480 88 V110 H323Z');
  fill(c, '#578876', 'M210 24 Q214 23 217 26 Q220 22 225 22 Q219 24 217 29 Q214 25 210 24 M231 14 Q234 14 236 16 Q238 13 242 13 Q238 14 236 19Z M239 29 Q242 28 244 30 Q246 27 250 27 Q246 28 244 32Z');
  c.restore();
}
