import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

interface Stroke {
  color: string
  width: number
  points: [number, number][]
}

interface DrawingBoardProps {
  isHost: boolean
  remoteSvg: string | null
  disabled?: boolean
  onDraw: (svg: string) => void
  onClear: () => void
}

const VIEW_WIDTH = 800
const VIEW_HEIGHT = 520

const COLORS = [
  '#0f172a',
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#ffffff',
] as const

const BRUSH_SIZES = [3, 6, 12, 22] as const

function strokeToPathData(points: [number, number][]): string {
  if (points.length === 0) return ''
  if (points.length === 1) {
    const [x, y] = points[0]
    return `M ${x} ${y} L ${x + 0.1} ${y + 0.1}`
  }
  const [first, ...rest] = points
  return `M ${first[0]} ${first[1]} ` + rest.map(([x, y]) => `L ${x} ${y}`).join(' ')
}

function serializeStrokesToSvg(strokes: Stroke[]): string {
  const paths = strokes
    .map((s) => {
      const d = strokeToPathData(s.points)
      if (!d) return ''
      return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width}" stroke-linecap="round" stroke-linejoin="round"/>`
    })
    .filter(Boolean)
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}">${paths}</svg>`
}

const ALLOWED_SVG_TAGS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
])

const ALLOWED_SVG_ATTRS = new Set([
  'viewBox',
  'width',
  'height',
  'preserveAspectRatio',
  'd',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-opacity',
  'stroke-dasharray',
  'opacity',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'points',
  'transform',
])

function buildSafeSvgNode(rawSvg: string): SVGSVGElement | null {
  try {
    const parser = new DOMParser()
    const doc = parser.parseFromString(rawSvg, 'image/svg+xml')
    const root = doc.documentElement
    if (!root || root.localName !== 'svg') return null

    const cloneSafe = (el: Element): Element | null => {
      if (!ALLOWED_SVG_TAGS.has(el.localName)) return null
      const clean = document.createElementNS('http://www.w3.org/2000/svg', el.localName)
      for (const attr of Array.from(el.attributes)) {
        if (attr.name.toLowerCase().startsWith('on')) continue
        if (!ALLOWED_SVG_ATTRS.has(attr.name)) continue
        if (/(javascript:|data:|vbscript:|url\s*\()/i.test(attr.value)) continue
        clean.setAttribute(attr.name, attr.value)
      }
      for (const child of Array.from(el.children)) {
        const cleanChild = cloneSafe(child)
        if (cleanChild) clean.appendChild(cleanChild)
      }
      return clean
    }

    const sanitized = cloneSafe(root)
    if (!sanitized) return null
    sanitized.setAttribute('class', 'h-full w-full')
    return sanitized as SVGSVGElement
  } catch {
    return null
  }
}

export function DrawingBoard({
  isHost,
  remoteSvg,
  disabled = false,
  onDraw,
  onClear,
}: DrawingBoardProps) {
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [color, setColor] = useState<string>('#0f172a')
  const [brushSize, setBrushSize] = useState<number>(6)

  const strokesRef = useRef<Stroke[]>([])
  const isDrawingRef = useRef(false)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const viewerContainerRef = useRef<HTMLDivElement | null>(null)
  const lastEmitRef = useRef<number>(0)

  // Render sanitized remote SVG for players (or host reconnecting before drawing)
  useEffect(() => {
    if (isHost) return
    const container = viewerContainerRef.current
    if (!container) return
    container.innerHTML = ''
    if (!remoteSvg) return
    const safeNode = buildSafeSvgNode(remoteSvg)
    if (safeNode) {
      container.appendChild(safeNode)
    }
  }, [isHost, remoteSvg])

  const getSvgPoint = (e: ReactPointerEvent<SVGSVGElement>): [number, number] | null => {
    const el = svgRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return null
    const x = Math.round(((e.clientX - rect.left) / rect.width) * VIEW_WIDTH * 10) / 10
    const y = Math.round(((e.clientY - rect.top) / rect.height) * VIEW_HEIGHT * 10) / 10
    return [x, y]
  }

  const emitCurrentSvg = (force: boolean) => {
    const now = performance.now()
    if (!force && now - lastEmitRef.current < 50) return
    lastEmitRef.current = now
    onDraw(serializeStrokesToSvg(strokesRef.current))
  }

  const handlePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!isHost || disabled) return
    const pt = getSvgPoint(e)
    if (!pt) return
    e.currentTarget.setPointerCapture(e.pointerId)
    isDrawingRef.current = true
    const next: Stroke[] = [...strokesRef.current, { color, width: brushSize, points: [pt] }]
    strokesRef.current = next
    setStrokes(next)
    emitCurrentSvg(true)
  }

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!isHost || disabled || !isDrawingRef.current) return
    const pt = getSvgPoint(e)
    if (!pt) return
    const current = strokesRef.current
    if (current.length === 0) return
    const last = current[current.length - 1]
    const prevPt = last.points[last.points.length - 1]
    if (prevPt && Math.hypot(pt[0] - prevPt[0], pt[1] - prevPt[1]) < 1.5) return

    const updatedLast: Stroke = { ...last, points: [...last.points, pt] }
    const next = [...current.slice(0, -1), updatedLast]
    strokesRef.current = next
    setStrokes(next)
    emitCurrentSvg(false)
  }

  const handlePointerUp = () => {
    if (!isHost || !isDrawingRef.current) return
    isDrawingRef.current = false
    emitCurrentSvg(true)
  }

  const handleUndo = () => {
    if (!isHost || strokesRef.current.length === 0) return
    const next = strokesRef.current.slice(0, -1)
    strokesRef.current = next
    setStrokes(next)
    if (next.length === 0) {
      onClear()
    } else {
      onDraw(serializeStrokesToSvg(next))
    }
  }

  const handleClear = () => {
    if (!isHost) return
    strokesRef.current = []
    setStrokes([])
    onClear()
  }

  return (
    <div className="flex flex-col gap-3">
      {isHost && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/90 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                title={c === '#ffffff' ? 'Ластик' : c}
                className={`h-7 w-7 cursor-pointer rounded-full border-2 transition ${
                  color === c ? 'scale-110 border-indigo-400 ring-2 ring-indigo-400/40' : 'border-slate-600'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {BRUSH_SIZES.map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setBrushSize(sz)}
                className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition ${
                  brushSize === sz
                    ? 'border-indigo-400 bg-indigo-500/20 text-white'
                    : 'border-slate-700 bg-slate-800 text-slate-400 hover:bg-slate-700'
                }`}
                title={`Толщина ${sz}px`}
              >
                <span
                  className="rounded-full bg-current"
                  style={{ width: Math.min(sz, 16), height: Math.min(sz, 16) }}
                />
              </button>
            ))}

            <div className="mx-1 h-6 w-px bg-slate-700" />

            <button
              type="button"
              onClick={handleUndo}
              disabled={strokes.length === 0}
              className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Отменить
            </button>
            <button
              type="button"
              onClick={handleClear}
              className="cursor-pointer rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/25"
            >
              Очистить
            </button>
          </div>
        </div>
      )}

      <div className="relative aspect-[800/520] w-full overflow-hidden rounded-2xl border-2 border-slate-800 bg-white shadow-inner">
        {isHost ? (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`h-full w-full touch-none select-none ${
              disabled ? 'cursor-not-allowed opacity-75' : 'cursor-crosshair'
            }`}
          >
            {strokes.map((s, idx) => (
              <path
                key={idx}
                d={strokeToPathData(s.points)}
                fill="none"
                stroke={s.color}
                strokeWidth={s.width}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
          </svg>
        ) : (
          <div className="relative h-full w-full">
            <div ref={viewerContainerRef} className="h-full w-full" />
            {!remoteSvg && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm font-medium text-slate-400">
                Хост ещё ничего не нарисовал...
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
