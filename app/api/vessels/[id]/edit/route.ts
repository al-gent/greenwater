import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import type { Vessel } from '@/lib/vessel-utils'
import { PUBLIC_VESSEL_COLUMNS, publicVesselExtras } from '@/lib/vessel-public'

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const user = await getServerUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const id = Number(params.id)
  if (!Number.isSafeInteger(id) || id < 1) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })

  const [profile, membership] = await Promise.all([
    supabaseAdmin.from('profiles').select('is_admin').eq('id', user.id).single(),
    supabaseAdmin.from('vessel_operators').select('confirmed_at')
      .eq('user_id', user.id).eq('vessel_id', id).eq('status', 'active').maybeSingle(),
  ])
  const admin = profile.data?.is_admin === true
  if (!admin && !membership.data) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // First claims are active before review. They can edit the public listing
  // immediately, but must not reveal existing routing addresses.
  const trusted = admin || !!membership.data?.confirmed_at
  const privateFields = trusted ? ', contact_email, phone, owner, url_operator, url_schedule, notes, nav_satcomm' : ''
  const { data, error } = await supabaseAdmin.from('vessels')
    .select(PUBLIC_VESSEL_COLUMNS + ', photo_details' + privateFields)
    .eq('id', id).maybeSingle()
  if (error) return NextResponse.json({ error: 'Cannot load vessel' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const vessel = data as unknown as Vessel
  if (!trusted) vessel.photo_details = publicVesselExtras(vessel).photo_details
  return NextResponse.json(vessel, { headers: { 'Cache-Control': 'private, no-store' } })
}
