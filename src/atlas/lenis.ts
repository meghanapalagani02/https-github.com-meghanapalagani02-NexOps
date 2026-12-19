import Lenis from 'lenis'
import { onFrame } from './ticker'

let lenis: Lenis | null = null

export function startLenis(): Lenis {
  if (lenis) return lenis
  lenis = new Lenis({ lerp: 0.09, smoothWheel: true })
  const l = lenis
  onFrame((t) => l.raf(t))
  return lenis
}

export function stopLenis() {
  if (lenis) {
    lenis.destroy()
    lenis = null
  }
}

export function scrollToTarget(target: string) {
  if (lenis) lenis.scrollTo(target, { offset: 0, duration: 1.25 })
  else document.querySelector(target)?.scrollIntoView({ behavior: 'smooth' })
}

export const getLenis = () => lenis
