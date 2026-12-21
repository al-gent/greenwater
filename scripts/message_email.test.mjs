import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as crypto from 'node:crypto'
import ts from 'typescript'

const domain = 'reply.example.org'
const secret = 'a'.repeat(32)
const researcher = { id: 's', first_name: 'Researcher', email: 'research@example.org' }
const operator = { id: 'o', first_name: 'Captain', email: 'captain@example.org' }

function harness() {
  const env = { MESSAGE_REPLY_DOMAIN: domain, MESSAGE_REPLY_KEY: 'b'.repeat(32), BREVO_INBOUND_SECRET: secret }
  const mail = [], admins = []
  const rows = {
    vessels: [{ id: 711, name: 'Martin', email: 'guest@example.org', contact: 'Guest' }],
    profiles: [{...researcher}, {...operator}], vessel_operators: [], messages: [],
  }
  // Mock only persistence, user sessions and mail transport. Exercise the
  // actual API handlers, recipient resolution, templates and inbound parser.
  function from(table) {
    let values = rows[table], update, insert
    const q = {
      select: () => q,
      eq: (k,v) => { values = values.filter(row => row[k] === v); return q },
      is: (k,v) => { values = values.filter(row => (row[k] ?? null) === v); return q },
      in: (k,vs) => { values = values.filter(row => vs.includes(row[k])); return q },
      order: () => q,
      update: patch => { update = patch; return q },
      insert: row => { insert = row; return q },
      async single() {
        if (!insert) return { data: values[0] }
        if (insert.inbound_key && values.some(m => m.inbound_key === insert.inbound_key)) {
          return { error: { code: '23505' } }
        }
        const data = { id: crypto.randomUUID(), ...insert }
        values.push(data)
        return { data }
      },
      maybeSingle: () => q.single(),
      then(resolve) {
        if (update) values.forEach(row => Object.assign(row, update))
        resolve({ data: values })
      },
    }
    return q
  }
  let user = researcher
  const deps = {
    'node:crypto': crypto,
    'next/server': { NextResponse: Response },
    '@/lib/supabase-server': { getServerUser: async () => user },
    '@/lib/supabase-admin': { supabaseAdmin: { from } },
    '@/lib/operators': { canOperateVessel: async id => rows.vessel_operators.some(m => m.user_id === id && m.status === 'active') },
    '@/lib/admin-notify': { notifyAdmins: async (...args) => admins.push(args) },
  }
  function load(file) {
    const { outputText } = ts.transpileModule(readFileSync(new URL('../' + file + '.ts', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const exports = {}
    new Function('require', 'exports', 'process', outputText)(name => {
      assert.ok(Object.hasOwn(deps, name), name)
      return deps[name]
    }, exports, {env})
    return exports
  }
  deps['@/lib/brevo'] = { ...load('lib/brevo'), sendEmail: async opts => { mail.push(opts); return true } }
  deps['@/lib/message-email'] = load('lib/message-email')
  deps['@/lib/message-notify'] = load('lib/message-notify')
  const listing = load('app/api/messages/route').POST
  const dashboard = load('app/api/messages/[threadId]/reply/route').POST
  const inbound = load('app/api/webhooks/brevo/inbound/route').POST
  const request = (payload, key = secret) => new Request('https://test.invalid', {
    method: 'POST', headers: { 'x-inbound-secret': key }, body: JSON.stringify(payload),
  })
  return {
    env, mail, rows, admins,
    as(person) { user = person },
    inquiry: () => listing(request({ vessel_id: 711, body: 'Is <March> available?', start_date: '2027-03-01' })),
    reply: () => dashboard(request({ body: 'Next week?' }), { params: { threadId: rows.messages[0].id } }),
    receive: (items, key) => inbound(request({items}, key)),
  }
}

function email(notification, overrides = {}) {
  return {
    Recipients: [notification.replyTo], From: { Address: notification.to.toUpperCase() },
    MessageId: '<' + crypto.randomUUID() + '@mail.example>',
    ExtractedMarkdownMessage: 'Yes <b>indeed</b>\n\nOn Tuesday someone wrote:\n> old',
    ExtractedMarkdownSignature: 'Private <direct@example.org>', ...overrides,
  }
}

test('guest and researcher can exchange messages by email and in the original web thread', async () => {
  const h = harness()
  assert.equal((await h.inquiry()).status, 201)
  const guest = h.mail[0]
  assert.equal(guest.to, 'guest@example.org')
  assert.match(guest.replyTo, /^[0-9a-f]{64}@reply\.example\.org$/)
  assert.match(guest.html, /No account needed/)
  assert.match(guest.html, /2027-03-01/)
  assert.match(guest.html, /&lt;March&gt;/)
  assert.doesNotMatch(guest.html, /research@example/)
  const reply = email(guest)
  assert.equal((await h.receive([reply, reply])).status, 200)
  assert.equal(h.mail.length, 2)
  assert.equal(h.rows.messages[1].author_id, null)
  assert.equal(h.rows.messages[1].author_role, 'operator')
  assert.equal(h.rows.messages[1].body, 'Yes <b>indeed</b>')
  const scientist = h.mail[1]
  assert.equal(scientist.to, researcher.email)
  assert.notEqual(scientist.replyTo, guest.replyTo)
  assert.doesNotMatch(scientist.html, /guest@example|direct@example|<b>|old/)
  assert.match(scientist.html, /&lt;b&gt;/)
  assert.doesNotMatch(h.admins[1][2], /<b>/)
  await h.receive([email(scientist, { Recipients: [{ Address: scientist.replyTo }] })])
  assert.equal(h.rows.messages[2].author_id, researcher.id)
  assert.equal((await h.reply()).status, 200)
  await h.inquiry()
  assert.equal(h.mail.length, 5)
  assert.ok(h.mail.slice(2).every(m => m.replyTo === guest.replyTo && m.to === guest.to))
  assert.ok(h.rows.messages.every(m => m.thread_id === h.rows.messages[0].id))
  assert.equal(h.admins.length, 5)
})

test('reject unauthorized, wrong address, forged, spam, auto-replies and stale contacts', async () => {
  const h = harness()
  await h.inquiry()
  const base = email(h.mail[0])
  assert.equal((await h.receive([base], 'wrong')).status, 401)
  assert.equal((await h.receive(null)).status, 400)
  const wrong = h.mail[0].replyTo.replace(/.(?=@)/, c => c === 'a' ? 'b' : 'a')
  await h.receive([
    null, { ...base, From: { Address: 'other@example.org' } },
    { ...base, From: { Address: researcher.email } },
    { ...base, Recipients: [wrong] }, { ...base, Recipients: [], To: base.Recipients },
    { ...base, Recipients: [...base.Recipients, wrong] }, { ...base, Spam: {Score: 8} },
    { ...base, Headers: { 'Auto-Submitted': 'auto-replied' } }, { ...base, Subject: 'Out of office' },
    { ...base, ExtractedMarkdownMessage: '', RawTextBody: 'signature' },
    { ...base, ExtractedMarkdownMessage: h.mail[0].replyTo },
    { ...base, MessageId: null }, { ...base, ExtractedMarkdownMessage: 'x'.repeat(20001) },
  ])
  h.rows.vessels[0].email = 'changed@example.org'
  await h.receive([base])
  assert.equal(h.rows.messages.length, 1)
  await h.reply()
  assert.equal(h.mail.length, 1)
  assert.match(h.admins.at(-1)[1], /hand-routing/)
})

test('claimed vessels honor membership changes, separate recipients and mutes', async () => {
  const h = harness()
  h.rows.vessel_operators.push({ vessel_id: 711, status: 'active', user_id: operator.id })
  h.rows.profiles.push({ id:'other', email:'other@example.org' })
  h.rows.vessel_operators.push({ vessel_id:711, status:'active', user_id:'other' })
  await h.inquiry()
  assert.equal(h.mail.length, 2)
  assert.notEqual(h.mail[0].replyTo, h.mail[1].replyTo)
  assert.equal(h.mail[0].to, operator.email)
  await h.receive([email(h.mail[0])])
  assert.equal(h.rows.messages[1].author_id, operator.id)
  assert.equal(h.mail[2].to, researcher.email)
  h.rows.profiles[0].notification_prefs = {messages:false}
  h.as(operator)
  await h.reply()
  assert.equal(h.mail.length, 3)
  h.rows.vessel_operators[0].status = 'suspended'
  assert.equal((await h.reply()).status, 403)
  await h.receive([email(h.mail[0])])
  assert.equal(h.rows.messages.length, 3)
  h.rows.profiles[2].notification_prefs = {messages:false}
  h.as(researcher)
  await h.reply()
  assert.equal(h.mail.length, 3)
})

test('a new claim invalidates the old guest alias, no configuration never advertises replies', async () => {
  const h = harness()
  await h.inquiry()
  h.rows.vessel_operators.push({ vessel_id: 711, status: 'active', user_id: operator.id })
  await h.receive([email(h.mail[0])])
  assert.equal(h.rows.messages.length, 1)
  delete h.env.MESSAGE_REPLY_KEY
  assert.equal((await h.receive([])).status, 503)
  await h.reply()
  assert.equal(h.mail[1].to, operator.email)
  assert.equal(h.mail[1].replyTo, undefined)
  assert.doesNotMatch(h.mail[1].html, /Reply to this email/)
})
