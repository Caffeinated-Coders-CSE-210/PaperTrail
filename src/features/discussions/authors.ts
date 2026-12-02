import { INVALID_HANDLE, isValidHandle } from '@atproto/syntax'
import { readJson } from '../repository/client.ts'

export function usableHandle(value: unknown): value is string {
  return typeof value === 'string' && value !== INVALID_HANDLE && isValidHandle(value)
}

/** One lookup per author per room visit; presentation only, never record ownership. */
export function createAuthorLookup(fetchFn: typeof fetch = fetch) {
  const handles = new Map<string, Promise<string | null>>()
  async function load(did: string): Promise<string | null> {
    try {
      const url = new URL('https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile')
      url.searchParams.set('actor', did)
      const response = await fetchFn(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(4000) })
      if (!response.ok) return null
      const profile = await readJson(response)
      return profile.did === did && usableHandle(profile.handle) ? profile.handle : null
    } catch { return null }
  }
  return (did: string) => {
    const result = handles.get(did) ?? load(did)
    handles.set(did, result)
    return result
  }
}
