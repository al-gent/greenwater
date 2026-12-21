/**
 * Server-only data loading via Supabase. Do NOT import this from client components.
 * Import types and utilities from @/lib/vessel-utils instead.
 */
import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import { supabase } from './supabase'
import { supabaseAdmin } from './supabase-admin'
import { publicVesselExtras, PUBLIC_VESSEL_COLUMNS } from './vessel-public'
import type { OrganizationRole, Vessel, VesselOrganization } from './vessel-utils'
import { isCurrentLink, stripHtml } from './vessel-utils'

// Re-export everything from vessel-utils for convenience in server components
export * from './vessel-utils'

const ORGANIZATIONS = 'vessel_organizations(role, starts_on, ends_on, organization:organizations(id, name, short_name, display_name))'

// Only the columns needed for listing, filtering, and the map.
// Excludes files[], doc_urls, contact info, and all rarely-used spec columns
// to keep the payload well under Next.js's 2MB unstable_cache limit.
const LISTING_COLUMNS = [
  'id', 'name', 'country', 'port_city', 'port_state',
  'photo_urls',
  'scientists', 'main_activity', 'length', 'speed_cruise', 'year_built',
  'primary_latitude', 'primary_longitude',
  'endurance',
  'vessel_of_opportunity', 'daily_rate', 'daily_rate_currency',
  // Advanced search filters
  'affiliation', 'draft', 'hull_material',
  'ice_breaking', 'area_wetlab', 'area_drylab',
  'ctd_cap', 'aquis_multibeam',
  'underwater_vehicles_rov', 'underwater_vehicles_auv',
  'diving_cap', 'dpos', 'core_capable',
  ORGANIZATIONS,
].join(', ')

type OrganizationLinkRow = { role: OrganizationRole; starts_on: string | null; ends_on: string | null; organization: { id: string; name: string; short_name: string | null; display_name: string | null } | null }

function withOrganizations<T extends { vessel_organizations?: OrganizationLinkRow[] | null }>(row: T): Omit<T, 'vessel_organizations'> & { organizations: VesselOrganization[] } {
  const { vessel_organizations: links, ...rest } = row
  const today = new Date().toISOString().slice(0, 10)
  const organizations = (links ?? [])
    .filter(l => l.organization && isCurrentLink(l, today))
    .map(l => ({ ...l.organization!, role: l.role }))
  return { ...rest, organizations }
}

export const getAllVessels = unstable_cache(
  async (): Promise<Vessel[]> => {
    const [{ data, error }, { data: ports }] = await Promise.all([
      supabase.from('vessels').select(LISTING_COLUMNS).eq('status', 'active').order('id'),
      supabase.from('vessel_last_port').select('vessel_id, port_city, port_state, port_country, lat, lon, arrived_at'),
    ])
    if (error) throw error
    const portMap = new Map<number, { port_city: string | null; port_state: string | null; port_country: string | null; lat: number | null; lon: number | null; arrived_at: string | null }>()
    for (const p of ports ?? []) {
      portMap.set(p.vessel_id, { port_city: p.port_city, port_state: p.port_state, port_country: p.port_country, lat: p.lat, lon: p.lon, arrived_at: p.arrived_at })
    }
    return (data as unknown as (Vessel & { vessel_organizations: OrganizationLinkRow[] })[]).map(withOrganizations).map((v) => ({
      ...v,
      last_port_city: portMap.get(v.id)?.port_city ?? null,
      last_port_state: portMap.get(v.id)?.port_state ?? null,
      last_port_country: portMap.get(v.id)?.port_country ?? null,
      last_port_lat: portMap.get(v.id)?.lat ?? null,
      last_port_lon: portMap.get(v.id)?.lon ?? null,
      last_port_date: portMap.get(v.id)?.arrived_at ?? null,
    }))
  },
  ['all-vessels-v8'], // bump when LISTING_COLUMNS changes
  { revalidate: 3600 }
)

// React cache() dedupes within a single request render — generateMetadata and
// the page both call this, but only one DB query runs per request.
export const getVesselById = cache(async (id: number): Promise<Vessel | null> => {
  // Keep RLS on the public lookup. Only the server can read raw photo metadata
  // and legacy free text, which can contain addresses. Never spread that row.
  const [profile, extras] = await Promise.all([
    supabase.from('vessels').select(PUBLIC_VESSEL_COLUMNS + ', ' + ORGANIZATIONS).eq('id', id).maybeSingle(),
    supabaseAdmin.from('vessels').select('photo_details, notes, nav_satcomm').eq('id', id).maybeSingle(),
  ])
  if (profile.error) throw profile.error
  if (!profile.data) return null
  if (extras.error) throw extras.error
  const row = profile.data as unknown as Vessel & { vessel_organizations: OrganizationLinkRow[] }
  return { ...withOrganizations(row), ...publicVesselExtras(extras.data) }
})

/** Get unique, clean country list for filter dropdown */
export async function getUniqueCountries(): Promise<string[]> {
  const vessels = await getAllVessels()
  const set = new Set<string>()
  for (const v of vessels) {
    if (v.country) set.add(v.country.trim())
  }
  return Array.from(set).sort()
}

/** Get unique, cleaned activity list for filter dropdown (short values only) */
export async function getUniqueActivities(): Promise<string[]> {
  const vessels = await getAllVessels()
  const set = new Set<string>()
  for (const v of vessels) {
    if (!v.main_activity) continue
    const cleaned = stripHtml(v.main_activity)
    if (cleaned.length > 0 && cleaned.length <= 80) {
      set.add(cleaned)
    }
  }
  return Array.from(set).sort()
}
