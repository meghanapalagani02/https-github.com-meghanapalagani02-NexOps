/**
 * Runs the piece: fits the 1920 × 1080 stage to the window, scans the word once the fonts are in, plays the 14-s loop
 * on the real clock (Space or R restarts it), and exposes the recorder hooks: ?rec stops the autoplay,
 * window.__render(t) draws moment t (a pure function of t), window.__ready resolves when it's ready to draw,
 * window.__LOOP = 14. Reduced motion: no loop, one still moment (STILL_T).
 */
import { H, L, W, dpr } from "./layout";
import { buildScan } from "./glyph";
import { createScene } from "./scene";
import { fontsIn } from "./fonts";
import { WORD } from "./content";

export type Engine = { dispose: () => void };

/** The still for reduced motion: the word three quarters engraved, the head at the right end of a line with its heat trail, "ENGRAVING" */
export const STILL_T = 7.2;

export function createEngine(
  parts: { stage: HTMLElement; canvas: HTMLCanvasElement },
  opts: { rec: boolean; reduced: boolean; onFinish?: () => void; onError?: (err: unknown) => void }
): Engine {
  window.__LOOP = L;
  /* Scales the stage down (never up) to fit the window */
  const fit = () => {
    const s = Math.min(innerWidth / W, innerHeight / H);
    parts.stage.style.transform = s < 1 ? `scale(${s})` : "none";
  };
  addEventListener("resize", fit);
  fit();
  let raf = 0;
  let disposed = false;
  let t0: number | null = null;
  let finished = false;
  let render: (t: number) => void = () => {};
  const tick = (now: number) => {
    if (disposed) return;
    try {
      if (t0 === null) t0 = now;
      let t = (now - t0) / 1000;
      if (opts.onFinish && !finished && t >= 12.1) {
        finished = true;
        opts.onFinish();
        return;
      }
      if (t >= L) {
        t0 = now;
        t = 0;
      }
      render(t);
      raf = requestAnimationFrame(tick);
    } catch (err) {
      opts.onError?.(err);
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.code === "Space" || e.key === "r" || e.key === "R") {
      e.preventDefault();
      t0 = null;
      finished = false;
    }
  };
  const playing = !opts.rec && !opts.reduced;
  if (playing) addEventListener("keydown", onKey);
  window.__ready = fontsIn()
    .then(() => {
      if (disposed) return true;
      if (!parts.canvas.getContext("2d")) {
        throw new Error("Canvas 2D context unavailable.");
      }
      render = createScene(parts.canvas, dpr(), buildScan(WORD));
      window.__render = render;
      render(opts.reduced && !opts.rec ? STILL_T : 0);
      if (playing) raf = requestAnimationFrame(tick);
      return true;
    })
    .catch((err) => {
      if (!disposed) {
        opts.onError?.(err);
      }
      return false;
    });
  return {
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      removeEventListener("resize", fit);
      removeEventListener("keydown", onKey);
    },
  };
}
