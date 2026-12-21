import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export type Participant = {
  role: 'operator' | 'scientist'
  id: string | null
  email: string
  name: string
  muted: boolean
}

export function replyConfig() {
  const domain = process.env.MESSAGE_REPLY_DOMAIN?.trim().toLowerCase()
  const key = process.env.MESSAGE_REPLY_KEY?.trim()
  const secret = process.env.BREVO_INBOUND_SECRET?.trim()
  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain) ||
      !key || key.length < 32 || !secret || secret.length < 32 || key === secret) return null
  return { domain, key, secret }
}

export function matches(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

// 32 hex digits for the thread + 32 for the recipient-specific MAC. This fits
// the SMTP local-part limit and survives case normalization by mail servers.
export function replyAddress(threadId: string, person: Participant) {
  const config = replyConfig()
  if (!config) return undefined
  const tag = createHmac('sha256', config.key)
    .update(JSON.stringify([threadId, person.role, person.id, person.email.toLowerCase()]))
    .digest('hex').slice(0, 32)
  return threadId.replaceAll('-', '') + tag + '@' + config.domain
}

function address(value: unknown) {
  if (typeof value === 'object' && value) value = (value as { Address?: unknown }).Address
  return typeof value === 'string' ? value.toLowerCase().trim() : ''
}

// Brevo documents mailbox objects but also sends strings in Recipients.
// Only trust the envelope destination, never a user-supplied To/Cc header.
export function parseInbound(item: unknown, domain: string) {
  if (!item || typeof item !== 'object') return null
  const mail = item as Record<string, unknown>
  if (!Array.isArray(mail.Recipients) || mail.Recipients.length !== 1) return null
  const recipient = address(mail.Recipients[0])
  const [local, host] = recipient.split('@')
  if (host !== domain || recipient !== local + '@' + domain || !/^[0-9a-f]{64}$/.test(local)) return null
  const threadId = [local.slice(0, 8), local.slice(8, 12), local.slice(12, 16), local.slice(16, 20), local.slice(20, 32)].join('-')
  const from = address(mail.From)
  if (!from || from.endsWith('@' + domain) || /^(mailer-daemon|postmaster)@/.test(from)) return null
  const headers = Object.fromEntries(Object.entries(mail.Headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v).trim()]))
  const auto = headers['auto-submitted']
  if ((auto && !/^no$/i.test(auto)) || headers['x-autoreply'] || headers['x-autorespond'] ||
      /bulk|list|junk/i.test(headers.precedence) || /multipart\/report/i.test(headers['content-type']) ||
      /^(automatic reply|auto.?reply|out of office|undeliverable)\b/i.test(String(mail.Subject ?? '')) ||
      Number(mail.SpamScore ?? (mail.Spam as { Score?: number })?.Score) >= 5) return null

  // Brevo removes signatures and quoted history. Never forward raw HTML.
  const text = mail.ExtractedMarkdownMessage ?? mail.RawTextBody
  if (typeof text !== 'string') return null
  const body = text.replace(/\r\n?/g, '\n')
    .split(/^(?:>.*|On .+ wrote:|-- ?|[- ]*Original Message[- ]*|Sent from my (?:iPhone|iPad|Android).*)$/im, 1)[0]
    .replace(/\x00/g, '').trim()
  // Quoted email headers can include the private reply address. Never relay it.
  if (!body || body.length > 20000 || body.toLowerCase().includes('@' + domain)) return null

  const messageId = typeof mail.MessageId === 'string' && mail.MessageId.trim() ||
    (Array.isArray(mail.Uuid) && mail.Uuid[0])
  if (typeof messageId !== 'string' || !messageId.trim()) return null
  const inboundKey = createHash('sha256').update(JSON.stringify([threadId, from, messageId])).digest('hex')
  return { from, recipient, threadId, body, inboundKey }
}
