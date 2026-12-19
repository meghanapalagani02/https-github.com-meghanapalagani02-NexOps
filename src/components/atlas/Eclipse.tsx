import { useEffect, useRef, type RefObject } from 'react'
import { onFrame } from '../../atlas/ticker'
import { createQuad, adaptiveScale } from '../../atlas/gl'
import { reducedMotion } from '../../atlas/hooks'
import { CAPTURE } from '../../atlas/env'

// Solar eclipse in one fragment shader (verbatim from Umbra Star Atlas):
const FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uRes, uMoon, uMouse;
uniform float uTime, uFrac, uR;
out vec4 o;

const vec3 ACCENT = vec3(0.784, 0.196, 0.118);
const vec3 INK = vec3(0.0667, 0.0667, 0.0667);

float h11(float n) { return fract(sin(n) * 43758.5453); }
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h11(i), h11(i + 1.0), f); }
float n2(vec2 x) { vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n2(p); p = p * 2.02 + 7.1; a *= 0.5; } return s; }

float hatch(float ph, float tone) {
  float w = fwidth(ph);
  float u = abs(fract(ph) - 0.5);
  float h = clamp(tone, 0.0, 1.0) * 0.5;
  float aa = max(w * 0.75, 0.02);
  float c = (1.0 - smoothstep(h - aa, h + aa, u)) * smoothstep(0.0, 0.08, tone);
  return mix(c, tone, smoothstep(0.3, 0.6, w));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec2 p = (uv - vec2(0.0, 0.09)) / uR;
  float d = length(p);
  float a = atan(p.y, p.x);
  float turn = a / 6.2831853;

  vec2 mp = p - uMoon;
  float ma = atan(mp.y, mp.x);
  float mr = 1.028 + (n1(ma * 9.0) - 0.5) * 0.012 + (n1(ma * 41.0) - 0.5) * 0.006;
  float ml = length(mp);
  float inMoon = smoothstep(mr + 0.004, mr - 0.004, ml);
  float clearMoon = smoothstep(mr + 0.05, mr + 0.03, ml);

  float mu = sqrt(max(0.0, 1.0 - d * d));
  float gran = 0.85 + 0.3 * fbm(p * 18.0 + uTime * 0.05);
  float sunTone = (0.1 + 0.8 * pow(1.0 - mu, 0.85)) * gran;
  float fw = fwidth(d);
  float sunIn = 1.0 - smoothstep(1.0 - fw, 1.0 + fw, d);
  float sunInk = hatch(turn * 110.0, sunTone) * sunIn;
  sunInk *= smoothstep(0.16, 0.3, d);
  sunInk = max(sunInk, 0.9 * (1.0 - smoothstep(0.6 * fw, 1.6 * fw, abs(d - 1.0))));

  float rim = max(0.0, d - 1.0);
  float chromo = exp(-rim * 70.0) * step(0.999, d);
  float prom = smoothstep(0.62, 0.85, fbm(vec2(a * 6.0, rim * 18.0 - uTime * 0.08))) * exp(-rim * 14.0) * step(1.0, d);
  float vermilion = max(smoothstep(0.25, 0.5, chromo), smoothstep(0.3, 0.42, prom)) * smoothstep(0.7, 0.25, uFrac);

  float rays = fbm(vec2(a * 5.0, 0.6) + vec2(0.0, uTime * 0.02));
  float fine = fbm(vec2(a * 22.0, log(max(d, 1.0)) * 1.5 - uTime * 0.03));
  float eq = 0.55 + 0.45 * abs(cos(a));
  float corona = pow(max(d, 1.0), -3.2) * (0.35 + 1.3 * rays * rays) * (0.7 + 0.6 * fine) * eq * step(1.0, d);
  corona += pow(max(d, 1.0), -7.0) * 0.8 * step(1.0, d);

  float expo = 1.0 / (0.12 + uFrac * 2.6);
  float cTone = (1.0 - exp(-corona * 1.1 * expo * 0.2)) * smoothstep(3.4, 1.5, d);
  float ph1 = turn * 150.0, ph2 = turn * 96.0 + 0.5;
  float cInk = max(hatch(ph1, cTone * (0.45 + 1.0 * h11(floor(ph1) * 7.31))),
                   hatch(ph2, cTone * (0.2 + 0.9 * h11(floor(ph2) * 3.17 + 5.0))));
  cInk *= step(1.0, d);

  float ink = max(sunInk, cInk) * (1.0 - clearMoon);
  ink = max(ink, inMoon);

  vec2 dir = length(uMoon) > 0.0001 ? -normalize(uMoon) : vec2(1.0, 0.0);
  vec2 bead = dir * 1.0;
  float near = smoothstep(0.08, 0.0, uFrac) * step(0.0001, uFrac);
  vec2 bq = p - bead;
  float bd = length(bq);
  float spike = smoothstep(0.012, 0.0, abs(bq.x)) * exp(-abs(bq.y) * 4.0) + smoothstep(0.012, 0.0, abs(bq.y)) * exp(-abs(bq.x) * 4.0);
  ink = max(ink, spike * near * (1.0 - inMoon) * 0.9);
  vermilion = max(vermilion, near * smoothstep(0.075, 0.05, bd));
  vermilion *= 1.0 - inMoon;

  float md = length(uv - uMouse);
  float rf = fwidth(md);
  ink = max(ink, 0.55 * (1.0 - smoothstep(0.5 * rf, 1.5 * rf, abs(md - 0.03))));

  vec3 col = mix(vec3(1.0), INK, clamp(ink, 0.0, 1.0));
  col = mix(col, ACCENT, clamp(vermilion, 0.0, 1.0));
  o = vec4(col, 1.0);
}
`

function visible(dd: number, R = 1.028): number {
  const r = 1
  if (dd >= r + R) return 1
  if (dd <= R - r) return 0
  const a1 = Math.acos((dd * dd + r * r - R * R) / (2 * dd * r))
  const a2 = Math.acos((dd * dd + R * R - r * r) / (2 * dd * R))
  const over =
    r * r * a1 +
    R * R * a2 -
    0.5 * Math.sqrt((-dd + r + R) * (dd + r - R) * (dd - r + R) * (dd + r + R))
  return Math.max(0, 1 - over / Math.PI)
}

export default function Eclipse({ tRef }: { tRef?: RefObject<number> }) {
  const host = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = host.current!,
      canvas = cv.current!
    const quad = createQuad(canvas, FRAG, ['uRes', 'uMoon', 'uMouse', 'uTime', 'uFrac', 'uR'])
    if (!quad) {
      el.classList.add('ecl--static')
      return
    }
    const still = reducedMotion()
    const sc = adaptiveScale({ base: 0.7, min: 0.35, max: 0.9, budget: 9e5 })
    let W = 0,
      H = 0
    const resize = () => {
      W = el.clientWidth
      H = el.clientHeight
      const [w, h] = sc.size(W, H, Math.min(2, window.devicePixelRatio || 1))
      quad.resize(w, h)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    const m = { x: 9, y: 9 }
    const move = (e: PointerEvent) => {
      const b = el.getBoundingClientRect()
      m.x = (e.clientX - b.left - b.width / 2) / b.height
      m.y = (b.height / 2 - (e.clientY - b.top)) / b.height
    }
    window.addEventListener('pointermove', move)
    let last = performance.now(),
      time = 0,
      t = 0
    const off = onFrame((now) => {
      const r = el.getBoundingClientRect()
      if (r.bottom < 0 || r.top > window.innerHeight) {
        last = now
        return
      }
      const dtMs = Math.min(100, now - last)
      last = now
      if (!CAPTURE && sc.tick(dtMs)) resize()
      time += still ? 0 : dtMs / 1000
      t += ((tRef?.current ?? 0) - t) * 0.12
      const k = 1 - t
      const mx = k * 2.35,
        my = k * 0.45
      const frac = visible(Math.hypot(mx, my))
      const R = W / H < 0.8 ? 0.13 : 0.16
      quad.draw({
        uRes: [canvas.width, canvas.height],
        uMoon: [mx, my],
        uMouse: [m.x, m.y],
        uTime: time,
        uFrac: frac,
        uR: R,
      })
    })
    return () => {
      off()
      ro.disconnect()
      window.removeEventListener('pointermove', move)
      quad.dispose()
    }
  }, [])
  return (
    <div className="ecl" ref={host} aria-hidden>
      <canvas ref={cv} />
    </div>
  )
}
