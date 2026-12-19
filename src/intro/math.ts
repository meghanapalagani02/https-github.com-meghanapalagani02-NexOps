/** Clamp, interpolation, a 0 → 1 segment of time, and the eases the timeline uses */
export const cl = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** 0 before a, 1 after b, linear between */
export const seg = (a: number, b: number, t: number) => cl((t - a) / (b - a));
/** smootherstep in-out (clamped) */
export const ss = (t: number) => { t = cl(t); return t * t * t * (t * (t * 6 - 15) + 10); };
export const eo3 = (t: number) => 1 - Math.pow(1 - t, 3); // cubic out
export const TAU = Math.PI * 2;
