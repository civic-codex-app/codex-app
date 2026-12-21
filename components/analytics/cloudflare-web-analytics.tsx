import Script from 'next/script'

/**
 * Cloudflare Web Analytics: page views and Core Web Vitals, free, no cookies.
 * Replaces Vercel Analytics and Speed Insights.
 *
 * Renders nothing until NEXT_PUBLIC_CF_BEACON_TOKEN is set (Cloudflare
 * dashboard → Analytics & Logs → Web Analytics → add getpoli.app → "Manual
 * setup" gives the token). It is a NEXT_PUBLIC_ variable, so it is inlined at
 * build time: set it in the build environment, not only as a Worker secret.
 *
 * `spa: true` makes the beacon count client-side navigations. Vercel's
 * component dropped /admin page views; this beacon has no per-URL filter, so
 * admin pages are counted here. Custom events are not supported by Cloudflare
 * and go only to our own analytics_events table (lib/utils/analytics.ts).
 */
export function CloudflareWebAnalytics() {
  const token = process.env.NEXT_PUBLIC_CF_BEACON_TOKEN
  if (!token) return null
  return (
    <Script
      defer
      src="https://static.cloudflareinsights.com/beacon.min.js"
      data-cf-beacon={JSON.stringify({ token, spa: true })}
      strategy="afterInteractive"
    />
  )
}
