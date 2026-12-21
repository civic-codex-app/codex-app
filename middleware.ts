import { type NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/middleware'

/**
 * This is `middleware.ts`, not Next 16's `proxy.ts`, on purpose.
 *
 * `proxy.ts` always runs on the Node.js runtime, and the OpenNext Cloudflare
 * adapter only supports Node.js middleware experimentally ("not officially
 * maintained ... use at your own risk", @opennextjs/cloudflare 1.21). This
 * file is the only thing enforcing the /dashboard, /account, /following and
 * /admin redirects (and the /api/admin 401/403 layer), so it stays on the
 * supported path: `middleware.ts` on the Edge runtime, which Next 16 still
 * honours though it calls it deprecated. `updateSession` uses only web APIs.
 *
 * Revisit when OpenNext supports Node.js middleware, or Next removes this
 * convention, whichever comes first.
 */
export async function middleware(request: NextRequest) {
  return await updateSession(request)
}

export const config = {
  matcher: [
    /*
     * Only run middleware on routes that need auth checks:
     * - /dashboard, /admin, /account, /following, /onboarding (protected)
     * - /login, /signup (redirect if already authenticated)
     * - /api routes that need session refresh
     * Public pages skip middleware entirely for faster loads.
     */
    '/dashboard/:path*',
    '/admin/:path*',
    '/account/:path*',
    '/following/:path*',
    '/onboarding/:path*',
    '/login',
    '/signup',
    '/api/:path*',
  ],
}
