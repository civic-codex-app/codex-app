import { describe, it, expect } from 'vitest'
import { clientIp, ipHash, visitorGeo } from '@/lib/utils/request-meta'

const req = (headers: Record<string, string>) =>
  new Request('https://getpoli.app/api/analytics', { headers })

describe('clientIp', () => {
  it("prefers Cloudflare's cf-connecting-ip", () => {
    expect(
      clientIp(req({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1, 10.0.0.1' }))
    ).toBe('203.0.113.7')
  })

  it('falls back to the first x-forwarded-for hop, then x-real-ip', () => {
    expect(clientIp(req({ 'x-forwarded-for': '198.51.100.1, 10.0.0.1' }))).toBe('198.51.100.1')
    expect(clientIp(req({ 'x-real-ip': '192.0.2.4' }))).toBe('192.0.2.4')
  })

  // The rate limiter and poll de-duping key on this. "unknown" puts every
  // visitor in one bucket, so it must only ever mean "no header at all".
  it('reads "unknown" only when no address header is present', () => {
    expect(clientIp(req({}))).toBe('unknown')
  })
})

describe('ipHash', () => {
  it('is stable, short, and differs between addresses', async () => {
    const a = await ipHash(req({ 'cf-connecting-ip': '203.0.113.7' }))
    const b = await ipHash(req({ 'cf-connecting-ip': '203.0.113.8' }))
    expect(a).toMatch(/^[0-9a-f]{16}$/)
    expect(await ipHash(req({ 'cf-connecting-ip': '203.0.113.7' }))).toBe(a)
    expect(b).not.toBe(a)
  })
})

describe('visitorGeo outside Workers', () => {
  it("reads Cloudflare's cf-ip* headers", () => {
    expect(
      visitorGeo(req({ 'cf-ipcountry': 'US', 'cf-ipcity': 'Lansing', 'cf-region-code': 'MI' }))
    ).toEqual({ city: 'Lansing', region: 'MI', country: 'US' })
  })

  it("treats Cloudflare's XX (unknown) and T1 (Tor) as no country", () => {
    expect(visitorGeo(req({ 'cf-ipcountry': 'XX' })).country).toBeNull()
    expect(visitorGeo(req({ 'cf-ipcountry': 'T1' })).country).toBeNull()
  })
})
