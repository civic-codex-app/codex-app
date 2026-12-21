import { getCloudflareContext } from '@opennextjs/cloudflare'

/**
 * Who sent this request, as the edge saw it. One place for this, because four
 * call sites read it four ways and all of them read Vercel's headers.
 *
 * On Cloudflare the visitor's address is `cf-connecting-ip`, set on every
 * request. `x-forwarded-for` and `x-real-ip` are kept as fallbacks for
 * `next dev` and any other host. If all three are missing the answer is
 * "unknown" — and since the rate limiter keys on this, a host that strips them
 * puts every visitor in one bucket. That is the failure to watch for when
 * changing hosts again.
 */
export function clientIp(request: Request): string {
  const h = request.headers
  return (
    h.get('cf-connecting-ip')?.trim() ||
    h.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    h.get('x-real-ip')?.trim() ||
    'unknown'
  )
}

export interface VisitorGeo {
  city: string | null
  /** ISO 3166-2 subdivision code, e.g. "CA" — what Vercel's region header held. */
  region: string | null
  /** ISO 3166-1 alpha-2, e.g. "US". */
  country: string | null
}

/**
 * The visitor's approximate location, for the admin analytics dashboard.
 *
 * On Workers this is `request.cf`, which OpenNext exposes through
 * `getCloudflareContext()`; it needs no dashboard setting. Outside Workers
 * (`next dev`) that call throws, and the `cf-ip*` headers are the fallback:
 * `cf-ipcountry` is on by default, city and region only when the zone's
 * "Add visitor location headers" Managed Transform is enabled.
 */
export function visitorGeo(request: Request): VisitorGeo {
  try {
    const cf = getCloudflareContext().cf as
      | { city?: string; regionCode?: string; country?: string }
      | undefined
    if (cf) {
      return { city: cf.city ?? null, region: cf.regionCode ?? null, country: cf.country ?? null }
    }
  } catch {
    // Not running on Workers.
  }
  const h = request.headers
  const country = h.get('cf-ipcountry')
  return {
    city: h.get('cf-ipcity'),
    region: h.get('cf-region-code'),
    // "XX" is Cloudflare's "unknown"; "T1" is Tor.
    country: country && country !== 'XX' && country !== 'T1' ? country : null,
  }
}

/** A short, salted hash of the client IP, for anonymous grouping. */
export async function ipHash(request: Request): Promise<string> {
  const data = new TextEncoder().encode(clientIp(request) + 'poli-salt')
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 16)
}
