// One shared requestAnimationFrame loop for the whole site.
export type FrameFn = (t: number) => void
const subs = new Set<FrameFn>()
let running = false
function loop(t: number) {
  subs.forEach((f) => f(t))
  requestAnimationFrame(loop)
}
export function onFrame(fn: FrameFn): () => void {
  subs.add(fn)
  if (!running) {
    running = true
    requestAnimationFrame(loop)
  }
  return () => {
    subs.delete(fn)
  }
}
