'use client'

import { useEffect, useRef, type ReactNode, type Dispatch, type SetStateAction } from 'react'
import { fullWorld, maxZoom, moveCamera, locationAt, type Camera, type Point } from '@/lib/fleet-camera'

type Pointer = { clientX: number, clientY: number }
function relative(rect: DOMRect, a: Pointer, b = a) {
  return {
    x: ((a.clientX + b.clientX) / 2 - rect.left) / rect.width,
    y: ((a.clientY + b.clientY) / 2 - rect.top) / rect.height,
  }
}
function distance(a: Pointer, b?: Pointer) {
  return b ? Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) : 1
}

const control = 'grid size-9 place-items-center text-navy hover:bg-gray-100 disabled:opacity-40'

export default function FleetViewport({ children, camera, setCamera, onTogglePlayback }: {
  children: ReactNode
  onTogglePlayback: () => void
  camera: Camera
  setCamera: Dispatch<SetStateAction<Camera>>
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Pointer>())
  const gesture = useRef<{ camera: Camera, start: Point, distance: number } | null>(null)
  const { scale } = camera
  const reset = scale === 1 && camera.lon === fullWorld.lon && camera.lat === 0
  const zoom = (factor: number) => setCamera(current => moveCamera(current, factor))

  useEffect(() => {
    const element = viewport.current!
    function wheel(event: WheelEvent) {
      // Two-finger horizontal scroll rotates the map without trapping page scroll.
      const horizontal = event.shiftKey ? event.deltaY : event.deltaX
      if (!event.ctrlKey && horizontal && (event.shiftKey || Math.abs(horizontal) > Math.abs(event.deltaY))) {
        event.preventDefault()
        const dx = horizontal * (event.deltaMode === 0 ? 1 : 16) / element.clientWidth
        setCamera(current => moveCamera(current, 1, undefined, { x: .5 - dx, y: .5 }))
        return
      }
      if (!event.ctrlKey && !element.parentElement?.contains(document.activeElement)) return
      event.preventDefault()
      const anchor = relative(element.getBoundingClientRect(), event)
      const delta = event.deltaY * (event.deltaMode === 0 ? 1 : 16)
      const factor = Math.exp(-Math.max(-200, Math.min(200, delta)) * (event.ctrlKey ? .01 : .003))
      setCamera(current => moveCamera(current, factor, anchor))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [setCamera])

  return (
    <div className="relative aspect-video" onKeyDown={event => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      switch (event.key) {
        case '+': case '=': zoom(1.5); break
        case '-': zoom(1 / 1.5); break
        case 'Home': setCamera(fullWorld); break
        case 'Escape': setCamera(fullWorld); (event.target as HTMLElement).blur(); break
        case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': {
          const dx = event.key === 'ArrowLeft' ? .12 : event.key === 'ArrowRight' ? -.12 : 0
          const dy = event.key === 'ArrowUp' ? .12 : event.key === 'ArrowDown' ? -.12 : 0
          setCamera(current => moveCamera(current, 1, undefined, { x: .5 + dx, y: .5 + dy }))
          break
        }
        default: return
      }
      event.preventDefault()
    }}>
      <div ref={viewport} tabIndex={0} role="group" aria-label="Research vessel map"
        aria-describedby="fleet-navigation" aria-keyshortcuts="Space"
        onKeyDown={event => {
          if (event.key !== ' ') return
          event.preventDefault()
          if (!event.repeat) onTogglePlayback()
        }}
        title="Drag or scroll sideways to move the map. Double-click to zoom."
        className="absolute inset-0 cursor-grab touch-none select-none overflow-hidden rounded-xl active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-teal"
        onDoubleClick={event => {
          const anchor = relative(event.currentTarget.getBoundingClientRect(), event)
          const factor = event.shiftKey ? .5 : 2
          setCamera(current => ({
            ...locationAt(current, anchor),
            scale: Math.max(1, Math.min(maxZoom, current.scale * factor)),
          }))
        }}
        onPointerDown={event => {
          if (event.button !== 0 || pointers.current.size >= 2) return
          if (event.pointerType === 'mouse') event.currentTarget.focus({ preventScroll: true })
          event.currentTarget.setPointerCapture(event.pointerId)
          pointers.current.set(event.pointerId, event.nativeEvent)
          gesture.current = null
        }}
        onLostPointerCapture={event => {
          pointers.current.delete(event.pointerId)
          gesture.current = null
        }}
        onPointerMove={event => {
          const active = pointers.current
          if (!active.has(event.pointerId)) return
          const [a, b] = active.values()
          active.set(event.pointerId, event.nativeEvent)
          const [c, d] = active.values()
          const rect = event.currentTarget.getBoundingClientRect()
          // Measure from the original grab, including when it started on the
          // opposite side of the planet. Small incremental rotations drift.
          gesture.current ??= { camera, start: relative(rect, a, b), distance: distance(a, b) }
          const origin = gesture.current
          const to = relative(rect, c, d)
          setCamera(moveCamera(origin.camera, distance(c, d) / origin.distance, origin.start, to))
        }}>
        <div className="pointer-events-none absolute inset-0">
          {children}
        </div>
      </div>
      <span id="fleet-navigation" className="sr-only">Use plus and minus to zoom, arrow keys to pan, Home to reset, and Space to pause or resume playback.</span>
      <div className="absolute left-1 top-1 flex overflow-hidden rounded-lg bg-white text-xl shadow-sm">
        <button type="button" className={control} aria-label="Zoom in" title="Zoom in"
          disabled={scale === maxZoom} onClick={() => zoom(1.5)}>+</button>
        <button type="button" className={control} aria-label="Zoom out" title="Zoom out"
          disabled={scale === 1} onClick={() => zoom(1 / 1.5)}>−</button>
        {!reset && <button type="button" className={control} aria-label="Reset map view" title="Reset map view"
          onClick={() => { setCamera(fullWorld); viewport.current?.focus({ preventScroll: true }) }}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M1.5 6V1.5H6m4 0h4.5V6m0 4v4.5H10m-4 0H1.5V10" />
          </svg>
        </button>}
      </div>
    </div>
  )
}
