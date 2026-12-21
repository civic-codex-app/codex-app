import { createServiceRoleClient } from '@/lib/supabase/service-role'
import { ipHash as hashClientIp } from '@/lib/utils/request-meta'

/**
 * Track a server-side event to our Supabase analytics (the admin dashboard).
 * Use in API routes, server actions, and server components.
 *
 * This also sent each event to Vercel Analytics until the move to Cloudflare.
 * Cloudflare Web Analytics has no custom events, so `analytics_events` is now
 * the only record of them.
 */
export async function trackServerEvent(
  name: string,
  data?: Record<string, string | number | boolean | null>,
  options?: {
    userId?: string
    sessionId?: string
    pagePath?: string
    request?: Request
  }
) {
  const { userId, sessionId, pagePath, request } = options ?? {}

  try {
    const supabase = createServiceRoleClient()

    // Extract info from request if provided
    let userAgent: string | undefined
    let ipHash: string | undefined
    let referrer: string | undefined

    if (request) {
      userAgent = request.headers.get('user-agent') ?? undefined
      referrer = request.headers.get('referer') ?? undefined

      // Hash the IP for anonymous grouping (privacy-preserving)
      ipHash = await hashClientIp(request)
    }

    await supabase.from('analytics_events').insert({
      event_name: name,
      event_data: data ?? {},
      user_id: userId ?? null,
      session_id: sessionId ?? null,
      page_path: pagePath ?? null,
      user_agent: userAgent ?? null,
      ip_hash: ipHash ?? null,
      referrer: referrer ?? null,
    })
  } catch (err) {
    console.error('Failed to track server event:', err)
  }
}
