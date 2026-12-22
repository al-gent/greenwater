// Offline only. The browser receives just the bends in each estimated track.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { geoDistance, geoInterpolate } from 'd3-geo'
import FlatQueue from 'flatqueue'

const land = gunzipSync(readFileSync(new URL('fleet-land.gz', import.meta.url)))
const scale = 20
const width = 360 * scale, height = 180 * scale
if (land.length !== width * height) throw new Error('Unexpected fleet land grid dimensions')
const rad = Math.PI / (180 * scale)
const wrap = x => (x + width) % width
const row = id => Math.floor(id / width)
const cell = ([lon, lat]) => wrap(Math.floor((lon + 180) * scale)) +
  Math.min(height - 1, Math.floor((90 - lat) * scale)) * width
const center = id => [(id % width + .5) / scale - 180, 90 - (row(id) + .5) / scale]
const cos = Float64Array.from({ length: height }, (_, i) => Math.sin((i + .5) * rad))
const sin = Float64Array.from({ length: height }, (_, i) => Math.cos((i + .5) * rad))
const cosDelta = Float64Array.from({ length: width }, (_, i) => Math.cos(i * rad))

// Harbor coordinates are often on a pier or a shoreline pixel. Allow a short
// approach to the closest water cell without changing the recorded position.
function waterCell(point) {
  const id = cell(point)
  if (!land[id]) return id
  const y = row(id)
  let nearest = null, distance = 1.8 * rad
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -5; dx <= 5; dx++) {
      const next = (y + dy) * width + wrap(id % width + dx)
      if (land[next] !== 0) continue
      const d = geoDistance(point, center(next))
      if (d < distance) { distance = d; nearest = next }
    }
  }
  return nearest
}

// Test the same short chords we send to the renderer, including the seam.
export function clearWater(a, b) {
  let dx = b[0] - a[0]
  if (dx > 180) dx -= 360
  if (dx < -180) dx += 360
  const dy = b[1] - a[1]
  const steps = Math.ceil(3 * scale * Math.max(Math.abs(dx), Math.abs(dy)))
  for (let i = 0; i <= steps; i++) {
    const t = steps ? i / steps : 0
    if (land[cell([a[0] + t * dx, a[1] + t * dy])]) return false
  }
  return true
}

export function arc(a, b) {
  const between = geoInterpolate(a, b)
  const steps = Math.ceil(between.distance * 25)
  const points = []
  for (let i = 1; i < steps; i++) points.push(between(i / steps))
  return points
}

// Reuse search storage across legs. A stamp avoids clearing a world-sized
// array for every short hop. Negative stamps denote settled cells.
const seen = new Int32Array(land.length)
const cost = new Float32Array(land.length)
const parent = new Int32Array(land.length)
let stamp = 0
function findPath(start, goal, limit) {
  const queue = new FlatQueue()
  const gx = goal % width, gy = row(goal)
  stamp++
  seen[start] = stamp
  cost[start] = 0
  queue.push(start, 0)
  let visits = 0
  while (queue.length && visits < 2_000_000 && queue.peekValue() <= limit) {
    const id = queue.pop()
    if (seen[id] === -stamp) continue
    if (id === goal) {
      const path = [goal]
      while (path.at(-1) !== start) path.push(parent[path.at(-1)])
      return path.reverse()
    }
    seen[id] = -stamp
    visits++
    const x = id % width, y = row(id)
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy
      if (ny < 0 || ny >= height) continue
      for (let dx = -1; dx <= 1; dx++) {
        const nx = wrap(x + dx)
        const next = ny * width + nx
        if (land[next] || seen[next] === -stamp) continue
        if (dx && dy && (land[y * width + nx] || land[ny * width + x])) continue
        const distance = Math.sqrt(dy * dy + dx * dx * cos[y] * cos[ny])
        const nearShore = land[next - width] || land[next + width] ||
          land[ny * width + wrap(nx - 1)] || land[ny * width + wrap(nx + 1)]
        const score = cost[id] + distance * (nearShore ? 1.3 : 1)
        if (seen[next] === stamp && cost[next] <= score) continue
        cost[next] = score
        seen[next] = stamp
        parent[next] = id
        // Weighted A* with a spherical heuristic, in units of one latitude cell.
        const dot = sin[ny] * sin[gy] + cos[ny] * cos[gy] * cosDelta[Math.abs(nx - gx)]
        const remaining = Math.acos(Math.min(1, Math.max(-1, dot))) / rad
        queue.push(next, score + 1.08 * remaining)
      }
    }
  }
  return null
}

// Drop grid stair-steps wherever a straight shortcut stays on water. Keep
// enough points for the track to curve naturally on a rotated globe.
function simplify(path) {
  const points = [center(path[0])]
  for (let i = 0; i < path.length - 1;) {
    let end = Math.min(i + 45, path.length - 1)
    while (end > i + 1 && !clearWater(points.at(-1), center(path[end]))) end--
    points.push(center(path[end]))
    i = end
  }
  return points
}

// Return intermediate coordinates only. null explicitly breaks the track.
export function waterRoute(a, b, minutes = Infinity) {
  // Reject implausible jumps. Allow 35 knots plus 20 minutes for rounded times.
  const maxKm = 35 * 1.852 * (Math.max(0, minutes) + 20) / 60
  const km = geoDistance(a, b) * 6371
  if (km > maxKm) return null
  if (cell(a) === cell(b) || km < 3) return []
  const direct = [a, ...arc(a, b), b]
  if (direct.every((point, i) => !i || clearWater(direct[i - 1], point))) return direct.slice(1, -1)
  const start = waterCell(a), goal = waterCell(b)
  if (start === null || goal === null) return null
  // Bound the search for disconnected harbors. Allow for the shoreline
  // penalty, long detours around peninsulas and short channel approaches.
  const limit = (Math.min(maxKm, 7 * km + 50) * 1.5 + 25) / (rad * 6371)
  const path = findPath(start, goal, limit)
  if (!path) return null
  const via = simplify(path)
  // Avoid unnecessary bends on departure and arrival.
  if (via.length > 1 && clearWater(a, via[1])) via.shift()
  if (via.length > 1 && clearWater(via.at(-2), b)) via.pop()
  let distance = 0, previous = a
  for (const point of [...via, b]) {
    distance += geoDistance(previous, point) * 6371
    previous = point
  }
  return distance <= maxKm ? via : null
}
