import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuthorLookup } from './authors.ts'

const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
test('looks up a matching public handle without credentials, sharing repeated requests within a room', async () => {
  const calls = []
  const lookup = createAuthorLookup(async (url, init) => {
    calls.push([new URL(url), init])
    return Response.json({ did, handle: 'alice.bsky.social' })
  })
  assert.deepEqual(await Promise.all([lookup(did), lookup(did)]), ['alice.bsky.social', 'alice.bsky.social'])
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0].origin, 'https://public.api.bsky.app')
  assert.equal(calls[0][0].searchParams.get('actor'), did)
  assert.equal(calls[0][1].credentials, 'omit')
  assert.equal(calls[0][1].headers, undefined)
  assert.ok(calls[0][1].signal instanceof AbortSignal)
})
test('unavailable or untrustworthy profiles fall back without rejecting the discussion', async () => {
  for (const body of [{ did: 'did:web:other.example', handle: 'alice.bsky.social' }, { did, handle: 'handle.invalid' }, { did, handle: '<script>' }, { did }]) {
    assert.equal(await createAuthorLookup(async () => Response.json(body))(did), null)
  }
  assert.equal(await createAuthorLookup(async () => Response.json({}, { status: 503 }))(did), null)
  assert.equal(await createAuthorLookup(async () => { throw new Error('Offline') })(did), null)
})
