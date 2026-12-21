import { NextRequest, NextResponse } from 'next/server'
import { clientIp } from '@/lib/utils/request-meta'

/**
 * In-memory sliding window rate limiter, per isolate.
 * Resets whenever the isolate does — basic protection, not a quota.
 */

interface RateLimitConfig {
  windowMs: number
  maxRequests: number
}

/** 60 requests per minute — public read endpoints */
export const PUBLIC_READ: RateLimitConfig = { windowMs: 60_000, maxRequests: 60 }

/** 10 requests per minute — expensive operations (match, delete account) */
export const EXPENSIVE_OP: RateLimitConfig = { windowMs: 60_000, maxRequests: 10 }

/** 30 requests per minute — write operations */
export const WRITE_OP: RateLimitConfig = { windowMs: 60_000, maxRequests: 30 }

const store = new Map<string, number[]>()

// Drop stale entries at most once a minute, inline on the request path.
//
// This used to be a setInterval started from the first request. On Workers a
// timer belongs to the request that created it and is cancelled when that
// request ends, so the sweep would never have run again — and the flag below
// it stopped it being rescheduled — leaving every IP ever seen in memory.
let lastSweep = 0
function sweep(now: number) {
  if (now - lastSweep < 60_000) return
  lastSweep = now
  for (const [key, timestamps] of store) {
    const filtered = timestamps.filter(t => now - t < 120_000)
    if (filtered.length === 0) store.delete(key)
    else store.set(key, filtered)
  }
}

type RateLimitResult =
  | { success: true }
  | { success: false; response: NextResponse }

export function rateLimit(
  request: NextRequest,
  config: RateLimitConfig,
  keyPrefix?: string,
): RateLimitResult {
  const now = Date.now()
  sweep(now)

  const ip = clientIp(request)
  const route = keyPrefix ?? new URL(request.url).pathname
  const key = `${ip}:${route}`
  const windowStart = now - config.windowMs

  const timestamps = store.get(key) ?? []
  const inWindow = timestamps.filter(t => t > windowStart)

  if (inWindow.length >= config.maxRequests) {
    const oldestInWindow = inWindow[0]
    const retryAfter = Math.ceil((oldestInWindow + config.windowMs - now) / 1000)
    return {
      success: false,
      response: NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        {
          status: 429,
          headers: {
            'Retry-After': String(Math.max(retryAfter, 1)),
            'X-RateLimit-Limit': String(config.maxRequests),
            'X-RateLimit-Remaining': '0',
          },
        },
      ),
    }
  }

  inWindow.push(now)
  store.set(key, inWindow)

  return { success: true }
}
