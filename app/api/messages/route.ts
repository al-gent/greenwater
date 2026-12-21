import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { conversation, postMessage } from '@/lib/message-notify'

export async function POST(request: Request) {
  const user = await getServerUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { vessel_id, body, start_date, end_date } = await request.json()
  if (!Number.isInteger(vessel_id) || typeof body !== 'string' || !body.trim()) {
    return NextResponse.json({ error: 'vessel_id and body are required' }, { status: 400 })
  }
  try {
    // Sending from the listing again continues the researcher's existing thread.
    const { data, error } = await supabaseAdmin.from('messages')
      .select('id,thread_id,vessel_id,author_id,notified_email,notified_via,delivery_status')
      .eq('author_id', user.id).eq('vessel_id', vessel_id).order('created_at', { ascending: false })
    if (error) throw error
    const existing = data.find(m => m.thread_id === m.id)
    const root = existing ?? { id: crypto.randomUUID(), vessel_id, author_id: user.id }
    const ctx = await conversation(root, !existing)
    await postMessage(ctx, ctx.scientist, {
      body: body.trim(), start_date: start_date ?? null, end_date: end_date ?? null,
    })
    return NextResponse.json({ success: true, thread_id: root.id }, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Could not send message' }, { status: 500 })
  }
}
