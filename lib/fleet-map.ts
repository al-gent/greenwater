import { sea, transit } from './fleet-colors.mjs'
import { fullWorld, projection, type Camera } from './fleet-camera'
import { drawAtlas, loadAtlas } from './fleet-atlas'
import { connected, createReplay, decodeFleet, projectFleet, type Fleet } from './fleet-replay'

function layer(width: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.round(width * 9 / 16)
  canvas.className = 'absolute inset-0 h-full w-full'
  return canvas
}

// While dragging, batch the history into two paths. Rebuild the detailed
// cumulative layer once the camera settles, keeping the date independent.
function sketch(ctx: CanvasRenderingContext2D, ships: Fleet, camera: Camera, minutes: number) {
  const project = projection(camera)
  const paths = [new Path2D(), new Path2D()]
  ctx.scale(ctx.canvas.width / 1920, ctx.canvas.height / 1080)
  ctx.lineWidth = 2
  for (const events of ships) {
    let x = 0, y = 0
    for (let i = 0; i < events.length; i++) {
      const event = events[i]
      if (event[0] > minutes) break
      const prev = events[i - 1]
      const [nx, ny] = project(event[3], event[4])
      if (prev && connected(prev, event)) {
        const path = paths[prev[2] && event[2]]
        path.moveTo(x, y)
        for (let j = 5; j <= event.length; j += 2) {
          const [px, py] = j === event.length ? [nx, ny] : project(event[j], event[j + 1])
          if (Math.abs(x - px) < 960) path.lineTo(px, py)
          else path.moveTo(px, py)
          x = px
        }
      }
      x = nx
      y = ny
    }
  }
  ctx.strokeStyle = transit + '91'
  ctx.setLineDash([3, 3.6])
  ctx.stroke(paths[0])
  ctx.strokeStyle = sea + 'b8'
  ctx.setLineDash([])
  ctx.stroke(paths[1])
}

export function createFleetMap(target: HTMLElement, data: ArrayBuffer, relief: HTMLImageElement,
  start: number, onReady: () => void, onError: () => void) {
  const ships = decodeFleet(data)
  const width = () => Math.min(1440, Math.ceil(target.clientWidth * Math.min(2, window.devicePixelRatio)))
  let atlas: ImageData | undefined
  let loading = false
  let disposed = false
  let camera = fullWorld
  let time = start
  let draw: ReturnType<typeof createReplay> | undefined
  let frame = 0
  let timer = 0
  let first = true
  const previewBase = layer(1)
  const previewTracks = layer(1)

  function render(moving: boolean) {
    const size = moving ? Math.min(560, width()) : width()
    const base = moving ? previewBase : layer(size)
    const tracks = moving ? previewTracks : layer(size)
    if (moving) {
      base.width = tracks.width = size
      base.height = tracks.height = Math.round(size * 9 / 16)
    }
    tracks.classList.add('mix-blend-plus-lighter')
    if (camera === fullWorld) base.getContext('2d')!.drawImage(relief, 0, 0, size, base.height)
    else drawAtlas(base, atlas!, camera)
    if (moving) {
      sketch(tracks.getContext('2d')!, ships, camera, time)
      if (base.parentElement !== target) target.replaceChildren(base, tracks)
      return
    }
    const replay = createReplay(projectFleet(ships, projection(camera)), tracks, () => layer(1))
    const at = time
    function prime() {
      if (!replay(at, 4)) {
        frame = requestAnimationFrame(prime)
        return
      }
      draw = replay
      if (time !== at) replay(time)
      target.replaceChildren(base, tracks)
      if (first) { first = false; onReady() }
    }
    prime()
  }

  function refresh() {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    draw = undefined
    frame = requestAnimationFrame(() => {
      const moving = camera !== fullWorld
      if (moving && !atlas) return
      render(moving)
      if (moving) timer = window.setTimeout(() => render(false), 120)
    })
  }

  function move(next: Camera) {
    if (camera === next) return
    camera = next
    if (camera === fullWorld || atlas) refresh()
    else if (!loading) {
      loading = true
      loadAtlas().then(result => {
        if (disposed) return
        atlas = result
        if (camera !== fullWorld) refresh()
      }).catch(() => {
        loading = false
        if (!disposed) onError()
      })
    }
  }

  // Redraw at the new pixel density when the same player enters or leaves
  // fullscreen. Keep the current layers visible while history is rebuilt.
  let lastWidth = width()
  const resize = new ResizeObserver(() => {
    const size = width()
    if (!size || size === lastWidth) return
    lastWidth = size
    if (first || (camera !== fullWorld && !atlas)) return
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      cancelAnimationFrame(frame)
      render(false)
    }, 100)
  })
  resize.observe(target)
  render(false)
  return {
    move,
    paint(minutes: number) {
      time = minutes
      draw?.(time)
    },
    dispose() {
      disposed = true
      resize.disconnect()
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    },
  }
}
