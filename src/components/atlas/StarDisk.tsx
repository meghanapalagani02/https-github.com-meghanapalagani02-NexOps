import { useMemo } from 'react'
import { rng } from '../../atlas/rng'

// A star chart pressed like a record. Same seed → same constellation.
interface Star {
  x: number
  y: number
  s: number
}

export default function StarDisk({ seed = 1, name = '' }: { seed?: number; name?: string }) {
  const { stars, lines } = useMemo(() => {
    const r = rng(seed)
    const stars: Star[] = []
    while (stars.length < 220) {
      const a = r() * Math.PI * 2,
        d = 44 + Math.sqrt(r()) * 146
      stars.push({
        x: 200 + Math.cos(a) * d,
        y: 200 + Math.sin(a) * d,
        s: Math.pow(r(), 5) * 2.6 + 0.4,
      })
    }
    const bright = stars.filter((s) => s.s > 1.1)
    const lines: string[] = []
    for (let c = 0; c < 6 && bright.length; c++) {
      let cur = bright.splice(Math.floor(r() * bright.length), 1)[0]
      const pts = [cur]
      for (let k = 0; k < 3 + Math.floor(r() * 3); k++) {
        let best = -1,
          bd = 1e9
        bright.forEach((b, j) => {
          const d = Math.hypot(b.x - cur.x, b.y - cur.y)
          if (d < bd && d < 90) {
            bd = d
            best = j
          }
        })
        if (best < 0) break
        cur = bright.splice(best, 1)[0]
        pts.push(cur)
      }
      if (pts.length > 1)
        lines.push(pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '))
    }
    return { stars, lines }
  }, [seed])
  const id = `disk-${seed}`
  const label = name.toUpperCase().slice(0, 14)
  return (
    <svg className="disk" viewBox="0 0 400 400" aria-hidden>
      <defs>
        <path id={`${id}-p`} d="M200,200 m-30,0 a30,30 0 1,1 60,0 a30,30 0 1,1 -60,0" />
      </defs>
      <circle cx="200" cy="200" r="198" className="disk__plate" />
      {Array.from({ length: 22 }, (_, i) => (
        <circle key={i} cx="200" cy="200" r={50 + i * 6.8} className="disk__groove" />
      ))}
      <circle cx="200" cy="200" r="120" className="disk__ring" />
      {lines.map((l, i) => (
        <polyline key={i} points={l} className="disk__line" />
      ))}
      {stars.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={s.s} className="disk__star" />
      ))}
      <circle cx="200" cy="200" r="42" className="disk__label" />
      <text className="disk__text">
        <textPath href={`#${id}-p`} startOffset="0">{`${label} · ${label} · `}</textPath>
      </text>
      <circle cx="200" cy="200" r="4" className="disk__hole" />
    </svg>
  )
}
