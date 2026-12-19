import type { CSSProperties } from 'react'

// Rolling digits. Non-digit characters (.,°% etc.) stay static.
export default function Odometer({
  value,
  active = true,
  className = '',
}: {
  value: string | number
  active?: boolean
  className?: string
}) {
  const chars = String(value).split('')
  return (
    <span className={`odo ${className}`} aria-label={String(value)}>
      {chars.map((c, i) =>
        /\d/.test(c) ? (
          <span className="odo__col" key={i} aria-hidden>
            <span
              className="odo__reel"
              style={
                {
                  '--d': active ? +c : 0,
                  transitionDelay: `${i * 70}ms`,
                } as CSSProperties
              }
            >
              {'0123456789'.split('').map((n) => (
                <span key={n}>{n}</span>
              ))}
            </span>
          </span>
        ) : (
          <span className="odo__sep" key={i} aria-hidden>
            {c}
          </span>
        )
      )}
    </span>
  )
}
