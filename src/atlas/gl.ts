// Minimal WebGL2 full-screen quad: one fragment shader, a few uniforms.
const VERT = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`

export type UniformValue = number | readonly [number, number] | readonly [number, number, number]
export interface Quad {
  gl: WebGL2RenderingContext
  resize(w: number, h: number): void
  draw(vals: Record<string, UniformValue>): void
  dispose(): void
}

export function createQuad(
  canvas: HTMLCanvasElement,
  frag: string,
  uniforms: string[]
): Quad | null {
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    premultipliedAlpha: false,
    powerPreference: 'high-performance',
  })
  if (!gl) return null
  const sh = (type: number, src: string): WebGLShader | null => {
    const s = gl.createShader(type)
    if (!s) return null
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(s))
      return null
    }
    return s
  }
  const vs = sh(gl.VERTEX_SHADER, VERT),
    fs = sh(gl.FRAGMENT_SHADER, frag)
  if (!vs || !fs) return null
  const prog = gl.createProgram()
  if (!prog) return null
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(prog))
    return null
  }
  gl.useProgram(prog)
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'p')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  const u: Record<string, WebGLUniformLocation | null> = {}
  uniforms.forEach((n) => {
    u[n] = gl.getUniformLocation(prog, n)
  })

  return {
    gl,
    resize(w: number, h: number) {
      canvas.width = w
      canvas.height = h
      gl.viewport(0, 0, w, h)
    },
    draw(vals: Record<string, UniformValue>) {
      for (const k in vals) {
        const v = vals[k],
          l = u[k]
        if (l == null) continue
        if (typeof v === 'number') gl.uniform1f(l, v)
        else if (v.length === 2) gl.uniform2f(l, v[0], v[1])
        else if (v.length === 3) gl.uniform3f(l, v[0], v[1], v[2])
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    dispose() {
      gl.deleteProgram(prog)
      gl.deleteBuffer(buf)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}

export interface AdaptiveScale {
  size(cssW: number, cssH: number, dpr: number): [number, number]
  tick(dtMs: number): boolean
}

export function adaptiveScale({
  base = 1,
  min = 0.45,
  max = 1,
  budget = 1.1e6,
}): AdaptiveScale {
  let scale = base,
    ema = 16
  return {
    size(cssW: number, cssH: number, dpr: number): [number, number] {
      const fit = Math.sqrt(budget / Math.max(1, cssW * dpr * cssH * dpr))
      const s = Math.min(max, fit, scale) * dpr
      return [Math.max(2, Math.round(cssW * s)), Math.max(2, Math.round(cssH * s))]
    },
    tick(dtMs: number) {
      ema += (dtMs - ema) * 0.05
      if (ema > 26 && scale > min) {
        scale = Math.max(min, scale - 0.1)
        ema = 18
        return true
      }
      if (ema < 13 && scale < max) {
        scale = Math.min(max, scale + 0.05)
        ema = 16
        return true
      }
      return false
    },
  }
}
