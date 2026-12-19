/** The stage, the loop, the slab, the word's size and place, and the story's beats (stage px, seconds) */
export const W = 1920;
export const H = 1080;
/** The film loops every L seconds */
export const L = 14;
/** The glass slab: box, corner radius and the depth of its bottom edge */
export const SL = { x: 400, y: 296, w: 1120, h: 440, r: 48, d: 16 };
/** The story: slab in, engraving, cooled, the light sweep, the etch fading away, and the slab out again (so the loop is seamless: t = 14 looks like t = 0) */
export const T = { in0: 0, in1: 1.1, e0: 1.2, e1: 9.2, cool1: 10.0, sw0: 10.1, sw1: 11.5, er0: 12.3, er1: 13.5, out0: 13.5, out1: 14 };
/** The word: font size, centre x (a little right of the stage's centre, clear of the rail) and the slab's middle */
export const FS = 252;
export const WX = 960 + 28;
export const WY = SL.y + SL.h / 2;
/** Scan lines: every STEP px; the glyph mask is sampled every 2 px when finding the word's box */
export const STEP = 6;
/** The rail: its x and its number of ticks */
export const RX = SL.x + 64;
export const NT = 12;
/** The status line under the slab */
export const SY = SL.y + SL.h + SL.d + 64;
/** The canvas is drawn at the device's pixel ratio, 1 to 2 */
export const dpr = () => Math.max(1, Math.min(2, window.devicePixelRatio || 1));
