import { NextResponse } from 'next/server'
import { getServerUser } from '@/lib/supabase-server'
import { canOperateVessel } from '@/lib/operators'
import { conversation, findThread, postMessage } from '@/lib/message-notify'

export async function POST(request: Request, { params }: { params: { threadId: string } }) {
  const user = await getServerUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { body } = await request.json()
  if (typeof body !== 'string' || !body.trim()) {
    return NextResponse.json({ error: 'body is required' }, { status: 400 })
  }
  try {
    const root = await findThread(params.threadId)
    if (!root) return NextResponse.json({ error: 'Thread not found' }, { status: 404 })
    const scientist = root.author_id === user.id
    if (!scientist && !(await canOperateVessel(user.id, root.vessel_id))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    const ctx = await conversation(root)
    const author = scientist ? ctx.scientist : ctx.operators.find(p => p.id === user.id) ?? {
      id: user.id, role: 'operator' as const, name: 'VesselConnect team', email: user.email ?? '', muted: false,
    }
    const message = await postMessage(ctx, author, { body: body.trim() })
    return NextResponse.json({ success: true, message })
  } catch {
    return NextResponse.json({ error: 'Could not send reply' }, { status: 500 })
  }
}
