#!/usr/bin/env node
/**
 * Uploads the Worker's runtime secrets from .env.local to Cloudflare without
 * printing them.
 *
 * Dry-run by default: lists each name it would send and whether .env.local
 * has a value for it. `--apply` sends them in one `wrangler secret bulk`
 * request, piped over stdin, so no value reaches the command line, a file or
 * the terminal.
 *
 * Only the names in SECRETS are sent. .env.local also holds DATABASE_URL (the
 * Postgres password) and API keys only the data scripts use; none of those
 * belong on the Worker. Add a name here only when app code reads it at
 * runtime (`grep -rho "process\.env\.[A-Z_]*" app components lib`).
 *
 * The Worker has to exist first, so run this after the first Workers Build.
 * Re-running overwrites the values, which is how to rotate one.
 *
 * `--without=NAME[,NAME]` holds names back. Until the DNS cutover, hold back
 * CRON_SECRET: the Worker's Cron Triggers are live as soon as it deploys, and
 * with the secret set they would run daily-topics and weekly-maintenance
 * alongside Vercel's copies. Without it, custom-worker.ts refuses each run.
 *
 *   node scripts/cf-put-secrets.mjs            # dry run
 *   node scripts/cf-put-secrets.mjs --apply --without=CRON_SECRET   # before cutover
 *   node scripts/cf-put-secrets.mjs --apply                         # at cutover
 */
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SECRETS = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'CRON_SECRET',
  'GNEWS_API_KEY',
  'R2_ENDPOINT',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
]
const apply = process.argv.includes('--apply')
const without = (process.argv.find((a) => a.startsWith('--without='))?.slice('--without='.length) ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
const unknown = without.filter((name) => !SECRETS.includes(name))
if (unknown.length) {
  console.error(`✗ --without names something this script never sends: ${unknown.join(', ')}`)
  process.exit(1)
}
const sending = SECRETS.filter((name) => !without.includes(name))

function parseEnv(text) {
  const out = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!m) continue
    let value = m[2].trim()
    const quote = value[0]
    if ((quote === '"' || quote === "'") && value.endsWith(quote) && value.length > 1) {
      value = value.slice(1, -1)
    } else {
      value = value.replace(/\s+#.*$/, '') // unquoted trailing comment, as dotenv reads it
    }
    out[m[1]] = value
  }
  return out
}

const env = parseEnv(readFileSync(path.join(ROOT, '.env.local'), 'utf8'))

const problems = []
for (const name of SECRETS) {
  if (!sending.includes(name)) {
    console.log(`held     ${name} (--without)`)
    continue
  }
  const value = env[name]
  if (!value) problems.push(`${name} is missing or empty in .env.local`)
  console.log(`${value ? 'ok     ' : 'MISSING'}  ${name}${value ? ` (${value.length} chars)` : ''}`)
}
if (sending.includes('R2_ENDPOINT') && env.R2_ENDPOINT && !/^https:\/\//.test(env.R2_ENDPOINT)) {
  problems.push('R2_ENDPOINT does not start with https://')
}
if (sending.includes('CRON_SECRET') && env.CRON_SECRET && env.CRON_SECRET.length < 16) {
  problems.push('CRON_SECRET is shorter than 16 characters; the cron routes are guarded by it alone')
}
if (problems.length) {
  for (const p of problems) console.error(`\n✗ ${p}`)
  process.exit(1)
}

if (!apply) {
  console.log(`\nDry run: nothing sent. Re-run with --apply to upload these ${sending.length} to the Worker.`)
  process.exit(0)
}

const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
const wranglerEnv = { ...process.env, WRANGLER_HIDE_BANNER: 'true' }

// Piping the secrets in makes wrangler treat `secret bulk` as non-interactive,
// and a non-interactive run refuses outright when the stored OAuth sign-in
// needs renewing ("it's necessary to set a CLOUDFLARE_API_TOKEN"). `whoami`,
// run first with the terminal attached, renews it.
if (!process.env.CLOUDFLARE_API_TOKEN) {
  const who = spawnSync(process.execPath, [WRANGLER, 'whoami'], {
    cwd: ROOT,
    stdio: ['inherit', 'pipe', 'pipe'],
    env: wranglerEnv,
    encoding: 'utf8',
  })
  if (who.status !== 0 || !/You are logged in/.test(who.stdout)) {
    console.error('\n✗ Wrangler is not signed in to Cloudflare. Run `npx wrangler login`, then re-run this.')
    process.exit(1)
  }
}

const payload = JSON.stringify(Object.fromEntries(sending.map((name) => [name, env[name]])))
const result = spawnSync(process.execPath, [WRANGLER, 'secret', 'bulk'], {
  cwd: ROOT,
  input: payload,
  stdio: ['pipe', 'inherit', 'inherit'],
  env: wranglerEnv,
})
process.exit(result.status ?? 1)
