// Equal Earth, with a movable central meridian and latitude. Geographic inputs
// are degrees, pointer positions are viewport fractions, output is 1920 × 1080.
export type Point = { x: number, y: number }
export type Camera = { lon: number, lat: number, scale: number }
export const fullWorld: Camera = { lon: -150, lat: 0, scale: 1 }
export const maxZoom = 12
const center = { x: .5, y: .5 }
const rad = Math.PI / 180
const a = 1.340264, b = -.081106, c = .000893, d = .003796
const k = Math.sqrt(3) / 2
const radius = 903 * a * k / Math.PI
const wrap = (degrees: number) => degrees - 360 * Math.floor((degrees + 180) / 360)
const unit = (value: number) => Math.max(-1, Math.min(1, value))

function derivative(t2: number) {
  return a + 3 * b * t2 + t2 ** 3 * (7 * c + 9 * d * t2)
}

export function projection(camera: Camera) {
  const sin = Math.sin(camera.lat * rad), cos = Math.cos(camera.lat * rad)
  const r = radius * camera.scale
  return (lon: number, lat: number): [number, number] => {
    const delta = (lon - camera.lon) * rad
    const z = Math.sin(lat * rad), xy = Math.cos(lat * rad)
    const x = xy * Math.cos(delta)
    const lambda = Math.atan2(xy * Math.sin(delta), x * cos + z * sin)
    const t = Math.asin(k * (z * cos - x * sin))
    const t2 = t * t
    return [
      960 + r * lambda * Math.cos(t) / (k * derivative(t2)),
      540 - r * t * (a + b * t2 + t2 ** 3 * (c + d * t2)),
    ]
  }
}

// Inverse projection for an entire scanline. Its latitude and radians per
// pixel are constant, even while dragging across the ±180° seam.
export function latitudeRow(y: number, scale: number) {
  const height = (540 - y) / (radius * scale)
  let t = height / a
  for (let i = 0; i < 4; i++) {
    const t2 = t * t
    t -= (t * (a + b * t2 + t2 ** 3 * (c + d * t2)) - height) / derivative(t2)
  }
  const valid = Math.abs(t) <= Math.PI / 3
  t = Math.max(-Math.PI / 3, Math.min(Math.PI / 3, t))
  return {
    valid, sinLat: unit(Math.sin(t) / k),
    step: k * derivative(t * t) / (radius * scale * Math.cos(t)),
  }
}

function local(point: Point, scale: number) {
  const row = latitudeRow(point.y * 1080, scale)
  return { lon: (point.x - .5) * 1920 * row.step, lat: Math.asin(row.sinLat) }
}

export function locationAt(camera: Camera, point: Point) {
  const { lon, lat } = local(point, camera.scale)
  const x = Math.cos(lat) * Math.cos(lon), z = Math.sin(lat)
  const sin = Math.sin(camera.lat * rad), cos = Math.cos(camera.lat * rad)
  return {
    lon: wrap(camera.lon + Math.atan2(Math.cos(lat) * Math.sin(lon), x * cos - z * sin) / rad),
    lat: Math.asin(unit(z * cos + x * sin)) / rad,
  }
}

export function moveCamera(camera: Camera, factor: number, from: Point = center, to: Point = from): Camera {
  const scale = Math.max(1, Math.min(maxZoom, camera.scale * factor))
  if (scale === camera.scale && from.x === to.x && from.y === to.y) return camera
  const origin = local(from, camera.scale)
  const destination = local(to, scale)
  if (factor === 1 && from.y === to.y) {
    return { ...camera, lon: wrap(camera.lon + (origin.lon - destination.lon) / rad) }
  }
  // Horizontal dragging always rotates the central meridian, even at 1×.
  let lon = camera.lon + (origin.lon - destination.lon) / rad
  let lat = camera.lat + (origin.lat - destination.lat) / rad
  // Solve for the north-up rotation that places the grabbed location at the
  // new pointer. Near the far limb a vertical drag can have no exact solution.
  if (Math.abs(destination.lon) < Math.PI / 2) {
    const anchor = locationAt(camera, from)
    const x = Math.cos(destination.lat) * Math.cos(destination.lon)
    const z = Math.sin(destination.lat)
    const sine = Math.sin(anchor.lat * rad) / Math.hypot(x, z)
    if (Math.abs(sine) <= 1 && Math.abs(origin.lon) < Math.PI / 2) {
      lat = (Math.asin(sine) - Math.atan2(z, x)) / rad
      lon = anchor.lon - Math.atan2(Math.cos(destination.lat) * Math.sin(destination.lon),
        x * Math.cos(lat * rad) - z * Math.sin(lat * rad)) / rad
    }
  }
  return { lon: wrap(lon), lat: Math.max(-90, Math.min(90, lat)), scale }
}
