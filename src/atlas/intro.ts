// Shared between intro and the black hole shader
export const intro: { done: boolean; start: number | null; duration: number } = {
  done: true,
  start: null,
  duration: 1400,
}

export function introValue(now: number): number {
  if (!intro.done) return 1
  if (intro.start == null) intro.start = now
  const x = Math.min(1, (now - intro.start) / intro.duration)
  return 1 - (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2)
}
