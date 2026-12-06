import { useEffect, useRef } from 'react'
import type { ObjectState } from '../types'

const TEXTURE_URL = 'https://i.postimg.cc/XYwvXN8D/img-4.png'
const DEPTH_URL = 'https://i.postimg.cc/2SHKQh2q/raw-4.webp'

const VERTEX_SHADER = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`

const FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D uTexture;
uniform sampler2D uDepthMap;
uniform vec2 uPointer;
uniform vec2 uResolution;
uniform float uProgress;
uniform float uTime;
uniform float uHasTextures;
uniform float uIntensity;
varying vec2 vUv;

float random(vec2 st) {
  return fract(sin(dot(st.xy, vec2(12.9898, 78.233))) * 43758.5453123);
}

float noise(vec2 st) {
  vec2 i = floor(st);
  vec2 f = fract(st);
  float a = random(i);
  float b = random(i + vec2(1.0, 0.0));
  float c = random(i + vec2(0.0, 1.0));
  float d = random(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  // Center square aspect-fitted UV for the 3D object
  vec2 centered = (vUv - 0.5) * vec2(max(aspect, 1.0), max(1.0 / aspect, 1.0));
  vec2 objUv = centered * 1.02 + 0.5;

  float inBounds = step(0.0, objUv.x) * step(objUv.x, 1.0) * step(0.0, objUv.y) * step(objUv.y, 1.0);
  vec2 clampedUv = clamp(objUv, 0.0, 1.0);

  vec3 color = vec3(0.0);

  if (uHasTextures > 0.5) {
    float depth = texture2D(uDepthMap, clampedUv).r;
    vec2 offset = depth * uPointer * 0.014;
    vec3 texColor = texture2D(uTexture, clamp(clampedUv + offset, 0.0, 1.0)).rgb;

    // Scanning line
    float scanLine = abs(clampedUv.y - uProgress);
    float scan = smoothstep(0.0, 0.05, scanLine);
    vec3 redOverlay = vec3(1.0, 0.08, 0.08) * (1.0 - scan) * 0.42 * uIntensity;

    // Dot grid flow
    vec2 grid = mod(clampedUv * 120.0, 2.0) - 1.0;
    float gridDist = length(grid);
    float dotMask = smoothstep(0.5, 0.49, gridDist);
    float flow = 1.0 - smoothstep(0.0, 0.025, abs(depth - uProgress));
    vec3 mask = vec3(dotMask * flow * 6.0 * uIntensity, 0.0, 0.0);

    color = (texColor + mask + redOverlay) * inBounds;
  } else {
    // Procedural fallback if external textures cannot be reached
    vec2 p = centered * 2.2 + uPointer * 0.08;
    float r = length(p);
    float angle = atan(p.y, p.x);
    float wave = sin(r * 18.0 - uTime * 1.6 + sin(angle * 3.0 + uTime * 0.7) * 2.5);
    float contour = smoothstep(0.15, 0.95, wave * 0.5 + 0.5) * smoothstep(1.15, 0.25, r);
    float scanBand = 1.0 - smoothstep(0.0, 0.06, abs((vUv.y) - uProgress));
    float dots = smoothstep(0.45, 0.4, length(mod(vUv * 90.0, 2.0) - 1.0));
    color = vec3(contour * 0.55) + vec3(1.0, 0.08, 0.08) * (scanBand * contour * 0.9 + dots * scanBand * 0.6) * uIntensity;
  }

  gl_FragColor = vec4(color, 1.0);
}
`

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

function loadTexture(gl: WebGLRenderingContext, url: string, onLoad: () => void): WebGLTexture | null {
  const tex = gl.createTexture()
  if (!tex) return null
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  // 1x1 black placeholder while loading
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]))

  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.onload = () => {
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
    onLoad()
  }
  img.src = url
  return tex
}

export function HeroObject({
  state,
  locked,
  reduceMotion = false,
  backdrop = false,
}: {
  state: ObjectState
  locked: boolean
  reduceMotion?: boolean
  /** A glass card covers most of the object: render cheaper (lower resolution and frame rate). */
  backdrop?: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stateRef = useRef<ObjectState>(state)
  const reduceMotionRef = useRef(reduceMotion)
  const scheduleRenderRef = useRef<(() => void) | null>(null)
  const backdropRef = useRef(backdrop)
  const resizeRef = useRef<(() => void) | null>(null)
  stateRef.current = state
  reduceMotionRef.current = reduceMotion
  backdropRef.current = backdrop

  useEffect(() => {
    scheduleRenderRef.current?.()
  }, [reduceMotion])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance' })
    if (!gl) return

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER)
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER)
    if (!vs || !fs) return

    const program = gl.createProgram()
    if (!program) return
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return

    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)

    const aPos = gl.getAttribLocation(program, 'aPosition')
    const uTexture = gl.getUniformLocation(program, 'uTexture')
    const uDepthMap = gl.getUniformLocation(program, 'uDepthMap')
    const uPointer = gl.getUniformLocation(program, 'uPointer')
    const uResolution = gl.getUniformLocation(program, 'uResolution')
    const uProgress = gl.getUniformLocation(program, 'uProgress')
    const uTime = gl.getUniformLocation(program, 'uTime')
    const uHasTextures = gl.getUniformLocation(program, 'uHasTextures')
    const uIntensity = gl.getUniformLocation(program, 'uIntensity')

    let loadedCount = 0
    const onTexLoad = () => {
      loadedCount += 1
      scheduleRenderRef.current?.()
    }
    const tex0 = loadTexture(gl, TEXTURE_URL, onTexLoad)
    const tex1 = loadTexture(gl, DEPTH_URL, onTexLoad)

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
    const onMove = (e: PointerEvent) => {
      pointer.tx = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1
      pointer.ty = -((e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1)
    }
    window.addEventListener('pointermove', onMove)

    const resize = () => {
      // One fixed size: changing it reallocates the WebGL drawing buffer (~30 ms), which used
      // to happen on every page switch. Behind the glass we save power with a lower frame rate.
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25)
      const w = canvas.clientWidth || window.innerWidth
      const h = canvas.clientHeight || window.innerHeight
      canvas.width = Math.floor(w * dpr)
      canvas.height = Math.floor(h * dpr)
      gl.viewport(0, 0, canvas.width, canvas.height)
      scheduleRenderRef.current?.()
    }
    resize()
    resizeRef.current = resize
    let resizeFrame = 0
    const onResize = () => {
      cancelAnimationFrame(resizeFrame)
      resizeFrame = requestAnimationFrame(resize)
    }
    window.addEventListener('resize', onResize)

    let raf = 0
    let lastFrameTime = 0
    const start = performance.now()
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    const render = (now: number) => {
      if (document.hidden) return
      const reducedMotion = motionQuery.matches || reduceMotionRef.current
      const fps = backdropRef.current ? 15 : 30
      if (!reducedMotion && now - lastFrameTime < 1000 / fps) {
        raf = requestAnimationFrame(render)
        return
      }
      if (reducedMotion && lastFrameTime > 0) return
      lastFrameTime = now
      const elapsed = (now - start) / 1000
      pointer.x += (pointer.tx - pointer.x) * 0.08
      pointer.y += (pointer.ty - pointer.y) * 0.08

      const curState = stateRef.current
      const speed = curState === 'thinking' ? 1.25 : curState === 'speaking' ? 0.95 : 0.5
      const intensity = curState === 'thinking' ? 1.5 : curState === 'speaking' ? 1.35 : 1.0

      gl.useProgram(program)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.enableVertexAttribArray(aPos)
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, tex0)
      gl.uniform1i(uTexture, 0)

      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, tex1)
      gl.uniform1i(uDepthMap, 1)

      gl.uniform2f(uPointer, pointer.x, pointer.y)
      gl.uniform2f(uResolution, canvas.width, canvas.height)
      gl.uniform1f(uProgress, Math.sin(elapsed * speed) * 0.5 + 0.5)
      gl.uniform1f(uTime, elapsed)
      gl.uniform1f(uHasTextures, loadedCount >= 2 ? 1.0 : 0.0)
      gl.uniform1f(uIntensity, intensity)

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      if (!reducedMotion) raf = requestAnimationFrame(render)
    }

    const scheduleRender = () => {
      cancelAnimationFrame(raf)
      lastFrameTime = 0
      raf = requestAnimationFrame(render)
    }
    scheduleRenderRef.current = scheduleRender
    const onVisibilityChange = () => {
      if (document.hidden) cancelAnimationFrame(raf)
      else scheduleRender()
    }
    const onMotionChange = () => scheduleRender()

    document.addEventListener('visibilitychange', onVisibilityChange)
    motionQuery.addEventListener('change', onMotionChange)
    raf = requestAnimationFrame(render)

    return () => {
      cancelAnimationFrame(raf)
      scheduleRenderRef.current = null
      resizeRef.current = null
      document.removeEventListener('visibilitychange', onVisibilityChange)
      motionQuery.removeEventListener('change', onMotionChange)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('resize', onResize)
      cancelAnimationFrame(resizeFrame)
      if (tex0) gl.deleteTexture(tex0)
      if (tex1) gl.deleteTexture(tex1)
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
    }
  }, [])

  return (
    <div
      className="hero-object"
      data-object-state={state}
      data-locked={String(locked)}
      data-backdrop={String(backdrop)}
      aria-hidden="true"
    >
      <div className="hero-parallax">
      <canvas ref={canvasRef} className="hero-canvas" />
      </div>
      <div className="hero-vignette" />
      <div className="hero-lock-glass" />
    </div>
  )
}
