/** Every colour the canvas draws, as the same strings the original sets. The ones with a changing alpha are functions of it. */
export const BG = "#060608";
export const BG_GLOW = "#111116";
/** Fonts as the canvas sets them */
export const SERIF = '"Instrument Serif",Georgia,serif';
export const MONO = '"Geist Mono",ui-monospace,Menlo,monospace';
/** The laser's light: on the surface behind the slab, inside the glass, on the rim */
export const SPILL = (a: number) => `rgba(120,130,255,${a})`;
export const SPILL_0 = "rgba(120,130,255,0)";
export const INNER = (a: number) => `rgba(150,160,255,${a})`;
export const INNER_MID = (a: number) => `rgba(110,120,240,${a})`;
export const CLEAR = "rgba(0,0,0,0)";
export const RIM_HOT = (a: number) => `rgba(170,180,255,${a})`;
export const RIM_HOT_0 = "rgba(170,180,255,0)";
/** The slab: bottom edge, face, sheen, bevel, rim */
export const EDGE_TOP = "rgba(160,165,190,.04)";
export const EDGE_BOTTOM = "rgba(170,175,200,.2)";
export const FACE_TOP = "#121218";
export const FACE_BOTTOM = "#0A0A0E";
export const SHEEN = "rgba(255,255,255,.045)";
export const WHITE_0 = "rgba(255,255,255,0)";
export const BEVEL_TOP = "rgba(255,255,255,.06)";
export const BEVEL_BOTTOM = "rgba(255,255,255,.04)";
export const RIM_TOP = "rgba(255,255,255,.2)";
export const RIM_MID = "rgba(255,255,255,.06)";
export const RIM_BOTTOM = "rgba(255,255,255,.1)";
export const SWEEP_GLASS = "rgba(255,255,255,.035)";
/** The etch: cooled frosted white, and the heat (blue → white as it gets hotter, h 0 … 1) */
export const ETCH = (a: number) => `rgba(226,228,240,${a})`;
export const HEAT = (r: number, g: number, h: number) => `rgba(${r},${g},255,${h})`;
export const MASK_0 = "rgba(0,0,0,0)";
export const MASK_1 = "rgba(0,0,0,1)";
/** The rail and the status text share the etch's white */
export const INK = ETCH;
export const INK_TEXT = "rgba(226,228,240,.62)";
export const RAIL_LINE = "rgba(226,228,240,.08)";
export const RAIL_DONE = "rgba(226,228,240,.55)";
export const MARKER = "#fff";
export const MARKER_GLOW = "rgba(160,170,255,.35)";
export const MARKER_GLOW_0 = "rgba(160,170,255,0)";
/** The head: streak, bloom, core, sparks, reticle */
export const STREAK_0 = "rgba(110,120,255,0)";
export const STREAK = (a: number) => `rgba(170,180,255,${a})`;
export const BLOOM_CORE = "rgba(200,205,255,.55)";
export const BLOOM_MID = "rgba(130,140,255,.18)";
export const CORE = "#fff";
export const SPARK = (a: number) => `rgba(220,225,255,${a})`;
export const RETICLE = "rgba(226,228,240,.6)";
/** The glyph mask is drawn in white */
export const MASK_INK = "#fff";
