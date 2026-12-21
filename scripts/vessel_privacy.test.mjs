import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import { PUBLIC_VESSEL_COLUMNS, publicVesselExtras } from '../lib/vessel-public.ts'

test('public vessel lookup and Supabase grants agree and exclude contact data', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261221072000_vessel_contact_privacy.sql', import.meta.url), 'utf8')
  const columns = PUBLIC_VESSEL_COLUMNS.split(/,\s*/)
  const grant = sql.match(/grant select \(([\s\S]*?)\) on public.vessels/)[1].trim().split(/,\s*/)
  assert.deepEqual(grant, [...columns, 'organization_id'])
  for (const key of ['email', 'contact_email', 'contact', 'phone', 'photo_details', 'notes', 'nav_satcomm', 'url_schedule']) {
    assert.ok(!columns.includes(key), key)
  }
  assert.match(sql, /revoke select on public.vessels from public, anon, authenticated/)
  const messaging = readFileSync(new URL('../supabase/migrations/20261221070658_message_email_replies.sql', import.meta.url), 'utf8')
  assert.match(messaging, /revoke all on public.messages from anon, authenticated, public/)
})

test('legacy text and photo attribution keep useful info without emails or audit fields', () => {
  const output = publicVesselExtras({
    notes: 'Call or email <admin+ops@example.org>',
    nav_satcomm: 'VHF, radio@example.org',
    photo_details: [{ url: 'boat.jpg', credit: 'Institute', source: 'https://example.org/boat',
      uploaded_by: 'staff@example.org', rights_asserted_at: 'private', extra: 'private' }],
  })
  assert.doesNotMatch(JSON.stringify(output), /@|uploaded_by|private/)
  assert.match(output.nav_satcomm, /VHF/)
  assert.deepEqual(output.photo_details, [{ url: 'boat.jpg', credit: 'Institute', source: 'https://example.org/boat' }])
  assert.deepEqual(publicVesselExtras(null), { photo_details: null, notes: null, nav_satcomm: null })
})

test('the editor requires an active membership and protects routing until review', async () => {
  let user = null
  const rows = {
    profiles: [{ id: 'admin', is_admin: true }],
    vessel_operators: [{ user_id: 'operator', vessel_id: 7, status: 'pending', confirmed_at: null }],
    vessels: [{ id: 7, name: 'Demo', email: 'legacy@example.org', contact_email: 'team@example.org',
      photo_details: [{ url: 'demo.jpg', uploaded_by: 'staff@example.org' }] }],
  }
  function from(table) {
    let values = rows[table], cols
    return {
      select(fields) { cols = fields.split(/,\s*/); return this },
      eq(key, value) { values = values.filter(row => row[key] === value); return this },
      single() { return { data: values[0] && Object.fromEntries(Object.entries(values[0]).filter(([key]) => cols.includes(key))) } },
      maybeSingle() { return this.single() },
    }
  }
  const deps = {
    'next/server': { NextResponse: Response },
    '@/lib/supabase-server': { getServerUser: async () => user },
    '@/lib/supabase-admin': { supabaseAdmin: { from } },
    '@/lib/vessel-public': { PUBLIC_VESSEL_COLUMNS, publicVesselExtras },
  }
  const src = readFileSync(new URL('../app/api/vessels/[id]/edit/route.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const api = {}
  new Function('require', 'exports', outputText)(id => deps[id], api)
  const request = (id = '7') => api.GET(null, { params: { id } })
  assert.equal((await request()).status, 401)
  user = { id: 'operator' }
  assert.equal((await request()).status, 403)
  rows.vessel_operators[0].status = 'active'
  assert.equal((await request('8')).status, 403)
  const unconfirmed = await request()
  assert.equal(unconfirmed.status, 200)
  assert.doesNotMatch(await unconfirmed.text(), /@|contact_email|uploaded_by/)
  rows.vessel_operators[0].confirmed_at = '2026-01-01'
  const confirmed = await request()
  assert.equal(confirmed.headers.get('cache-control'), 'private, no-store')
  assert.equal((await confirmed.json()).contact_email, 'team@example.org')
  rows.vessel_operators[0].status = 'suspended'
  assert.equal((await request()).status, 403)
  user = { id: 'admin' }
  assert.equal((await (await request()).json()).contact_email, 'team@example.org')
})
