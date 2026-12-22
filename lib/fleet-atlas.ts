import { latitudeRow, projection, type Camera } from './fleet-camera'

// GMT Earth Relief (SRTM15+), sampled on a 0.1° geographic grid. Only fetched
// when someone moves the map. The initial view uses a small pre-rendered WebP.
export async function loadAtlas() {
  const image = new Image()
  // Halving both dimensions keeps the decoded terrain under 6.5 MB on phones.
  const mobile = window.matchMedia('(max-width: 767px), (max-height: 500px) and (pointer: coarse)').matches
  image.src = mobile ? '/fleet/earth-mobile-v1.webp' : '/fleet/earth-v1.webp'
  await image.decode()
  const source = document.createElement('canvas')
  source.width = image.width
  source.height = image.height
  const ctx = source.getContext('2d')!
  ctx.drawImage(image, 0, 0)
  const pixels = ctx.getImageData(0, 0, image.width, image.height)
  source.width = 0
  return pixels
}

// Reproject the seafloor only on camera changes, never on a replay tick.
export function drawAtlas(canvas: HTMLCanvasElement, atlas: ImageData, view: Camera) {
  const ctx = canvas.getContext('2d')!
  const { width, height } = canvas
  const raster = ctx.createImageData(width, height)
  const { width: columns, height: rows } = atlas
  const src = new Uint32Array(atlas.data.buffer)
  const dst = new Uint32Array(raster.data.buffer)
  const rad = Math.PI / 180
  const sin = Math.sin(view.lat * rad), cos = Math.cos(view.lat * rad)
  const center = (view.lon + 180) / 360 * columns
  const sx = columns / (2 * Math.PI), sy = rows / Math.PI
  for (let y = 0; y < height; y++) {
    const row = latitudeRow((y + .5) * 1080 / height, view.scale)
    if (!row.valid) continue
    const step = row.step * 1920 / width
    const z = row.sinLat, xy = Math.sqrt(1 - z * z)
    const first = Math.max(0, Math.ceil(width / 2 - Math.PI / step - .5))
    const last = width - first
    // Interpolate short spans of each parallel, sampling more densely at
    // the poles where the inverse projection changes rapidly.
    const stride = Math.abs(z * cos) + Math.abs(xy * sin) > .996 ? 1 : 8
    let ax = 0, ay = 0
    for (let x = first; x < last; x += stride) {
      const count = Math.min(stride, last - x)
      const end = (x + count + .5 - width / 2) * step
      if (x === first) {
        const start = end - count * step
        const u = xy * Math.cos(start)
        ax = center + sx * Math.atan2(xy * Math.sin(start), u * cos - z * sin)
        ay = rows / 2 - sy * Math.asin(z * cos + u * sin)
      }
      const u = xy * Math.cos(end)
      const bx = center + sx * Math.atan2(xy * Math.sin(end), u * cos - z * sin)
      const by = rows / 2 - sy * Math.asin(z * cos + u * sin)
      let dx = bx - ax
      if (dx > columns / 2) dx -= columns
      if (dx < -columns / 2) dx += columns
      const du = dx / count, dv = (by - ay) / count
      for (let i = 0; i < count; i++) {
        const column = ((ax + du * i + columns) | 0) % columns
        const line = (ay + dv * i) | 0
        dst[y * width + x + i] = src[(line < rows ? line : rows - 1) * columns + column]
      }
      ax = bx
      ay = by
    }
  }
  ctx.putImageData(raster, 0, 0)
  const project = projection(view)
  ctx.fillStyle = 'rgba(164,205,225,.7)'
  ctx.font = `${width / 110}px system-ui`
  ctx.textAlign = 'center'
  for (const [lon, lat, name] of [[-150, 6, 'P A C I F I C'], [-37, 19, 'A T L A N T I C'], [79, -17, 'I N D I A N']] as const) {
    const [x, y] = project(lon, lat)
    ctx.fillText(name, x * width / 1920, y * height / 1080)
  }
}
