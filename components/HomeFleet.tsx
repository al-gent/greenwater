'use client'

import GfwAttribution from './GfwAttribution'
import { useEffect, useRef, useState } from 'react'
import { port, sea, transit } from '@/lib/fleet-colors.mjs'
import { fullWorld } from '@/lib/fleet-camera'
import type { createFleetMap } from '@/lib/fleet-map'
import FleetViewport from './FleetViewport'
import snapshot from '@/lib/home-fleet.json'

const prefix = `/fleet/${snapshot.last}`
const reliefUrl = '/fleet/relief-v3.webp'
const year = 365 * 1440
const opening = snapshot.initialDay * 1440
const calendar = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' })
const label = (minutes: number) => calendar.format(Date.parse(snapshot.start) + minutes * 60_000)

const mapKey = [
  { label: 'Port visit', color: port },
  { label: 'Loitering at sea', color: sea },
  { label: 'To or from port', color: transit, line: 'dashed' },
  { label: 'Between loitering events', color: sea, line: 'solid' },
]

export default function HomeFleet() {
  const figure = useRef<HTMLElement>(null)
  const fullscreenButton = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState(false)
  const poster = useRef<HTMLImageElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const date = useRef<HTMLTimeElement>(null)
  const [visible, setVisible] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [camera, setCamera] = useState(fullWorld)
  const [mapError, setMapError] = useState(false)
  const map = useRef<ReturnType<typeof createFleetMap> | null>(null)
  const requested = camera !== fullWorld
  const position = useRef(opening)

  useEffect(() => {
    const element = figure.current!
    const sync = () => {
      const active = document.fullscreenElement === element
      setExpanded(active)
      if (!active) fullscreenButton.current?.focus({ preventScroll: true })
    }
    element.addEventListener('fullscreenchange', sync)
    return () => element.removeEventListener('fullscreenchange', sync)
  }, [])

  useEffect(() => {
    if (!expanded) return
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || figure.current?.querySelector('dialog[open]')) return
      // Exiting the player must not also reset the map camera.
      event.stopPropagation()
      if (!document.fullscreenElement) {
        setExpanded(false)
        fullscreenButton.current?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('keydown', escape, true)
    return () => {
      document.body.style.overflow = overflow
      document.removeEventListener('keydown', escape, true)
    }
  }, [expanded])

  async function toggleFullscreen() {
    if (expanded) {
      if (document.fullscreenElement === figure.current) await document.exitFullscreen()
      else setExpanded(false)
      return
    }
    if (document.fullscreenEnabled && figure.current?.requestFullscreen) {
      try {
        await figure.current.requestFullscreen()
        return
      } catch { /* Fall back to filling the browser viewport. */ }
    }
    setExpanded(true)
  }

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    const preference = () => setPlaying(!reduced.matches && !connection?.saveData)
    preference()
    reduced.addEventListener('change', preference)
    let inView = false
    const visibility = () => setVisible(inView && !document.hidden)
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting
      visibility()
    })
    observer.observe(surface.current!)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      observer.disconnect()
      reduced.removeEventListener('change', preference)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])

  useEffect(() => {
    if (map.current || !visible || (!playing && !requested) || failed || ready) return
    const controller = new AbortController()
    const { signal } = controller
    const target = surface.current!
    let idle = 0
    async function prepare() {
      // Give the initial HTML and responsive poster priority over animation assets.
      await poster.current!.decode()
      if (signal.aborted) return
      if (!requested && window.requestIdleCallback) {
        await new Promise<void>(resolve => {
          idle = window.requestIdleCallback(() => resolve(), { timeout: 1800 })
        })
      }
      if (signal.aborted) return
      const relief = new Image()
      relief.src = reliefUrl
      const [renderer, data] = await Promise.all([
        import('@/lib/fleet-map'),
        fetch(`${prefix}-geo-v${snapshot.version}.gz`, { signal, priority: 'low' }).then(response => {
          if (!response.ok || !response.body) throw new Error('Fleet snapshot unavailable')
          return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
        }),
        relief.decode(),
      ])
      if (signal.aborted) return
      map.current = renderer.createFleetMap(target, data, relief, position.current,
        () => setReady(true),
        () => { setCamera(fullWorld); setMapError(true) })
    }
    prepare().catch(() => {
      if (!signal.aborted) setFailed(true)
    })
    return () => {
      controller.abort()
      if (idle) window.cancelIdleCallback(idle)
    }
  }, [visible, playing, requested, failed, ready])

  useEffect(() => () => {
    map.current?.dispose()
    map.current = null
  }, [])

  useEffect(() => {
    if (!ready) return
    if (camera !== fullWorld) setMapError(false)
    map.current?.move(camera)
  }, [camera, ready])

  useEffect(() => {
    if (!visible || !ready || !playing) return
    let last = 0
    let frame = 0
    function tick(now: number) {
      if (now - last >= 1000 / 24) {
        const elapsed = last ? Math.min(125, now - last) : 0
        last = now
        paint((position.current + elapsed * year / 36000) % year)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [visible, playing, ready])

  function paint(minutes: number) {
    map.current?.paint(minutes)
    const day = Math.floor(minutes / 1440)
    const previousDay = Math.floor(position.current / 1440)
    position.current = minutes
    if (previousDay === day) return
    date.current!.textContent = label(minutes)
  }

  return (
    <figure ref={figure} className={`min-w-0 text-gray-600 ${expanded
      ? 'fixed inset-0 z-[9999] flex flex-col items-center justify-center overflow-auto bg-teal-50 p-3 [&>*]:w-full [&>*]:max-w-[calc((100dvh-7rem)*16/9)] [&>*]:shrink-0'
      : 'lg:self-start'}`}>
      <div className={expanded ? 'relative' : 'relative -mx-2 sm:mx-0'}>
        <FleetViewport camera={camera} setCamera={setCamera} onTogglePlayback={() => setPlaying(value => !value)}>
          <picture>
            <source media="(max-width: 560px)" srcSet={`${prefix}-globe-v${snapshot.version}-560.webp`} />
            <img ref={poster} width="960" height="540" src={`${prefix}-globe-v${snapshot.version}-960.webp`} fetchPriority="high"
              className={`absolute inset-0 h-full w-full ${ready ? 'invisible' : ''}`} alt="" />
          </picture>
          <div ref={surface} className="absolute inset-0 isolate" />
          <time ref={date} className="absolute right-1 top-1 w-28 rounded-lg bg-white/95 py-2.5 text-center text-xs font-semibold uppercase tracking-wide text-navy tabular-nums shadow-sm">
            {label(opening)}
          </time>
        </FleetViewport>
        <button ref={fullscreenButton} type="button" onClick={toggleFullscreen}
          className="absolute bottom-1 right-1 inline-flex min-h-9 min-w-9 items-center justify-center gap-1.5 rounded-lg bg-white/95 px-2 text-xs font-semibold text-navy shadow-sm hover:bg-gray-100 focus-visible:ring-2 focus-visible:ring-teal">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor"
            strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={expanded ? 'M17 3l-5 5m0-5v5h5M3 17l5-5m0 5v-5H3' : 'M12 8l5-5m-5 0h5v5M8 12l-5 5m5 0H3v-5'} />
          </svg>
          <span className="sr-only sm:not-sr-only">{expanded ? 'Exit full screen' : 'Full screen'}</span>
        </button>
      </div>
      <figcaption className="text-[11px] sm:text-xs">
        <ul aria-label="Map key" className="my-2 grid grid-cols-[auto_auto] justify-center gap-x-5 gap-y-1.5 font-medium sm:flex sm:flex-wrap">
          {mapKey.map(({ label, color, line }) => (
            <li key={label} className="flex items-center gap-1.5">
              <svg aria-hidden="true" width="22" height="12" viewBox="0 0 22 12">
                {line ? (
                  <g>
                    <g strokeDasharray={line === 'dashed' ? '5 3' : undefined}>
                      <path d="M1 6h20" stroke="#102638" strokeOpacity=".55" strokeWidth="4" />
                      <path d="M1 6h20" stroke={color} strokeWidth="2.5" />
                    </g>
                    <circle cx="18" cy="6" r="3.5" fill={color} stroke="#102638" strokeOpacity=".5" />
                  </g>
                ) : <circle cx="11" cy="6" r="4.5" fill={color} stroke="#102638" strokeOpacity=".5" />}
              </svg>
              {label}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <span>{snapshot.vessels} research vessels · Estimated tracks</span>
          <GfwAttribution view="replay" />
        </div>
        {mapError && <p role="status">Could not load the terrain. Move the map to retry.</p>}
        {failed && <p role="status">Animation unavailable. Showing a still image.</p>}
      </figcaption>
    </figure>
  )
}
