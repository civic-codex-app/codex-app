# Deploying Poli on Cloudflare Workers

Poli runs on Cloudflare Workers through the OpenNext adapter
(`@opennextjs/cloudflare`), on the **Workers Paid** plan ($5/month). Supabase
stays where it is. This file is the runbook for the first deploy and the
cutover from Vercel, and the reference for how the pieces fit.

## Why the $5 plan, not Free

Measured locally on 2026-12-20 (`wrangler deploy --dry-run`):

| | Free plan limit | Poli |
|---|---|---|
| Worker size, gzipped | 3,072 KiB | **3,119 KiB** (app code ~2,500 + `next/og` renderer ~600) |
| CPU per request | 10 ms | cache hit ≤16 ms; first render 47–266 ms; share image ~47 ms |

Paid raises these to 10 MiB and 30 s of CPU, and includes 10M requests and
30M CPU-ms a month (then $0.02 per million CPU-ms).

The CPU figures are `workerd`'s process CPU per request on Windows, which
counts in 15.6 ms ticks and includes I/O threads Cloudflare does not bill, so
read them as upper bounds. Wall time on the local Workers preview matched a
Node build of the same commit: first renders 1.4–3.1 s (Node 0.3–3.2 s),
cache hits ~0.1 s. Right after a restart, background revalidation of
`/insights` and `/directory` briefly made first renders take 12–49 s on the
single-threaded local runtime; production spreads that across isolates.

## What runs where

| Piece | Where |
|---|---|
| The app (pages, API routes, middleware) | Worker `poli`, built by `opennextjs-cloudflare build` |
| Static files (`/_next/static`, `public/`) | Workers static assets, served without invoking the Worker |
| ISR pages and `unstable_cache` | R2 bucket `poli-opennext-cache` (`open-next.config.ts`) |
| ISR background revalidation | the Worker calling itself via `WORKER_SELF_REFERENCE` |
| The two crons | Cron Triggers in `wrangler.jsonc` → `custom-worker.ts` → the same `/api/cron/*` routes |
| Photos | R2 bucket `codex` behind `cdn.getpoli.app` (unchanged) |
| Database, auth | Supabase (unchanged) |
| Page-view analytics | Cloudflare Web Analytics (`components/analytics/cloudflare-web-analytics.tsx`) |
| Custom events | our own `analytics_events` table (unchanged) |

## First deploy — step by step

Each step is something only the account owner can do. Nothing here has been
done yet.

### 1. Plan and bucket

1. Cloudflare dashboard → **Workers & Pages** → **Plans** → Workers Paid.
2. Sign Wrangler in and create the cache bucket:
   ```powershell
   npx wrangler login
   npx wrangler r2 bucket create poli-opennext-cache
   ```

*Done 2026-12-21:* Workers Paid is on, and `poli-opennext-cache` exists
(Standard, WNAM) in the same account as the `codex` photo bucket.

### 2. Connect the repo (Workers Builds)

Deploys must build on Cloudflare, **not on a laptop**: OpenNext copies any
`.env*` file it finds into the Worker bundle, and `.env.local` holds the
database password and the service-role key. Workers Builds has no `.env.local`,
so nothing is baked in.

Dashboard → **Workers & Pages** → **Create** → **Import a repository** → this
repo. Then:

- **Project name:** `poli` (must match `name` in `wrangler.jsonc`)
- **Build command:** `pnpm cf:build`
- **Deploy command:** `pnpm exec opennextjs-cloudflare deploy`
  (it also uploads the prerendered pages into the R2 cache)
- **Preview builds:** off until the cutover; until then every other branch,
  `main` included, lacks this setup and would only fail
- **Production branch:** the import form has no branch field and starts a
  build of the default branch (`main`) the moment you click Deploy. Cancel
  it, set Settings → Builds → Production branch to `cloudflare-workers`, then
  push to that branch to start the real build. Switch it back to `main` after
  the PR merges.

*Done 2026-12-21:* Worker `poli` created, connected to
`civic-codex-app/codex-app` through the Cloudflare Workers and Pages GitHub
app (this repo only), production branch `cloudflare-workers`, build token
"poli build token", the five variables below set (secrets encrypted).

**Build variables** (Settings → Build → Variables and secrets). `next build`
inlines `NEXT_PUBLIC_*` and prerenders pages that read Supabase, so these
must exist at build time:

| Name | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | same as `.env.local` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | same as `.env.local` |
| `NEXT_PUBLIC_APP_URL` | `https://getpoli.app` (**not** the `localhost:3000` in `.env.local`) |
| `NEXT_PUBLIC_CF_BEACON_TOKEN` | from step 5; the build works without it |
| `SUPABASE_SERVICE_ROLE_KEY` | same as `.env.local` (secret) |
| `GNEWS_API_KEY` | same as `.env.local` (secret) |

### 3. Runtime secrets

`wrangler.jsonc` already holds the non-secret values. The six secrets go up
in one request straight from `.env.local`, without being printed:

```powershell
node scripts/cf-put-secrets.mjs --without=CRON_SECRET          # dry run: names and lengths only
node scripts/cf-put-secrets.mjs --apply --without=CRON_SECRET
```

It sends `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `GNEWS_API_KEY`,
`R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`, and nothing else
from that file (not `DATABASE_URL`, not the data scripts' API keys). Re-run it
to rotate a value. The Worker must exist first, so run it after the first
build. Until then the site deploys, but every page that renders on request
returns 500 (`supabaseKey is required`); prerendered pages still serve.

**Hold back `CRON_SECRET` until the cutover.** The Cron Triggers go live with
the first deploy, on workers.dev, while Vercel Cron is still running. Without
the secret, `custom-worker.ts` refuses each run and logs why; with it, both
hosts would run daily-topics and weekly-maintenance against the same database.
Step 6 adds it.

### 4. Test on the workers.dev URL

The first build deploys to `https://poli.<your-subdomain>.workers.dev`.

- Browse `/`, a politician, `/issues/<slug>`, `/insights`, `/ballot`.
- Signed out, `/dashboard` and `/admin` must redirect to `/login`, and
  `/api/admin/analytics` must answer 401. That is `middleware.ts` working.
- Sign-in on workers.dev needs that origin in Supabase → Authentication → URL
  Configuration → Redirect URLs (`https://poli.<sub>.workers.dev/**`). Remove
  it after cutover.
- Run the gates against it:
  ```powershell
  node scripts/check-pages.mjs --base=https://poli.<sub>.workers.dev --concurrency=8
  ```

### 5. Web Analytics token

Dashboard → **Analytics & Logs** → **Web Analytics** → add `getpoli.app` →
manual setup → copy the token into the `NEXT_PUBLIC_CF_BEACON_TOKEN` build
variable and rebuild.

### 6. Cutover — do it in one sitting

`getpoli.app`'s DNS is already on Cloudflare (that is how `cdn.getpoli.app`
works), so the cutover is a DNS change, and the iOS app needs no rebuild
(it loads `https://getpoli.app`).

1. In Cloudflare DNS, note and then delete the records pointing `getpoli.app`
   (and `www`, if any) at Vercel.
2. Worker `poli` → Settings → **Domains & Routes** → **Add Custom Domain** →
   `getpoli.app` (and `www.getpoli.app` if it served before). Use a Custom
   Domain, not a Route: the dashboard fetches `/api/representatives` from its
   own origin, which `global_fetch_strictly_public` sends back through the
   Custom Domain.
3. Check the site on `https://getpoli.app`, then **delete or disconnect the
   Vercel project the same day**. Until then Vercel Cron still runs from
   `main`'s old `vercel.json`, and both hosts would start the daily-topics job
   at 12:00 UTC. It skips articles it already stored, but two runs starting in
   the same second can race past that check.
   Once Vercel is gone, give the Worker its cron secret, which step 3 held
   back: `node scripts/cf-put-secrets.mjs --apply`.
4. Merge the PR, then set Workers Builds' production branch to `main`.

Rollback, any time before the Vercel project is deleted: remove the Custom
Domain and restore the DNS records from step 1.

*Done 2026-12-21, steps 1–3:* The Vercel project was deleted first, so
`getpoli.app` and `www` answered Vercel's `404 DEPLOYMENT_NOT_FOUND` for a few
minutes until the domains moved. Six proxied A records were removed:
`getpoli.app`, `www` and `*.getpoli.app`, each to `64.29.17.x` and
`216.198.79.65`. The CAA records, `cdn` (R2) and `_domainconnect` were left.
The Custom Domain refused to attach until those records were gone ("already
has externally managed DNS records"). `getpoli.app` and `www.getpoli.app` are
Custom Domains on `poli`, with a Let's Encrypt certificate; `CRON_SECRET` is
set. Rollback is gone with the Vercel project. Step 4: merged as
civic-codex-app/codex-app#36, and Workers Builds' production branch is `main`.

**The domains live in the dashboard, not in `wrangler.jsonc`, on purpose.**
`wrangler deploy` publishes routes and custom domains only when the config
lists them, so a deploy leaves these two alone. Listing them would make each
deploy replace the domain set (`replace_state=true`), and any `routes` entry
flips the `workers_dev` default to off, taking down the workers.dev address.
If you move them into the config, list both and set `workers_dev` explicitly.

### 7. Crons

Worker → **Settings** → **Triggers** lists both schedules. The Workers
dashboard shows each run under **Logs** (observability is on). A failed run
throws, so it shows as an error. `custom-worker.ts` maps each schedule string
to its route, so a schedule added in `wrangler.jsonc` also needs an entry
there. Cloudflare numbers weekdays 1–7 from Sunday (or `SUN`–`SAT`), so
vercel.json's weekly `0 12 * * 0` is `0 12 * * SUN` here; the API refused
the `0` with "invalid cron string" and failed the first deploy.

### 8. Supabase Free plan

The database was 144 MB on 2026-12-20 (limit 500 MB). Before downgrading
from Pro, check Supabase → Usage → egress against the free 5 GB. The free plan
has no automatic backups, so add a nightly `pg_dump` to R2 at the same time.

## Building locally

```powershell
pnpm cf:build      # next build, then the OpenNext bundle in .open-next/
pnpm cf:preview    # build, seed the local R2 cache, run it in workerd on :8787
```

- **Windows** needs two things, both in place on 2026-12-20:
  - **Developer Mode on** (`start ms-settings:developers`). OpenNext copies
    pnpm's and Turbopack's symlinks, and without it Windows refuses to create
    them (`EPERM ... symlink`). A hoisted pnpm install does not avoid this:
    Turbopack still links externals like `@aws-sdk/client-s3`.
  - **`patches/@opennextjs__aws@4.3.1.patch`.** OpenNext's
    `copyTracedFiles` calls `symlinkSync(target, to)` without a type. Windows
    then guesses from a target that has not been copied yet, makes file links
    to folders, and the bundle step fails with hundreds of
    `Cannot read directory ... Access is denied`. The patch passes `"dir"` or
    `"file"` from the original link; every other platform ignores the
    argument, so Workers Builds is unaffected. When an `@opennextjs/cloudflare`
    upgrade moves `@opennextjs/aws` off 4.3.1, pnpm will report the patch
    unused: check whether upstream now passes a type before re-making it.
  Or use WSL, or rely on Workers Builds, which builds on Linux.
- Never deploy a local build: see step 2.
- `pnpm cf:typegen` regenerates `cloudflare-env.d.ts` after any binding change
  in `wrangler.jsonc`. That file and `custom-worker.ts` are type-checked by
  `tsconfig.worker.json`, apart from the app, because Workers' runtime types
  make `Response.json()` return `unknown` everywhere.

## Differences from Vercel worth knowing

- **`middleware.ts`, not `proxy.ts`.** Next 16's `proxy.ts` always runs on
  Node.js, which OpenNext on Workers supports only experimentally. The Edge
  `middleware.ts` is the supported path. See the comment in the file.
- **Visitor IP and location** come from Cloudflare (`cf-connecting-ip`,
  `request.cf`), through `lib/utils/request-meta.ts`. The rate limiter and
  poll de-duping key on that IP; if it ever reads "unknown", every visitor
  shares one bucket.
- **No `export const runtime = 'edge'` in routes.** OpenNext runs every route
  in one Node-compatible server bundle; an Edge-runtime route is left out and
  answers 500 (`Cannot read properties of undefined (reading 'default')`).
  The three share-image routes had it and lost it in the move. `middleware.ts`
  is the exception: it is meant to be Edge.
- **`next/image` is not optimized.** There is no Images binding; public images
  are already `unoptimized` and served from R2 as WebP.
- **No on-demand revalidation.** Nothing calls `revalidateTag`; add a D1 tag
  cache in `open-next.config.ts` with the first one.
