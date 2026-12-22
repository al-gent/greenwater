// Refresh with Node 26 and psql: node --env-file=.env.prod scripts/build_home_fleet.mjs [YYYY-MM-DD]
// The optional date is the last day to include. Commit the generated manifest
// and public/fleet snapshot together. No database access at build or page load.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { arc, waterRoute } from './fleet_routes.mjs'
import { fullWorld, projection } from '../lib/fleet-camera.ts'
import { connected, createReplay, packFleet, decodeFleet, projectFleet, routeBreak } from '../lib/fleet-replay.ts'

const day = 86_400_000
const last = process.argv[2] ?? new Date(Date.now() - day).toISOString().slice(0, 10)
if (!/^\d{4}-\d{2}-\d{2}$/.test(last)) throw new Error('Expected YYYY-MM-DD')
const start = new Date(Date.parse(last) - 364 * day).toISOString().slice(0, 10)
const prefix = `public/fleet/${last}`
const version = 3

// Re-route a frozen snapshot without refreshing or identifying its ships.
// node scripts/build_home_fleet.mjs YYYY-MM-DD --from-snapshot path/to/geo.gz
const frozen = process.argv[3] === '--from-snapshot'
function observations() {
  if (frozen) {
    const raw = gunzipSync(readFileSync(process.argv[4]))
    return decodeFleet(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
  }
  const db = new URL(process.env.SUPABASE_DB_URL)
  const result = execFileSync('psql', ['-XqAtw', '-v', 'ON_ERROR_STOP=1'], {
    maxBuffer: 16 * 1024 * 1024,
    encoding: 'utf8',
    env: {
      ...process.env, PGHOST: db.hostname, PGPORT: db.port || '5432',
      PGUSER: decodeURIComponent(db.username), PGPASSWORD: decodeURIComponent(db.password),
      PGDATABASE: db.pathname.slice(1), PGSSLMODE: 'require',
    },
    input: `
      begin read only;
      set local time zone 'America/Los_Angeles';
      with events as (
        select vessel_id, arrived_at t, departed_at finish, lat, lon, 0 kind from port_calls
        union all
        select vessel_id, started_at, ended_at, lat, lon, 1 from loitering_events
      ), observations as (
        select distinct on (v.vessel_id_gfw, t, kind)
          v.vessel_id_gfw as ship, t, finish, lat, lon, kind
        from events e join vessels v on e.vessel_id = v.id
        where v.status = 'active' and v.vessel_of_opportunity = false and v.vessel_id_gfw is not null
          and lat between -90 and 90 and lon between -180 and 180
          and t >= '${start}'::date and t < '${last}'::date + 1
        order by ship, t, kind, v.id
      )
      select json_agg(json_build_array(
        round(extract(epoch from (t - '${start}'::timestamptz))/60),
        round(extract(epoch from (finish - t))/60), kind, lon, lat
      ) order by t, kind)::text from observations group by ship order by ship;
      rollback;
    `,
  })

  return result.trim().split(/\n(?=\[\[)/).map(line => JSON.parse(line).map(([time, duration, sea, lon, lat]) =>
    [time, time + Math.max(0, duration ?? 0), sea, lon, lat]))
}

const encode = ([lon, lat]) => [Math.round((lon + 180) * 180), Math.round((lat + 90) * 360)]
const words = []
let gaps = 0
for (const events of observations()) {
  words.push(events.length)
  for (let i = 0; i < events.length; i++) {
    const [time, end, sea, lon, lat] = events[i]
    const previous = events[i - 1]
    const position = [lon, lat]
    let via = []
    if (previous && connected(previous, events[i].slice(0, 5))) {
      const from = previous.slice(3, 5)
      if (sea && previous[2]) {
        // Keep any previously generated open-ocean waypoints exactly.
        if (frozen) {
          for (let j = 5; j < events[i].length; j += 2) via.push(events[i].slice(j, j + 2))
        } else {
          via = arc(from, position)
        }
      } else {
        via = waterRoute(from, position, time - previous[1])
      }
    }
    if (via === null) gaps++
    const flags = via === null ? routeBreak : via.length * 2
    if (via && flags >= routeBreak) throw new Error('Too many fleet waypoints')
    words.push(Math.round(time / 10), Math.round((end - time) / 10),
      flags + sea, ...encode(position), ...(via ?? []).flatMap(encode))
  }
}
if (words.some(v => !Number.isInteger(v) || v < 0 || v > 65535)) throw new Error('Invalid fleet snapshot')
const packed = packFleet(new Uint16Array(words))
const fleet = projectFleet(decodeFleet(packed.buffer), projection(fullWorld))
const initialDay = 145
const replay = createCanvas(1920, 1080)
const draw = createReplay(fleet, replay, () => createCanvas(1, 1))
draw(initialDay * 1440)
const base = await loadImage('public/fleet/relief-v3.webp')
for (const width of [560, 960]) {
  const poster = createCanvas(width, width * 9 / 16)
  const ctx = poster.getContext('2d')
  ctx.drawImage(base, 0, 0, poster.width, poster.height)
  ctx.globalCompositeOperation = 'lighter'
  ctx.drawImage(replay, 0, 0, poster.width, poster.height)
  ctx.globalCompositeOperation = 'destination-in'
  ctx.drawImage(base, 0, 0, poster.width, poster.height)
  writeFileSync(`${prefix}-globe-v${version}-${width}.webp`, poster.toBuffer('image/webp', 80))
}
writeFileSync(`${prefix}-geo-v${version}.gz`, gzipSync(packed, { level: 9 }))
const manifest = { version, start, last, initialDay, vessels: fleet.length }
writeFileSync('lib/home-fleet.json', JSON.stringify(manifest, null, 2) + '\n')
console.log(manifest, fleet.flat().length, 'events', gaps, 'unrouted legs')
