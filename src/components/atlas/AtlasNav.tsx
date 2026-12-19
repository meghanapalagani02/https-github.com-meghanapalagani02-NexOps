import { useState, type MouseEvent } from 'react'
import { scrollToTarget } from '../../atlas/lenis'

export function LogoMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="logomark">
      <circle cx="12" cy="12" r="10.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12 1.5a10.5 10.5 0 0 1 0 21a6 10.5 0 0 0 0-21z" fill="currentColor" />
    </svg>
  )
}

const NAV_LINKS = [
  { label: 'Overview', href: '#overview' },
  { label: 'Deployments', href: '#deployments' },
  { label: 'Memory', href: '#memory' },
  { label: 'Incidents', href: '#incidents' },
  { label: 'Analyzer', href: '#analyzer' },
  { label: 'Agent', href: '#agent' },
  { label: 'Risk', href: '#risk' },
]

interface AtlasNavProps {
  onOpenCaseStudy: () => void
  onSignOut: () => void
  userEmail?: string | null
}

export default function AtlasNav({ onOpenCaseStudy, onSignOut, userEmail }: AtlasNavProps) {
  const [open, setOpen] = useState(false)

  const go = (e: MouseEvent, href: string) => {
    e.preventDefault()
    setOpen(false)
    scrollToTarget(href)
  }

  return (
    <header className={`nav ${open ? 'is-open' : ''}`}>
      <div className="nav__bar">
        <a href="#top" className="nav__logo" onClick={(e) => go(e, '#top')}>
          <LogoMark /> <span>NEXOPS</span>
        </a>
        <nav className="nav__links" aria-label="Primary navigation">
          {NAV_LINKS.map((l) => (
            <a key={l.href} href={l.href} onClick={(e) => go(e, l.href)}>
              {l.label}
            </a>
          ))}
        </nav>
        <button
          type="button"
          className="nav__cta"
          onClick={() => {
            setOpen(false)
            onOpenCaseStudy()
          }}
        >
          Case Study
        </button>
        <button
          type="button"
          className="nav__burger"
          aria-label="Menu"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <i />
          <i />
        </button>
      </div>
      <div className="nav__sheet">
        {NAV_LINKS.map((l) => (
          <a key={l.href} href={l.href} onClick={(e) => go(e, l.href)}>
            {l.label}
          </a>
        ))}
        <a href="#settings" onClick={(e) => go(e, '#settings')}>
          Settings
        </a>
        <button
          type="button"
          className="nav__sheet-btn"
          onClick={() => {
            setOpen(false)
            onOpenCaseStudy()
          }}
        >
          Case Study →
        </button>
        <button
          type="button"
          className="nav__sheet-btn nav__sheet-btn--muted"
          onClick={() => {
            setOpen(false)
            onSignOut()
          }}
        >
          Sign out {userEmail ? `(${userEmail})` : ''}
        </button>
      </div>
    </header>
  )
}
