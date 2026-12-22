// Optional regeneration of the offline routing grid. No vessel data is sent.
// Natural Earth 1:10m physical vectors, public domain (naturalearthdata.com).
// node scripts/build_fleet_water.mjs [directory of ne_10m_*.geojson files]
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { createCanvas } from '@napi-rs/canvas'

const scale = 20 // cells per degree
const canvas = createCanvas(360 * scale, 180 * scale)
const ctx = canvas.getContext('2d')
ctx.fillStyle = 'white'
ctx.fillRect(0, 0, canvas.width, canvas.height)
ctx.setTransform(scale, 0, 0, -scale, canvas.width / 2, canvas.height / 2)

async function features(layer) {
  const filename = `ne_10m_${layer}.geojson`
  if (process.argv[2]) return JSON.parse(readFileSync(`${process.argv[2]}/${filename}`)).features
  const source = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/'
  const res = await fetch(source + filename)
  if (!res.ok) throw new Error(`Could not load ${filename}`)
  return (await res.json()).features
}

function line(coords) {
  ctx.moveTo(...coords[0])
  for (let i = 1; i < coords.length; i++) ctx.lineTo(...coords[i])
}

for (const layer of ['land', 'lakes']) {
  ctx.fillStyle = layer === 'land' ? 'black' : 'white'
  for (const { geometry } of await features(layer)) {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    for (const polygon of polygons) {
      ctx.beginPath()
      for (const ring of polygon) line(ring)
      ctx.fill('evenodd')
    }
  }
}

// Keep major port approaches and narrow passages open at this resolution.
const channels = new Set(['Panama Canal', 'Suez Canal', 'St. Lawrence', 'St. Clair', 'Oder', 'Schelde', 'Garonne', 'Loire',
  'Thames', 'Hudson', 'Elbe', 'Weser', 'Seine', 'Columbia', 'Mississippi', 'Yangtze', 'Amazonas'])
ctx.strokeStyle = 'white'
ctx.lineWidth = 2 / scale
ctx.lineJoin = ctx.lineCap = 'round'
ctx.beginPath()
for (const { properties, geometry } of await features('rivers_lake_centerlines')) {
  if (channels.has(properties.name)) geometry.coordinates.forEach(line)
}
line([[29.12, 41.27], [29.06, 41.12], [29, 41], [28.95, 40.93]]) // Bosporus
line([[26.75, 40.42], [26.4, 40.15], [26.17, 40.04], [26.14, 39.97]]) // Dardanelles
line([[9.08, 53.88], [9.25, 54.05], [9.65, 54.31], [10.15, 54.37], [10.18, 54.45]]) // Kiel
line([[-79.23, 43.25], [-79.22, 43.1], [-79.25, 42.86]]) // Welland
line([[-83.17, 42.02], [-83.1, 42.3], [-82.88, 42.36]]) // Detroit River
line([[-84.68, 46.52], [-84.32, 46.51], [-84.1, 46.32], [-84, 46.05]]) // St. Marys
line([[130.8, 34.05], [130.87, 33.94], [130.95, 33.96], [131.1, 33.93]]) // Kanmon Strait
line([[-122.6, 37.8], [-122.48, 37.82], [-122.36, 37.82]]) // Golden Gate
line([[-122.43, 47.59], [-122.43, 47.9], [-122.6, 48.05], [-122.66, 48.16]]) // Puget Sound
line([[-74.04, 40.58], [-74.03, 40.69], [-73.98, 40.74], [-73.92, 40.79], [-73.75, 40.82]]) // East River
line([[-90.72, 29.59], [-90.68, 29.33], [-90.66, 29.1]]) // Houma Navigation Canal
line([[-76.5, 44.1], [-75.78, 44.5], [-74.7, 45], [-74, 45.29], [-73.5, 45.53],
  [-73.1, 46.07], [-72.52, 46.34], [-72, 46.56], [-71.2, 46.81], [-70.5, 47.1]]) // St. Lawrence
line([[14.58, 53.43], [14.6, 53.68], [14.4, 53.78], [14.26, 53.93], [14.27, 54]]) // Szczecin
line([[10.73, 59.91], [10.59, 59.68], [10.61, 59.5], [10.56, 59.26]]) // Oslofjord
line([[19, 69.7], [18.93, 69.6], [18.66, 69.53], [18.06, 69.52], [17.82, 69.68]]) // Tromsø
line([[15.56, 78.22], [15.48, 78.28], [15, 78.28]]) // Adventfjorden
line([[-1.4, 50.92], [-1.32, 50.84], [-1.27, 50.78], [-1.1, 50.76]]) // Southampton Water
line([[-63.65, 44.72], [-63.56, 44.63], [-63.51, 44.49]]) // Halifax
line([[-81.16, 32.11], [-81.04, 32.08], [-80.84, 32.03], [-80.73, 31.96]]) // Savannah River
line([[-0.53, 44.87], [-0.58, 44.93], [-0.6, 45.05], [-0.73, 45.22]]) // Gironde
line([[9.97, 53.54], [9.55, 53.57], [9.39, 53.79], [9.04, 53.92], [8.5, 53.97]]) // Elbe estuary
line([[-122.66, 47.65], [-122.6, 47.71], [-122.54, 47.71], [-122.47, 47.84]]) // Agate Passage
ctx.stroke()
const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
const land = Buffer.alloc(canvas.width * canvas.height)
for (let i = 0; i < land.length; i++) land[i] = pixels[i * 4] < 64 ? 1 : 0
writeFileSync(new URL('fleet-land.gz', import.meta.url), gzipSync(land, { level: 9 }))
