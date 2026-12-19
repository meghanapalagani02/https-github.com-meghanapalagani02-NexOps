import { useEffect, useRef, type RefObject } from 'react'
import { onFrame } from '../../atlas/ticker'
import { createQuad, adaptiveScale } from '../../atlas/gl'
import { reducedMotion } from '../../atlas/hooks'
import { CAPTURE } from '../../atlas/env'
import { introValue } from '../../atlas/intro'

// A ray-traced black hole in one fragment shader, drawn as an engraving (verbatim from Umbra Star Atlas):
const FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uRes, uMouse, uPar;
uniform float uTime, uPhase, uDive, uEnergy, uLift, uZoom, uIntro;
out vec4 o;

const float RIN = 2.6;
const float ROUT = 12.0;
// the hand-coloured plate (vermilion) and the printing ink
const vec3 ACCENT = vec3(0.784, 0.196, 0.118);
const vec3 INK = vec3(0.0667, 0.0667, 0.0667);
const float LINES = 3.4;
float gSpark;

float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float h31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.07 + 3.1; a *= 0.5; } return s; }
float n2(vec2 x) { vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float fbm2(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * n2(p); p = p * 2.1 + 5.3; a *= 0.5; } return s; }

float hot(float x) {
  x = max(x, 0.0);
  if (x < 0.35) return mix(0.07, 0.4, x / 0.35);
  if (x < 0.75) return mix(0.4, 0.8, (x - 0.35) / 0.4);
  return mix(0.8, 1.0, min(1.0, (x - 0.75) / 0.5));
}

float hatch(float ph, float tone) {
  float w = fwidth(ph);
  float u = abs(fract(ph) - 0.5);
  float h = clamp(tone, 0.0, 1.0) * 0.5;
  float aa = max(w * 0.75, 0.02);
  float c = (1.0 - smoothstep(h - aa, h + aa, u)) * smoothstep(0.0, 0.08, tone);
  return mix(c, tone, smoothstep(0.3, 0.6, w));
}

float hatchSky(float ph, float tone) {
  float w = fwidth(ph);
  float u = abs(fract(ph) - 0.5);
  float h = clamp(tone, 0.0, 1.0) * 0.5;
  float aa = max(w * 0.75, 0.02);
  float c = (1.0 - smoothstep(h - aa, h + aa, u)) * smoothstep(0.0, 0.08, tone);
  return c * (1.0 - smoothstep(0.25, 0.5, w));
}

float beaming(vec3 q, vec3 v, float r) {
  vec3 vel = normalize(vec3(-q.z, 0.0, q.x));
  float beta = 0.55 * sqrt(RIN / r);
  float g = sqrt(1.0 - beta * beta) / (1.0 - beta * dot(vel, -v));
  return pow(g, 3.0);
}

vec3 disk(vec3 q, vec3 v, float heat) {
  float r = length(q.xz);
  if (r < RIN * 0.94 || r > ROUT) return vec3(0.0);
  float a = atan(q.z, q.x);
  float ang = a - uPhase * pow(r, -1.5) * 5.0;
  vec2 cs = vec2(cos(ang), sin(ang));
  float arcs = fbm(vec3(r * 3.4 - uPhase * 0.22, cs * 1.5));
  float fil = noise(vec3(r * 16.0 - uPhase * 0.6, cs * 2.4));
  float lanes = 0.55 + 0.45 * sin(r * 26.0 + arcs * 11.0);
  float dens = arcs * arcs * 2.6 * (0.5 + 0.5 * fil) * lanes;
  float prof = smoothstep(RIN * 0.94, RIN * 1.06, r) * pow(smoothstep(ROUT, RIN * 1.3, r), 1.5);
  dens = clamp(dens * prof, 0.0, 1.0);
  float T = pow(RIN / r, 1.15);
  float boost = beaming(q, v, r);
  vec2 cell = vec2(log(r) * 46.0 - uPhase * 1.5, ang * 34.0);
  float sp = h21(floor(cell));
  float spark = smoothstep(0.972, 1.0, sp) * smoothstep(0.38, 0.0, length(fract(cell) - 0.5)) * prof;
  float I = T * boost * (1.0 + uEnergy * 0.7 + heat * 1.4);
  float lum = hot(I * 0.85) * dens * I * 1.7;
  return vec3(lum, dens * 0.92, spark * boost * (0.9 + heat * 5.0 + uEnergy * 1.5));
}

float stars(vec3 d) {
  vec2 sp = vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0)));
  float c = 0.0;
  for (int i = 0; i < 2; i++) {
    float sc = i == 0 ? 170.0 : 430.0;
    vec2 g = sp * sc, id = floor(g), f = fract(g) - 0.5;
    float r = h21(id + float(i) * 31.7);
    if (r > 0.94) {
      vec2 off = (vec2(h21(id + 4.1), h21(id + 9.3)) - 0.5) * 0.5;
      float k = exp(-dot(f - off, f - off) * 90.0) * (r - 0.94) * 16.0;
      float tw = 0.9 + 0.1 * sin(uTime * (1.0 + r * 3.0) + r * 40.0);
      c = max(c, k * tw);
    }
  }
  return smoothstep(0.5, 0.66, c);
}

float ribbons(vec3 d) {
  vec2 s = vec2(atan(d.x, d.z), d.y);
  float w = fbm2(s * vec2(1.1, 1.6) + vec2(uTime * 0.012, -uTime * 0.008));
  float f = s.y * 1.9 - s.x * 0.85 + w * 1.7 + uTime * 0.01;
  float edge = pow(0.5 + 0.5 * sin(f * 7.5), 26.0);
  float body = pow(0.5 + 0.5 * sin(f * 7.5 - 0.35), 5.0);
  float mask = smoothstep(0.25, 0.75, fbm2(s * 2.3 + 11.0 + uTime * 0.01));
  float tone = (body * 0.16 + edge * 0.4) * mask;
  return hatchSky(f * 7.5 * 64.0 / 6.2831853, tone);
}

float dust(vec2 uv) {
  float c = 0.0;
  for (int i = 0; i < 3; i++) {
    float L = float(i);
    float sc = 7.0 + L * 6.0;
    vec2 q = uv * sc + uPar * (0.5 + L * 0.9) + vec2(uTime * 0.02 * (1.0 + L), -uTime * 0.012);
    vec2 id = floor(q), f = fract(q) - 0.5;
    float h = h21(id + L * 13.1);
    if (h > 0.93) {
      vec2 off = (vec2(h21(id + 1.7), h21(id + 5.3)) - 0.5) * 0.6;
      float size = (0.05 + 0.05 * (2.0 - L)) * 0.3;
      float k = smoothstep(size, size * 0.15, length(f - off));
      c = max(c, k * step(0.3, (h - 0.93) * 14.0 * (0.8 + 0.2 * sin(uTime * 1.3 + h * 60.0))));
    }
  }
  return c;
}

void main() {
  vec2 uv0 = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec2 uv = uv0;

  vec2 dm = uv - uMouse;
  float lm = length(dm);
  float heat = exp(-lm * lm * 26.0);
  uv -= dm * 0.05 * exp(-lm * lm * 70.0);
  uv *= mix(uZoom, 1.0, uDive) * mix(1.0, 3.6, uIntro);
  uv.y -= uLift * (1.0 - uDive) * (1.0 - uIntro);

  float e = uDive;
  vec3 P = vec3(-RIN * 1.3, 0.0, 0.0);
  float pitch = 0.15 + uPar.y * 0.04;
  float yaw = uPar.x * 0.1;
  vec3 ro0 = 24.0 * vec3(sin(yaw) * cos(pitch), sin(pitch), -cos(yaw) * cos(pitch));
  float k = pow(e, 1.35);
  vec3 ro = mix(ro0, P + normalize(ro0 - P) * 0.35, k);
  vec3 tgt = mix(vec3(0.0), P, smoothstep(0.0, 0.45, e));
  vec3 fw = normalize(tgt - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  float roll = -0.11 - e * 0.3;
  vec2 ruv = mat2(cos(roll), -sin(roll), sin(roll), cos(roll)) * uv;
  vec3 rd = normalize(fw * 1.6 + ruv.x * rt + ruv.y * up);

  float lightSum = 0.0, wsum = 0.0, rsum = 0.0, spark = 0.0;
  float T = 1.0, ring = 0.0, rmin = 1e3;
  bool captured = false;
  vec3 p = ro, v = rd;
  gSpark = 0.0;

  for (int i = 0; i < 160; i++) {
    float r = length(p);
    rmin = min(rmin, r);
    if (r < 1.0) { captured = true; break; }
    float dt = r < 12.0 ? clamp(0.05 * r, 0.012, 0.6) : 0.09 * r;
    vec3 hh = cross(p, v);
    vec3 nv = normalize(v - 1.5 * dot(hh, hh) * p / pow(r, 5.0) * dt);
    vec3 np = p + nv * dt;
    if (p.y * np.y < 0.0) {
      vec3 q = p + (np - p) * (p.y / (p.y - np.y));
      vec3 d = disk(q, nv, heat);
      float wl = T * d.x;
      lightSum += wl; wsum += wl; rsum += wl * length(q.xz);
      spark += T * d.z;
      T *= 1.0 - d.y;
      if (T < 0.01) break;
    }
    float rr = length(p.xz);
    if (rr > RIN * 0.9 && rr < ROUT) {
      float gl = exp(-abs(p.y) * 4.5) * pow(RIN / rr, 2.2) * smoothstep(RIN * 0.9, RIN * 1.2, rr);
      float gw = T * hot(0.55 + uEnergy * 0.3) * gl * dt * (0.05 + uEnergy * 0.05 + e * 0.6) * beaming(p, nv, rr);
      lightSum += gw; wsum += gw; rsum += gw * rr;
    }
    ring += exp(-pow((r - 1.52) * 7.0, 2.0)) * dt;
    p = np; v = nv;
    if (r > 40.0) break;
  }

  float L = lightSum * 0.62 * (1.0 + uEnergy * 0.5);
  float tone = clamp((L * (2.51 * L + 0.03)) / (L * (2.43 * L + 0.59) + 0.14), 0.0, 1.0);
  tone = clamp(tone * (1.0 + e * 0.7), 0.0, 1.0);
  float ph = (rsum / max(wsum, 1e-4)) * LINES - uPhase * 0.12;
  float ink = hatch(ph, tone);

  float shadow = captured ? 1.0 : 1.0 - smoothstep(1.0, 1.0 + max(fwidth(rmin), 0.004) * 1.5, rmin);
  ink = max(ink, shadow);

  if (!captured) {
    float bg = max(stars(v), ribbons(v));
    ink = max(ink, bg * smoothstep(0.35, 0.9, T));
  }
  ink = max(ink, dust(uv0) * (1.0 - e));

  float verm = smoothstep(0.5, 0.62, ring * (captured ? 0.3 : 1.0)) * 0.9;
  verm = max(verm, smoothstep(0.35, 0.8, spark) * (1.0 - shadow));
  verm *= 1.0 - shadow;

  float floodPaper = smoothstep(0.5, 0.9, e);
  float inkLeft = 1.0 - smoothstep(0.6, 0.88, e);
  vec3 col = mix(vec3(1.0), ACCENT, floodPaper);
  col = mix(col, INK, ink * inkLeft);
  col = mix(col, ACCENT, verm);
  o = vec4(col, 1.0);
}
`

export default function BlackHole({ diveRef }: { diveRef?: RefObject<number> }) {
  const host = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const el = host.current!, canvas = cv.current!
    const quad = createQuad(canvas, FRAG, [
      'uRes', 'uMouse', 'uPar', 'uTime', 'uPhase', 'uDive', 'uEnergy', 'uLift', 'uZoom', 'uIntro',
    ])
    if (!quad) {
      el.classList.add('bh--static')
      return
    }
    const still = reducedMotion()
    const small = window.innerWidth < 760
    const sc = adaptiveScale({
      base: small ? 0.75 : 0.95,
      min: 0.5,
      max: 1,
      budget: small ? 9e5 : 2.4e6,
    })
    let W = 0, H = 0
    const resize = () => {
      W = el.clientWidth
      H = el.clientHeight
      const [w, h] = sc.size(W, H, Math.min(2, window.devicePixelRatio || 1))
      quad.resize(w, h)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(el)

    const asp = () => (el.clientWidth || W) / Math.max(1, el.clientHeight || H)
    const zoom = () => Math.max(1, 0.95 / asp())
    const lift = () => (asp() < 0.8 ? 0.22 : 0.1)
    const m = { x: 9, y: 9, tx: 9, ty: 9, px: 0, py: 0, inside: false }
    const move = (e: PointerEvent) => {
      const b = el.getBoundingClientRect()
      m.tx = (e.clientX - b.left - b.width / 2) / b.height
      m.ty = (b.height / 2 - (e.clientY - b.top)) / b.height
      if (!m.inside) {
        m.x = m.tx
        m.y = m.ty
      }
      m.inside = true
    }
    const leave = () => {
      m.inside = false
    }
    window.addEventListener('pointermove', move)
    document.addEventListener('pointerleave', leave)

    let last = performance.now(),
      phase = 0,
      energy = 0,
      t = 0
    const off = onFrame((now) => {
      if (el.getBoundingClientRect().bottom < 0) {
        last = now
        return
      }
      const dtMs = Math.min(100, now - last)
      last = now
      const dt = dtMs / 1000
      if (!CAPTURE && sc.tick(dtMs)) resize()
      m.x += (m.tx - m.x) * 0.08
      m.y += (m.ty - m.y) * 0.08
      m.px += ((m.inside ? m.tx : 0) - m.px) * 0.04
      m.py += ((m.inside ? m.ty : 0) - m.py) * 0.04

      const d = Math.min(1, (diveRef?.current ?? 0) / 0.92)
      const e = d * d * (3 - 2 * d)
      const it = introValue(now)
      const dist = Math.hypot(m.x, m.y - lift() / zoom())
      const target =
        m.inside && e < 0.05 && it < 0.05
          ? Math.max(0, Math.min(1, (0.55 - dist) / 0.45)) ** 1.4
          : 0
      energy += (target + e * 0.6 - energy) * 0.045
      phase += dt * (still ? 0.08 : 0.32 + energy * 0.8 + e * 2.2)
      t += dt
      quad.draw({
        uRes: [canvas.width, canvas.height],
        uMouse: m.inside ? [m.x, m.y] : [9, 9],
        uPar: [m.px * 2, m.py * 2],
        uTime: t,
        uPhase: phase,
        uDive: e,
        uEnergy: energy,
        uLift: lift(),
        uZoom: zoom(),
        uIntro: it,
      })
    })
    return () => {
      off()
      ro.disconnect()
      window.removeEventListener('pointermove', move)
      document.removeEventListener('pointerleave', leave)
      quad.dispose()
    }
  }, [])

  return (
    <div className="bh" ref={host} aria-hidden>
      <canvas ref={cv} />
    </div>
  )
}
