import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Prerender a standalone document so the same URL works on VesselConnect
// and in an iframe without the marketplace navigation or sign-in scripts.
export const dynamic = 'force-static'

export async function GET() {
  const html = await readFile(join(process.cwd(), 'app/research/ccfrp/index.html'), 'utf8')
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Robots-Tag': 'noindex',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; object-src 'none'; form-action 'none'",
    },
  })
}
