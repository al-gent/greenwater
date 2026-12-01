/**
 * Fails if app or script code imports a package that isn't declared in
 * package.json. Undeclared packages only resolve by accident as transitive
 * deps, and vanish when an unrelated dependency changes (dotenv disappeared
 * with Nuxt in Dec 2026 and broke the GFW sync). Run in CI.
 */
import fs from 'node:fs'
import path from 'node:path'
import { builtinModules } from 'node:module'

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const declared = new Set([
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.devDependencies ?? {}),
  'server-only', // provided by Next.js
])
const builtins = new Set(builtinModules)
const roots = ['app', 'components', 'lib', 'scripts', 'middleware.ts']
const importRe = /(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm

function* files(p) {
  if (!fs.existsSync(p)) return
  if (fs.statSync(p).isFile()) { if (/\.(m?js|cjs|tsx?)$/.test(p)) yield p; return }
  for (const entry of fs.readdirSync(p)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    yield* files(path.join(p, entry))
  }
}

const problems = []
for (const root of roots) {
  for (const file of files(root)) {
    for (const [, spec] of fs.readFileSync(file, 'utf8').matchAll(importRe)) {
      if (/^(\.|\/|@\/|node:)/.test(spec)) continue
      const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
      if (!builtins.has(name) && !declared.has(name)) problems.push(`${file}: '${spec}'`)
    }
  }
}

if (problems.length) {
  console.error('Imports of packages not declared in package.json:\n  ' + problems.join('\n  '))
  process.exit(1)
}
console.log('All imported packages are declared in package.json.')
