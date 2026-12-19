import { moonPhase, moonPath } from '../../atlas/moon'

export default function MoonIcon({
  date,
  phase,
  size = 22,
}: {
  date?: Date
  phase?: number
  size?: number
}) {
  const p = typeof phase === 'number' ? Math.max(0.01, Math.min(0.99, phase)) : moonPhase(date || new Date())
  return (
    <svg className="moon" width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="10" className="moon__dark" />
      <path d={moonPath(p)} className="moon__lit" />
    </svg>
  )
}
