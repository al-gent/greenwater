import { supabaseAdmin as db } from '@/lib/supabase-admin'
import { notifyAdmins } from '@/lib/admin-notify'
import { sendEmail, conversationEmail, newMessageAdminEmail, unroutedInquiryAdminEmail } from '@/lib/brevo'
import { replyAddress, type Participant } from '@/lib/message-email'

export function wantsMessageEmails(prefs: unknown): boolean {
  return (prefs as Record<string, unknown> | null)?.messages !== false
}

type Root = {
  id: string
  vessel_id: number
  author_id: string
  notified_email?: string | null
  notified_via?: string | null
  delivery_status?: string | null
}
type Profile = {
  id: string
  email: string | null
  first_name: string | null
  last_name: string | null
  notification_prefs: unknown
}

function participant(profile: Profile, role: Participant['role']): Participant {
  return {
    role, id: profile.id, email: profile.email?.trim().toLowerCase() ?? '',
    name: [profile.first_name, profile.last_name].filter(Boolean).join(' '),
    muted: !wantsMessageEmails(profile.notification_prefs),
  }
}

export async function findThread(id: string) {
  const { data, error } = await db.from('messages')
    .select('id,vessel_id,author_id,notified_email,notified_via,delivery_status')
    .eq('id', id).eq('thread_id', id).maybeSingle()
  if (error) throw error
  return data as Root | null
}

// Resolve both sides anew on every send and every email reply. A removed
// member's old alias must never confer access to the current conversation.
export async function conversation(root: Root, first = false) {
  const [{ data: vessel, error: vesselError }, { data: memberships, error: membershipError }] = await Promise.all([
    db.from('vessels')
      .select('name,email,contact_email,contact,operator_name,owner,url_ship,url_operator,country,port_city,port_state,imo_number,mmsi,call_sign,operator_add1,operator_add2,operator_add3')
      .eq('id', root.vessel_id).single(),
    db.from('vessel_operators').select('user_id,status').eq('vessel_id', root.vessel_id)
      .in('status', ['active', 'suspended']),
  ])
  if (vesselError || membershipError) throw vesselError || membershipError
  const { data: people, error } = await db.from('profiles')
    .select('id,email,first_name,last_name,institution,title,notification_prefs')
    .in('id', [root.author_id, ...memberships.map(m => m.user_id)])
  if (error) throw error
  const profile = people.find(p => p.id === root.author_id)
  if (!profile) throw new Error('Missing researcher profile')
  const scientist = participant(profile, 'scientist')
  const active = memberships.filter(m => m.status === 'active')
  const operators = people
    .filter(p => p.id !== root.author_id && active.some(m => m.user_id === p.id))
    .map(p => participant(p, 'operator'))
  const contact = [vessel.email, vessel.contact_email]
    .map(s => s?.trim().toLowerCase()).find(s => s && /^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(s))
  // Never bypass a mute, suspension or change of contact by falling back
  // to an address from the public listing on an existing conversation.
  const originalContact = root.notified_via === 'vessel_email' &&
    contact === root.notified_email?.toLowerCase() && !['bounced','blocked','spam'].includes(root.delivery_status ?? '')
  if (!memberships.length && contact && contact !== scientist.email && (first || originalContact)) {
    operators.push({ id: null, role: 'operator', name: vessel.contact?.trim() ?? '', email: contact, muted: false })
  }
  const affiliation = [profile.title, profile.institution].filter(Boolean).join(', ')
  return { root, first, vessel, scientist, operators, affiliation, claimed: active.length > 0 }
}

type Conversation = Awaited<ReturnType<typeof conversation>>
type Message = { body: string; start_date?: string | null; end_date?: string | null }
const site = (process.env.NEXT_PUBLIC_SITE_URL || 'https://vesselconnect.org').replace(/\/$/, '')
const adminUrl = site + '/dashboard?tab=admin:messages'

function vesselDetails({ vessel: v, root }: Conversation): [string, string][] {
  return [
    ['Vessel', site + '/vessels/' + root.vessel_id], ['Operator', v.operator_name], ['Owner', v.owner],
    ['Contact person', v.contact], ['Operator address', [v.operator_add1, v.operator_add2, v.operator_add3].filter(Boolean).join(', ')],
    ['Home port', [v.port_city, v.port_state, v.country].filter(Boolean).join(', ')],
    ['Vessel website', v.url_ship], ['Operator website', v.url_operator],
    ['IMO', String(v.imo_number ?? '')], ['MMSI', String(v.mmsi ?? '')], ['Call sign', v.call_sign],
  ]
}

async function notify(ctx: Conversation, sender: Participant, message: Message) {
  const { root, first, vessel, scientist, operators } = ctx
  const fromScientist = sender.role === 'scientist'
  const from = sender.name || (fromScientist ? 'A researcher' : 'The vessel operator')
  const affiliation = fromScientist ? ctx.affiliation : ''
  const recipients = (fromScientist ? operators : [scientist]).filter(p =>
    !p.muted && p.email && p.email !== sender.email)
  const subject = (first ? 'New inquiry about ' : 'New message about ') + vessel.name
  const dates = [message.start_date, message.end_date].filter(Boolean).join(' – ')
  const sent = await Promise.all(recipients.map(async person => {
    const replyTo = replyAddress(root.id, person)
    try {
      const ok = await sendEmail({
        to: person.email, replyTo, subject: subject.replace(/[\r\n]/g, ' '),
        html: conversationEmail({
          from, affiliation, to: person.name, vessel: vessel.name, vesselId: root.vessel_id,
          first, dates, site, body: message.body, guest: !person.id, replyEnabled: !!replyTo,
        }),
        tags: first && !person.id ? ['inquiry-' + root.id] : undefined,
      })
      return ok ? person.email : null
    } catch {
      console.error('Message email failed for thread', root.id)
      return null
    }
  }))
  const delivered = sent.filter(Boolean)
  const muted = fromScientist ? operators.length > 0 && operators.every(p => p.muted) : scientist.muted
  const unrouted = !muted && !delivered.length
  if (first) {
    const { error } = await db.from('messages').update({
      notified_via: muted ? null : unrouted ? 'unrouted' : ctx.claimed ? 'operator' : 'vessel_email',
      notified_email: delivered.join(', ') || null,
    }).eq('id', root.id)
    if (error) throw error
    // A fast delivery webhook may already have replaced 'sent'.
    if (delivered.length) {
      const { error } = await db.from('messages').update({ delivery_status: 'sent' }).eq('id', root.id).is('delivery_status', null)
      if (error) throw error
    }
  }
  const action = fromScientist ? 'messaged' : 'replied about'
  const needsHelp = unrouted || delivered.length < recipients.length
  await notifyAdmins('messages',
    (from + ' ' + action + ' ' + vessel.name + (needsHelp ? ' — needs hand-routing' : '')).replace(/[\r\n]/g, ' '),
    unrouted && fromScientist
      ? unroutedInquiryAdminEmail(vessel.name, from, affiliation, message.body, adminUrl, vesselDetails(ctx))
      : newMessageAdminEmail(vessel.name, from, sender.role, message.body, adminUrl))
}

// The insert also updates the thread status via the database trigger.
// Await notifications before returning so a serverless freeze can't drop them.
export async function postMessage(ctx: Conversation, author: Participant, message: Message, inboundKey?: string) {
  const { root } = ctx
  const { data, error } = await db.from('messages').insert({
    ...(ctx.first ? { id: root.id } : {}),
    thread_id: root.id, vessel_id: root.vessel_id, author_id: author.id, author_role: author.role,
    ...message, inbound_key: inboundKey,
  }).select('id,thread_id,vessel_id,author_id,author_role,body,start_date,end_date,status,created_at').single()
  if (error) {
    if (inboundKey && error.code === '23505') return null
    throw error
  }
  try {
    await notify(ctx, author, message)
  } catch {
    console.error('Message saved but notification failed for thread', root.id)
  }
  return data
}
