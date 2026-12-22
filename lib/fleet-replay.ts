import { port, sea, transit } from './fleet-colors.mjs'

// Times are minutes from the start of the snapshot. Each pair is longitude
// and latitude in storage, then a projected point in the 1920 × 1080 viewport.
export type Sighting = [start: number, end: number, atSea: number, x: number, y: number, ...via: number[]] & { breakBefore?: boolean }
export type Fleet = Sighting[][]
type Context = CanvasRenderingContext2D

// The high bit marks a leg that could not be routed. Preserve both observations.
export const routeBreak = 0x8000
const waypointCount = (flags: number) => (flags & ~routeBreak) >> 1

export function connected(a: Sighting, b: Sighting) {
  return !b.breakBefore && b[0] - a[1] <= 30 * 1440
}

// Group fields into columns so gzip sees runs of similar values. Each ship
// starts from zero. Uint16 arithmetic wraps negative coordinate deltas.
export function packFleet(words: Uint16Array) {
  const counts: number[] = [], times: number[] = [], durations: number[] = [], flags: number[] = []
  const xs: number[] = [], ys: number[] = [], viaXs: number[] = [], viaYs: number[] = []
  let i = 0
  while (i < words.length) {
    const count = words[i++]
    counts.push(count)
    let time = 0, x = 0, y = 0
    for (let j = 0; j < count; j++) {
      const start = words[i++], duration = words[i++], type = words[i++]
      const lon = words[i++], lat = words[i++]
      times.push(start - time)
      durations.push(duration)
      flags.push(type)
      xs.push(lon - x)
      ys.push(lat - y)
      for (let k = 0; k < waypointCount(type); k++) {
        viaXs.push(words[i] - x)
        viaYs.push(words[i + 1] - y)
        x = words[i++]
        y = words[i++]
      }
      time = start
      x = lon
      y = lat
    }
  }
  if (i !== words.length || counts.length > 65535) throw new Error('Invalid fleet snapshot')
  const data = new Uint16Array(words.length + 1)
  data[0] = counts.length
  let offset = 1
  for (const column of [counts, times, durations, flags, xs, ys, viaXs, viaYs]) {
    data.set(column, offset)
    offset += column.length
  }
  return data
}

export function decodeFleet(buffer: ArrayBuffer): Fleet {
  const data = new Uint16Array(buffer)
  const ships = data[0]
  if (!ships || ships >= data.length) throw new Error('Invalid fleet header')
  const first = 1 + ships
  const events = data.subarray(1, first).reduce((sum, count) => sum + count, 0)
  const firstVia = first + 5 * events
  const waypoints = (data.length - firstVia) / 2
  if (waypoints < 0 || !Number.isInteger(waypoints)) throw new Error('Invalid fleet columns')
  const fleet: Fleet = []
  let i = first, via = firstVia
  for (let ship = 1; ship <= ships; ship++) {
    const sightings: Sighting[] = []
    let time = 0, x = 0, y = 0
    for (let j = 0; j < data[ship]; j++, i++) {
      time += data[i] * 10
      const end = time + data[i + events] * 10
      const flags = data[i + 2 * events]
      const lon = (x + data[i + 3 * events]) & 65535
      const lat = (y + data[i + 4 * events]) & 65535
      const event: Sighting = [time, end, flags & 1, lon / 180 - 180, lat / 360 - 90]
      if (flags & routeBreak) event.breakBefore = true
      // Intermediate points follow the previous event in travel order.
      const stop = via + waypointCount(flags)
      if (stop > firstVia + waypoints) throw new Error('Missing fleet waypoint')
      for (; via < stop; via++) {
        x = (x + data[via]) & 65535
        y = (y + data[via + waypoints]) & 65535
        event.push(x / 180 - 180, y / 360 - 90)
      }
      x = lon
      y = lat
      sightings.push(event)
    }
    fleet.push(sightings)
  }
  if (via !== firstVia + waypoints) throw new Error('Unexpected fleet waypoint')
  return fleet
}

export function projectFleet(ships: Fleet, project: (lon: number, lat: number) => [number, number]): Fleet {
  return ships.map(ship => ship.map(event => {
    const [time, end, sea, lon, lat] = event
    const [x, y] = project(lon, lat)
    const projected: Sighting = [time, end, sea, x, y]
    if (event.breakBefore) projected.breakBefore = true
    for (let i = 5; i < event.length; i += 2) projected.push(...project(event[i], event[i + 1]))
    return projected
  }))
}

// Short coastal bends should take less time than a long open-water segment.
// Ignore projection seam jumps when measuring the path on screen.
function segmentLength(dx: number, dy: number) {
  return Math.abs(dx) > 960 ? 0 : Math.sqrt(dx * dx + dy * dy)
}

function stroke(ctx: Context, a: Sighting, b: Sighting, progress: number) {
  const atSea = a[2] && b[2]
  const steps = (b.length - 5) / 2 + 1
  let x = a[3], y = a[4]
  const partial = progress < 1 && steps > 1
  let remaining = 0
  if (partial) {
    for (let i = 5; i <= b.length; i += 2) {
      const j = i === b.length ? 3 : i
      remaining += segmentLength(b[j] - x, b[j + 1] - y)
      x = b[j]
      y = b[j + 1]
    }
    remaining *= progress
    x = a[3]
    y = a[4]
  }
  ctx.beginPath()
  ctx.moveTo(x, y)
  for (let i = 0; i < steps; i++) {
    const index = i === steps - 1 ? 3 : 5 + i * 2
    const dx = b[index] - x
    const length = partial ? segmentLength(dx, b[index + 1] - y) : 0
    const fraction = partial ? (length ? Math.min(1, remaining / length) : 1) : progress
    remaining -= length
    // A crossing of the map edge should never leave a line across the world.
    if (Math.abs(dx) > 960) {
      if (fraction >= .5) { x = b[index]; y = b[index + 1] }
      ctx.moveTo(x, y)
    } else {
      x += dx * fraction
      y += (b[index + 1] - y) * fraction
      ctx.lineTo(x, y)
    }
    if (fraction < 1) break
  }
  ctx.strokeStyle = atSea ? sea + 'b8' : transit + '99'
  if (!atSea) ctx.setLineDash([3, 3.6])
  ctx.stroke()
  if (!atSea) ctx.setLineDash([])
  return [x, y]
}

export function createReplay(fleet: Fleet, canvas: HTMLCanvasElement, makeCanvas: () => HTMLCanvasElement) {
  const history = makeCanvas()
  history.width = canvas.width
  history.height = canvas.height
  const ink = history.getContext('2d')!
  const live = canvas.getContext('2d')!
  for (const ctx of [ink, live]) {
    ctx.scale(canvas.width / 1920, canvas.height / 1080)
    ctx.lineWidth = 1.6
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
  }

  // Stamp cached glows instead of blurring hundreds of individual paths per frame.
  const lights = [port, sea, transit].map(color => {
    const tile = makeCanvas()
    tile.width = tile.height = 48
    const ctx = tile.getContext('2d')!
    const glow = ctx.createRadialGradient(24, 24, 0, 24, 24, 24)
    glow.addColorStop(0, '#ffffff')
    glow.addColorStop(.1, color)
    glow.addColorStop(.22, color)
    glow.addColorStop(.42, color + '4d')
    glow.addColorStop(1, color + '00')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, 48, 48)
    return tile
  })
  function point(ctx: Context, kind: number, x: number, y: number, radius: number, opacity: number) {
    ctx.globalAlpha = opacity
    ctx.drawImage(lights[kind], x - radius, y - radius, radius * 2, radius * 2)
    ctx.globalAlpha = 1
  }

  const next = fleet.map(() => 0)
  let previous = -1
  let ship = 0
  return function draw(time: number, budgetMs = Infinity) {
    if (time < previous) {
      ink.clearRect(0, 0, 1920, 1080)
      next.fill(0)
    }
    // If a seek was interrupted, also advance ships already visited at the old time.
    if (time !== previous) ship = 0
    previous = time
    // Spread initial playback and large jumps over several frames.
    const deadline = performance.now() + budgetMs
    for (; ship < fleet.length; ship++) {
      const events = fleet[ship]
      while (next[ship] < events.length && events[next[ship]][0] <= time) {
        const index = next[ship]++
        const a = events[index - 1], b = events[index]
        if (a && connected(a, b)) stroke(ink, a, b, 1)
        point(ink, b[2], b[3], b[4], 5, .32)
      }
      if (performance.now() >= deadline) { ship++; return false }
    }
    ship = 0
    live.clearRect(0, 0, 1920, 1080)
    live.drawImage(history, 0, 0, 1920, 1080)
    for (let i = 0; i < fleet.length; i++) {
      const a = fleet[i][next[i] - 1], b = fleet[i][next[i]]
      if (!a) continue
      if (b && time > a[1] && connected(a, b)) {
        const position = stroke(live, a, b, (time - a[1]) / (b[0] - a[1]))
        point(live, a[2] && b[2] ? 1 : 2, position[0], position[1], 15, 1)
      } else {
        const age = Math.max(0, time - a[1]) / 1440
        point(live, a[2], a[3], a[4], 14, .18 + .82 * Math.exp(-age / 5))
      }
      const pulse = (time - a[0]) / (3 * 1440)
      if (pulse < 1) {
        live.beginPath()
        live.arc(a[3], a[4], 3 + 12 * pulse, 0, Math.PI * 2)
        live.strokeStyle = a[2] ? sea : port
        live.globalAlpha = .45 * (1 - pulse) ** 2
        live.stroke()
        live.globalAlpha = 1
      }
    }
    return true
  }
}
