import { matches, parseInbound, replyAddress, replyConfig } from '@/lib/message-email'
import { conversation, findThread, postMessage } from '@/lib/message-notify'

export const maxDuration = 60

export async function POST(request: Request) {
  const config = replyConfig()
  if (!config) return new Response(null, { status: 503 })
  if (!matches(request.headers.get('x-inbound-secret') ?? '', config.secret)) {
    return new Response(null, { status: 401 })
  }
  const payload = await request.json().catch(() => null)
  if (!Array.isArray(payload?.items)) return new Response(null, { status: 400 })
  let failed = false
  let parsed = 0
  let saved = 0
  for (const item of payload.items) {
    try {
      const mail = parseInbound(item, config.domain)
      if (!mail) continue
      parsed++
      const root = await findThread(mail.threadId)
      if (!root) continue
      const ctx = await conversation(root)
      const sender = [ctx.scientist, ...ctx.operators].find(p =>
        p.email === mail.from && matches(replyAddress(root.id, p) ?? '', mail.recipient))
      if (!sender) continue
      if (await postMessage(ctx, sender, { body: mail.body }, mail.inboundKey)) saved++
    } catch {
      console.error('Inbound mail processing failed')
      failed = true
    }
  }
  console.info('Inbound mail batch', { received: payload.items.length, parsed, saved, failed })
  // Ask Brevo to retry transient failures. The unique inbound key makes
  // successfully processed items safe to receive again in the same batch.
  return new Response(null, { status: failed ? 503 : 200 })
}
