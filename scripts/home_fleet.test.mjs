import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { createCanvas } from '@napi-rs/canvas'
import { connected, createReplay, packFleet, decodeFleet, projectFleet, routeBreak } from '../lib/fleet-replay.ts'
import { clearWater, waterRoute } from './fleet_routes.mjs'
import { fullWorld, maxZoom, moveCamera, projection, locationAt } from '../lib/fleet-camera.ts'

const day = 1440
const manifest = JSON.parse(readFileSync(new URL('../lib/home-fleet.json', import.meta.url)))

function snapshot() {
  const raw = gunzipSync(readFileSync(new URL(`../public/fleet/${manifest.last}-geo-v${manifest.version}.gz`, import.meta.url)))
  return decodeFleet(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
}

test('delta encoding preserves westward travel, waypoints and independent ship origins', () => {
  const words = new Uint16Array([
    3, 5, 2, 0, 64800, 64800,
    9, 0, 5, 180, 360, 540, 1080, 360, 720,
    10, 1, 0, 0, 0,
    1, 2, 1, 1, 32400, 32400,
  ])
  const packed = packFleet(words)
  assert.deepEqual(decodeFleet(packed.buffer), [
    [[50, 70, 0, 180, 90], [90, 90, 1, -179, -89, -177, -87, -178, -88], [100, 110, 0, -180, -90]],
    [[20, 30, 1, 0, 0]],
  ])
  assert.throws(() => decodeFleet(packed.slice(0, -2).buffer), /waypoint/)
  assert.throws(() => decodeFleet(packed.slice(0, -1).buffer), /columns/)
  assert.throws(() => decodeFleet(new ArrayBuffer(0)), /header/)
})

test('the published snapshot matches the calendar and has ordered geographic events', () => {
  const fleet = snapshot()
  assert.equal(fleet.length, manifest.vessels)
  assert.equal(Date.parse(manifest.last) - Date.parse(manifest.start), 364 * day * 60_000)
  for (const ship of fleet) {
    assert.ok(ship.length)
    let previous = 0
    for (const [start, end, kind, ...points] of ship) {
      assert.ok(start >= previous && start <= 365 * day && end >= start)
      assert.ok(kind === 0 || kind === 1)
      assert.ok(points.every((v, i) => Math.abs(v) <= (i % 2 ? 90 : 180)))
      previous = start
    }
  }
})

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < .00001, `${actual} should equal ${expected}`)
}

test('Europe can be dragged from the Pacific view to the center at the initial zoom', () => {
  const [x, y] = projection(fullWorld)(10, 51)
  const camera = moveCamera(fullWorld, 1, { x: x / 1920, y: y / 1080 }, { x: .5, y: .5 })
  assert.equal(camera.scale, 1)
  near(camera.lon, 10)
  near(camera.lat, 51)
  const [cx, cy] = projection(camera)(10, 51)
  near(cx, 960)
  near(cy, 540)
})

test('panning through the date line wraps longitude and carries the rest of the globe along', () => {
  const from = { x: .5, y: .5 }
  const camera = moveCamera(fullWorld, 1, from, { x: .75, y: .5 })
  assert.ok(camera.lon > 100 && camera.lon < 120)
  const [x, y] = projection(camera)(-150, 0)
  near(x, 1440)
  near(y, 540)
  const [west] = projection(camera)(179, 0)
  const [east] = projection(camera)(-179, 0)
  assert.ok(east - west > 0 && east - west < 12)
})

test('zoom holds the location under the pointer and pinch follows the midpoint', () => {
  const anchor = { x: .6, y: .45 }
  const destination = { x: .55, y: .6 }
  const location = locationAt(fullWorld, anchor)
  const zoomed = moveCamera(fullWorld, 2, anchor)
  const closer = moveCamera(zoomed, 10, anchor, destination)
  assert.equal(closer.scale, maxZoom)
  for (const [camera, point] of [[zoomed, anchor], [closer, destination]]) {
    const [x, y] = projection(camera)(location.lon, location.lat)
    near(x / 1920, point.x)
    near(y / 1080, point.y)
  }
  const wide = moveCamera(closer, .01)
  assert.equal(wide.scale, 1)
  near(wide.lon, closer.lon)
  near(wide.lat, closer.lat)
})

function replay(fleet) {
  const canvas = createCanvas(960, 540)
  const draw = createReplay(fleet, canvas, () => createCanvas(1, 1))
  const ctx = canvas.getContext('2d')
  const visible = (x, y) => ctx.getImageData(x / 2, y / 2, 1, 1).data[3] > 0
  return { draw, visible }
}

test('trails accumulate through the last day, skip long gaps and clear on rewind', () => {
  const { draw, visible } = replay([[
    [day, day, 1, 200, 100], [3 * day, 3 * day, 1, 600, 100], [40 * day, 40 * day, 1, 1000, 100],
  ]])
  draw(2 * day)
  assert.ok(visible(300, 100))
  assert.ok(!visible(500, 100))
  draw(365 * day - 1)
  assert.ok(visible(500, 100))
  assert.ok(!visible(800, 100))
  draw(0)
  assert.ok(!visible(300, 100))
})

test('a new seek updates both completed and pending ships before showing a frame', () => {
  const { draw, visible } = replay([100, 300].map(y => [
    [0, 0, 1, 200, y], [day, day, 1, 600, y],
  ]))
  assert.equal(draw(0, 0), false)
  assert.ok(!visible(200, 100))
  assert.equal(draw(day), true)
  assert.ok(visible(400, 100))
  assert.ok(visible(400, 300))
})

test('a vessel crossing the map edge leaves no track across the globe', () => {
  const { draw, visible } = replay([[[0, 0, 1, 1800, 540], [day, day, 1, 120, 540]]])
  draw(day)
  assert.ok(!visible(960, 540))
})


test('port routes round Iberia, use major canals and keep short Pacific crossings local', () => {
  for (const [a, b, lon, lat] of [
    [[-4.59, 48.29], [5.88, 43.11], -5.5, 36], // Brest to Toulon via Gibraltar
    [[31, 32], [39, 20], 32.4, 30.4], // Suez
    [[-81, 7], [-78, 11], -79.8, 9.1], // Panama
    [[-122.4, 37.8], [-118.27, 33.7], -122.53, 37.77], // Golden Gate
  ]) {
    assert.ok(!clearWater(a, b))
    const via = waterRoute(a, b)
    assert.ok(via?.some(([x, y]) => Math.abs(x - lon) < .4 && Math.abs(y - lat) < .4))
    for (let i = 1; i < via.length; i++) assert.ok(clearWater(via[i - 1], via[i]))
  }
  const pacific = waterRoute([179, 0], [-178, 0])
  assert.ok(pacific.length && pacific.every(([lon]) => Math.abs(lon) > 177))
  assert.ok(waterRoute([131.17, 33.8], [130.81, 33.91], 240).length <= 4)
})

test('unroutable legs retain their endpoints without a line during or after transit', () => {
  assert.equal(waterRoute([-74.02, 40.58], [-118.27, 33.71], 0), null)
  assert.equal(waterRoute([10, 25], [0, 0]), null)
  const words = new Uint16Array([2, 0, 0, 0, 0, 0, 144, 0, routeBreak, 36000, 36000])
  const fleet = decodeFleet(packFleet(words).buffer)
  const projected = projectFleet(fleet, (lon, lat) => [lon + 380, lat + 290])
  assert.equal(connected(...fleet[0]), false)
  assert.equal(connected(...projected[0]), false)
  const { draw, visible } = replay(projected)
  draw(day / 2)
  assert.ok(!visible(300, 250))
  draw(day)
  assert.ok(!visible(300, 250))
  assert.ok(visible(200, 200) && visible(400, 300))
})

test('transit speed follows distance through unevenly spaced bends', () => {
  const { draw, visible } = replay([[
    [0, 0, 0, 100, 200], [day, day, 0, 500, 200, 110, 200],
  ]])
  draw(day / 2)
  assert.ok(visible(300, 200))
  assert.ok(!visible(400, 200))
})
