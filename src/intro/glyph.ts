/**
 * The scan lines, found from the word's own glyph mask: the word is drawn once on an offscreen canvas, centred on
 * the slab by its ink box, and every STEP px down that box a line records where the ink is ([x0, x1] segments).
 * Lines run left → right, then right → left (a raster scan). Needs the serif loaded.
 */
import { FS, H, STEP, T, W, WX, WY } from "./layout";
import { cl, lerp, TAU } from "./math";
import { MASK_INK, SERIF } from "./palette";

export type Line = { y: number; segs: [number, number][]; dir: 1 | -1 };
export type Scan = {
  LINES: Line[];
  /** The word's box, 24 px wider on each side (where the head turns) */
  BB: { x0: number; x1: number; y0: number; y1: number };
  /** Seconds per line */
  DT: number;
  /** Head x on line ln, u = 0 … 1 along it */
  lx: (ln: Line, u: number) => number;
  /** The moment the head passed x on line i */
  passT: (i: number, x: number) => number;
};

/** Smooth acceleration and braking at the ends of a line, mostly constant speed */
const ease = (u: number) => u - (0.55 * Math.sin(TAU * u)) / TAU;

export function buildScan(word: string): Scan {
  const m = document.createElement("canvas");
  m.width = W;
  m.height = H;
  const c = m.getContext("2d", { willReadFrequently: true })!;
  c.font = `italic 400 ${FS}px ${SERIF}`;
  c.textAlign = "center";
  c.textBaseline = "alphabetic";
  c.fillStyle = MASK_INK;
  let d: Uint8ClampedArray = new Uint8ClampedArray(0), x0 = 0, x1 = 0, y0 = 0, y1 = 0, base = WY + FS * 0.3;
  const scan = () => {
    c.clearRect(0, 0, W, H);
    c.fillText(word, WX, base);
    d = c.getImageData(0, 0, W, H).data;
    x0 = W;
    x1 = 0;
    y0 = H;
    y1 = 0;
    for (let y = 0; y < H; y += 2)
      for (let x = 0; x < W; x += 2)
        if (d[(y * W + x) * 4 + 3] > 120) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
  };
  scan();
  base += Math.round(WY - (y0 + y1) / 2);
  scan();
  const BB = { x0: x0 - 24, x1: x1 + 24, y0, y1 };
  const LINES: Line[] = [];
  for (let y = y0 + 2, i = 0; y <= y1; y += STEP, i++) {
    const segs: [number, number][] = [];
    let on = -1;
    for (let x = x0 - 2; x <= x1 + 2; x++) {
      const a = d[(y * W + x) * 4 + 3] > 110 || d[((y + 1) * W + x) * 4 + 3] > 110;
      if (a && on < 0) on = x;
      if (!a && on >= 0) {
        if (x - on > 1) segs.push([on, x]);
        on = -1;
      }
    }
    LINES.push({ y, segs, dir: i % 2 ? -1 : 1 });
  }
  const DT = (T.e1 - T.e0) / LINES.length;
  const lx = (ln: Line, u: number) => {
    const e = ease(cl(u));
    return ln.dir > 0 ? lerp(BB.x0, BB.x1, e) : lerp(BB.x1, BB.x0, e);
  };
  /* The inverse of lx, by four Newton steps */
  const passT = (i: number, x: number) => {
    const ln = LINES[i];
    let f = (x - BB.x0) / (BB.x1 - BB.x0);
    if (ln.dir < 0) f = 1 - f;
    let u = f;
    for (let k = 0; k < 4; k++) {
      const e = ease(u) - f, de = 1 - 0.55 * Math.cos(TAU * u);
      u = cl(u - e / Math.max(0.3, de));
    }
    return T.e0 + (i + u) * DT;
  };
  return { LINES, BB, DT, lx, passT };
}
