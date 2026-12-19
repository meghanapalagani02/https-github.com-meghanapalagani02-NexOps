/**
 * render(t): one frame of the 14-s film, a pure function of t. The slab rises in (0 – 1.1 s); the head focuses
 * (0.5 – 1.2 s), raster-scans the word (1.2 – 9.2 s: the engraved part is the progress), the heat cools, a light
 * sweep runs through the finished etch (10.1 – 11.5 s), the etch fades away top to bottom (12.3 – 13.5 s) and the
 * empty slab sinks out (13.5 – 14 s), so t = 14 is t = 0.
 */
import { cl, eo3, lerp, seg, ss, TAU } from "./math";
import { H, L, NT, RX, SL, SY, T, W } from "./layout";
import type { Scan } from "./glyph";
import { STATES } from "./content";
import * as C from "./palette";

/** A rounded rectangle path */
function rr(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, h / 2, w / 2));
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

const offscreen = (w: number, h: number) =>
  Object.assign(document.createElement("canvas"), { width: w, height: h });

export function createScene(canvas: HTMLCanvasElement, DPR: number, scan: Scan) {
  canvas.width = W * DPR;
  canvas.height = H * DPR;
  const g = canvas.getContext("2d")!;
  const { LINES, BB, DT, lx, passT } = scan;
  /* Offscreens: the heat (half size), its blur (half size) and the etch (full size) */
  const HOT = offscreen(W / 2, H / 2), hc = HOT.getContext("2d")!;
  const BLR = offscreen(W / 2, H / 2), bc = BLR.getContext("2d")!;
  const ETC = offscreen(W, H), ec = ETC.getContext("2d")!;

  function txt(
    s: string,
    x: number,
    y: number,
    size: number,
    col: string,
    a = 1,
    al: CanvasTextAlign = "center",
    wt = 400
  ) {
    if (a <= 0) return;
    g.save();
    g.globalAlpha *= a;
    g.font = `${wt} ${size}px ${C.MONO}`;
    g.fillStyle = col;
    g.textAlign = al;
    g.textBaseline = "middle";
    g.fillText(s, x, y);
    g.restore();
  }

  /* The sparks' random numbers, seeded per line */
  let sd = 1;
  const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;

  return function render(t: number) {
    t = cl(t, 0, L);
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    /* The slab's presence: it rises in at the start and sinks out at the end */
    const app = ss(seg(T.in0, T.in1, t)) * (1 - ss(seg(T.out0, T.out1, t)));
    /* Where the head is */
    const prog = (t - T.e0) / DT, li = Math.floor(prog), engr = t >= T.e0 && t < T.e1;
    const cur = LINES[cl(li, 0, LINES.length - 1)];
    const hx = engr ? lx(cur, prog - li) : t < T.e0 ? BB.x0 : LINES.length % 2 ? BB.x1 : BB.x0;
    const hy = engr ? cur.y : t < T.e0 ? LINES[0].y : LINES[LINES.length - 1].y;
    const headA = ss(seg(0.5, T.e0, t)) * (1 - ss(seg(T.e1, T.e1 + 0.5, t)));

    /* Backdrop */
    g.fillStyle = C.BG;
    g.fillRect(0, 0, W, H);
    const bg = g.createRadialGradient(960, 560, 80, 960, 560, 1100);
    bg.addColorStop(0, C.BG_GLOW);
    bg.addColorStop(1, C.BG);
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);

    /* The laser's light spilling through the slab onto the surface behind it */
    if (headA > 0) {
      const sp = g.createRadialGradient(hx, SL.y + SL.h + 70, 10, hx, SL.y + SL.h + 70, 420);
      sp.addColorStop(0, C.SPILL(0.09 * headA));
      sp.addColorStop(1, C.SPILL_0);
      g.fillStyle = sp;
      g.fillRect(0, 0, W, H);
    }

    /* ---- The glass slab ---- */
    g.save();
    g.globalAlpha = app;
    g.translate(0, (1 - app) * 14);
    /* Thickness: the slab's bottom edge */
    rr(g, SL.x, SL.y + SL.d, SL.w, SL.h, SL.r);
    const ed = g.createLinearGradient(0, SL.y + SL.h - 20, 0, SL.y + SL.h + SL.d);
    ed.addColorStop(0, C.EDGE_TOP);
    ed.addColorStop(1, C.EDGE_BOTTOM);
    g.fillStyle = ed;
    g.fill();

    rr(g, SL.x, SL.y, SL.w, SL.h, SL.r);
    const fc = g.createLinearGradient(0, SL.y, 0, SL.y + SL.h);
    fc.addColorStop(0, C.FACE_TOP);
    fc.addColorStop(1, C.FACE_BOTTOM);
    g.fillStyle = fc;
    g.fill();

    g.save();
    rr(g, SL.x, SL.y, SL.w, SL.h, SL.r);
    g.clip();
    /* Frost and a soft top sheen inside the glass */
    const sh = g.createLinearGradient(SL.x, SL.y, SL.x + SL.w * 0.6, SL.y + SL.h);
    sh.addColorStop(0, C.SHEEN);
    sh.addColorStop(0.5, C.WHITE_0);
    g.fillStyle = sh;
    g.fillRect(SL.x, SL.y, SL.w, SL.h);

    /* The head lights the inside of the glass */
    if (headA > 0) {
      const lg = g.createRadialGradient(hx, hy, 0, hx, hy, 520);
      lg.addColorStop(0, C.INNER(0.12 * headA));
      lg.addColorStop(0.4, C.INNER_MID(0.04 * headA));
      lg.addColorStop(1, C.CLEAR);
      g.fillStyle = lg;
      g.fillRect(SL.x, SL.y, SL.w, SL.h);
    }

    /* ---- The engraved lines ---- */
    ec.setTransform(1, 0, 0, 1, 0, 0);
    ec.clearRect(0, 0, W, H);
    hc.setTransform(0.5, 0, 0, 0.5, 0, 0);
    hc.clearRect(0, 0, W, H);
    const nDone = engr ? li : t >= T.e1 ? LINES.length : -1;
    const er = t >= T.er0;
    ec.lineCap = "butt";
    ec.lineWidth = 2.4;
    hc.lineWidth = 3.2;
    hc.lineCap = "round";

    for (let i = 0; i <= Math.min(nDone, LINES.length - 1); i++) {
      const ln = LINES[i];
      let ea = 1;
      if (er) {
        ea = 1 - ss(seg(T.er0 + (i / LINES.length) * 0.8, T.er0 + (i / LINES.length) * 0.8 + 0.4, t));
        if (ea <= 0) continue;
      }
      for (const [a, b] of ln.segs) {
        let A = a, B = b;
        /* The current line is cut at the head */
        if (i === nDone && engr) {
          if (ln.dir > 0) {
            if (hx <= a) continue;
            B = Math.min(b, hx);
          } else {
            if (hx >= b) continue;
            A = Math.max(a, hx);
          }
        }
        /* Cooled etch: frosted white */
        ec.strokeStyle = C.ETCH(0.62 * ea);
        ec.beginPath();
        ec.moveTo(A, ln.y + 0.5);
        ec.lineTo(B, ln.y + 0.5);
        ec.stroke();

        /* Heat along the segment, hottest where the head just passed */
        if (t < T.cool1 + 0.2) {
          const n = Math.max(1, Math.ceil((B - A) / 24));
          for (let k = 0; k < n; k++) {
            const xa = A + ((B - A) * k) / n,
              xb = A + ((B - A) * (k + 1)) / n,
              tp = passT(i, (xa + xb) / 2),
              age = t - tp;
            if (age < 0) continue;
            const h = Math.exp(-age / 0.45);
            if (h < 0.02) continue;
            hc.strokeStyle = C.HEAT(Math.round(lerp(120, 255, h)), Math.round(lerp(130, 250, h)), h);
            hc.beginPath();
            hc.moveTo(xa, ln.y);
            hc.lineTo(xb, ln.y);
            hc.stroke();
          }
        }
      }
    }

    g.drawImage(ETC, 0, 0, W, H);

    /* Heat glow: a crisp hot core and a blurred halo */
    bc.clearRect(0, 0, W / 2, H / 2);
    bc.filter = "blur(7px)";
    bc.drawImage(HOT, 0, 0);
    bc.filter = "none";
    g.save();
    g.globalCompositeOperation = "lighter";
    g.drawImage(BLR, 0, 0, W, H);
    g.globalAlpha = 0.55;
    g.drawImage(BLR, 0, 0, W, H);
    g.globalAlpha = 0.8;
    g.drawImage(HOT, 0, 0, W, H);
    g.restore();

    /* A light sweep through the finished etch */
    const sw = seg(T.sw0, T.sw1, t);
    if (sw > 0 && sw < 1) {
      const sx = lerp(BB.x0 - 500, BB.x1 + 500, eo3(sw));
      bc.setTransform(1, 0, 0, 1, 0, 0);
      bc.clearRect(0, 0, W / 2, H / 2);
      bc.drawImage(ETC, 0, 0, W / 2, H / 2);
      bc.globalCompositeOperation = "destination-in";
      const gr = bc.createLinearGradient((sx - 240) / 2, 0, (sx + 240) / 2, 0);
      gr.addColorStop(0, C.MASK_0);
      gr.addColorStop(0.5, C.MASK_1);
      gr.addColorStop(1, C.MASK_0);
      bc.fillStyle = gr;
      bc.fillRect(0, 0, W / 2, H / 2);
      bc.globalCompositeOperation = "source-over";
      g.save();
      g.globalCompositeOperation = "lighter";
      g.drawImage(BLR, 0, 0, W, H);
      g.filter = "blur(10px)";
      g.globalAlpha = 0.8;
      g.drawImage(BLR, 0, 0, W, H);
      g.restore();
      /* The sweep also passes over the glass surface */
      const sg = g.createLinearGradient(sx - 360, 0, sx + 360, 0);
      sg.addColorStop(0, C.WHITE_0);
      sg.addColorStop(0.5, C.SWEEP_GLASS);
      sg.addColorStop(1, C.WHITE_0);
      g.fillStyle = sg;
      g.fillRect(SL.x, SL.y, SL.w, SL.h);
    }

    /* ---- The progress rail: NT ticks down the word's height, the marker rides the current line ---- */
    const ra = app * (1 - ss(seg(T.er0 + 0.6, T.er1, t)));
    if (ra > 0) {
      g.save();
      g.globalAlpha = ra;
      const yy = (k: number) => lerp(BB.y0, BB.y1, k / (NT - 1));
      const done = engr ? prog / LINES.length : t >= T.e1 ? 1 - ss(seg(T.er0 + 0.1, T.er0 + 1.1, t)) : 0;
      for (let k = 0; k < NT; k++) {
        const f = k / (NT - 1), lit = done >= f - 0.001 ? 1 : 0, w = k % (NT - 1) === 0 ? 20 : 12;
        g.fillStyle = C.INK(0.16 + 0.5 * lit);
        g.fillRect(RX, yy(k) - 1, w, 2);
      }
      g.fillStyle = C.RAIL_LINE;
      g.fillRect(RX, BB.y0, 1, BB.y1 - BB.y0);
      g.fillStyle = C.RAIL_DONE;
      g.fillRect(RX, BB.y0, 1, (BB.y1 - BB.y0) * done);
      if (headA > 0) {
        g.globalAlpha = ra * headA;
        g.fillStyle = C.MARKER;
        g.fillRect(RX - 6, hy - 1, 32, 2);
        const mg = g.createRadialGradient(RX + 10, hy, 0, RX + 10, hy, 40);
        mg.addColorStop(0, C.MARKER_GLOW);
        mg.addColorStop(1, C.MARKER_GLOW_0);
        g.fillStyle = mg;
        g.fillRect(RX - 40, hy - 40, 100, 80);
      }
      g.restore();
    }
    g.restore(); /* the clip */

    /* Inner bevel */
    rr(g, SL.x + 6.5, SL.y + 6.5, SL.w - 13, SL.h - 13, SL.r - 6);
    const bv = g.createLinearGradient(0, SL.y, 0, SL.y + SL.h);
    bv.addColorStop(0, C.BEVEL_TOP);
    bv.addColorStop(0.5, C.WHITE_0);
    bv.addColorStop(1, C.BEVEL_BOTTOM);
    g.strokeStyle = bv;
    g.lineWidth = 1;
    g.stroke();

    /* Rim: a hairline, brighter near the head */
    const rim = g.createLinearGradient(0, SL.y, 0, SL.y + SL.h);
    rim.addColorStop(0, C.RIM_TOP);
    rim.addColorStop(0.4, C.RIM_MID);
    rim.addColorStop(1, C.RIM_BOTTOM);
    rr(g, SL.x + 0.5, SL.y + 0.5, SL.w - 1, SL.h - 1, SL.r);
    g.strokeStyle = rim;
    g.lineWidth = 1;
    g.stroke();
    if (headA > 0) {
      g.save();
      rr(g, SL.x + 0.5, SL.y + 0.5, SL.w - 1, SL.h - 1, SL.r);
      const rg = g.createRadialGradient(hx, hy, 0, hx, hy, 560);
      rg.addColorStop(0, C.RIM_HOT(0.4 * headA));
      rg.addColorStop(1, C.RIM_HOT_0);
      g.strokeStyle = rg;
      g.lineWidth = 1.5;
      g.stroke();
      g.restore();
    }
    g.restore(); /* the slab */

    /* ---- The laser head ---- */
    if (headA > 0) {
      g.save();
      g.globalCompositeOperation = "lighter";
      g.globalAlpha = headA;
      const firing = engr ? 1 : 0;
      /* Anamorphic streak */
      const st = g.createLinearGradient(hx - 260, 0, hx + 260, 0);
      st.addColorStop(0, C.STREAK_0);
      st.addColorStop(0.5, C.STREAK(0.35 + 0.25 * firing));
      st.addColorStop(1, C.STREAK_0);
      g.fillStyle = st;
      g.fillRect(hx - 260, hy - 1.5, 520, 3);
      const b1 = g.createRadialGradient(hx, hy, 0, hx, hy, 70);
      b1.addColorStop(0, C.BLOOM_CORE);
      b1.addColorStop(0.3, C.BLOOM_MID);
      b1.addColorStop(1, C.SPILL_0);
      g.fillStyle = b1;
      g.fillRect(hx - 70, hy - 70, 140, 140);
      g.beginPath();
      g.arc(hx, hy, 3.2 + firing * 0.8, 0, TAU);
      g.fillStyle = C.CORE;
      g.fill();
      /* Sparks: short, few, the same on every pass of a line */
      if (engr) {
        sd = li * 97 + 13;
        for (let k = 0; k < 5; k++) {
          const ph = (prog * 3 + k / 5) % 1,
            a = (rnd() - 0.5) * 1.6 - Math.PI / 2,
            v = 30 + rnd() * 50;
          const px = hx + Math.cos(a) * v * ph - cur.dir * ph * 16,
            py = hy + Math.sin(a) * v * ph + ph * ph * 24;
          g.beginPath();
          g.arc(px, py, 1.2, 0, TAU);
          g.fillStyle = C.SPARK((1 - ph) * 0.7);
          g.fill();
        }
      }
      g.restore();

      /* Reticle */
      g.save();
      g.globalAlpha = headA * 0.5;
      g.strokeStyle = C.RETICLE;
      g.lineWidth = 1;
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        g.beginPath();
        g.moveTo(hx + sx * 14, hy + sy * 8);
        g.lineTo(hx + sx * 14, hy + sy * 14);
        g.lineTo(hx + sx * 8, hy + sy * 14);
        g.stroke();
      }
      g.restore();
    }

    /* ---- The status under the slab: each state fades and rises in, and fades out at its end ---- */
    const states: [string, number, number][] = [
      [STATES.focusing, 0, T.e0],
      [STATES.engraving, T.e0, T.e1],
      [STATES.cooling, T.e1, T.sw0 + 0.4],
      [STATES.ready, T.sw0 + 0.4, T.er0 + 0.4],
    ];
    for (const [s, a, b] of states) {
      const k = ss(seg(a + 0.05, a + 0.4, t)) * (1 - ss(seg(b - 0.3, b, t))) * app;
      txt(s.toUpperCase(), 960, SY + (1 - ss(seg(a + 0.05, a + 0.4, t))) * 6, 18, C.INK_TEXT, k, "center", 500);
    }
    /* Three dots pulse after ENGRAVING */
    {
      const k = ss(seg(T.e0 + 0.05, T.e0 + 0.4, t)) * (1 - ss(seg(T.e1 - 0.3, T.e1, t)));
      if (k > 0) {
        g.font = `500 18px ${C.MONO}`;
        const w = g.measureText(STATES.engraving.toUpperCase()).width;
        for (let i = 0; i < 3; i++) {
          const b = 0.5 + 0.5 * Math.sin(t * 6 - i * 0.8);
          g.beginPath();
          g.arc(960 + w / 2 + 12 + i * 9, SY + 1, 1.6, 0, TAU);
          g.fillStyle = C.INK(k * (0.2 + 0.5 * b));
          g.fill();
        }
      }
    }
  };
}
