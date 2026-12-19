// Simple synodic-month model / phase icon math
const SYN = 29.530588853
const REF = Date.UTC(2000, 0, 6, 18, 14) / 864e5

export function moonAge(date: Date): number {
  const d = date.getTime() / 864e5 - REF
  return ((d % SYN) + SYN) % SYN
}
export function moonPhase(date: Date): number {
  return moonAge(date) / SYN
}
export function illumination(date: Date): number {
  return (1 - Math.cos(moonPhase(date) * 2 * Math.PI)) / 2
}
// SVG path of the lit part of the moon (p = 0..1)
export function moonPath(p: number, cx = 12, cy = 12, r = 10): string {
  const k = Math.cos(2 * Math.PI * p)
  const rx = Math.max(0.001, r * Math.abs(k))
  if (p < 0.5)
    return `M${cx} ${cy - r}A${r} ${r} 0 0 1 ${cx} ${cy + r}A${rx} ${r} 0 0 ${k > 0 ? 0 : 1} ${cx} ${cy - r}Z`
  return `M${cx} ${cy - r}A${r} ${r} 0 0 0 ${cx} ${cy + r}A${rx} ${r} 0 0 ${k > 0 ? 1 : 0} ${cx} ${cy - r}Z`
}
