import assert from 'node:assert/strict'
import test from 'node:test'
import { createDiscussionService } from './service.ts'
import { POST_COLLECTION, postRecord } from './model.ts'

const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
const cid = 'bafkreibjfgx2gprinfvicegelk5kosd6y2frmqpqzwqkg7usac74l3t2v4'
const ref = { source: 'openalex', id: 'W123' }
const now = '2026-12-01T12:00:00.000Z'
const row = (key, text = 'A question') => ({ uri: `at://${did}/${POST_COLLECTION}/${key}`, cid, value: postRecord(ref, text, now), creatorDid: did })
function setup({ loseResponse = false, failReads = false, existing, readParent } = {}) {
  const records = new Map(existing ? [['fixed-key', existing]] : [])
  const writes = []
  let active = true
  const session = { did, isActive: () => active, fetchHandler: async (path, init) => {
    if (path.includes('createRecord')) {
      const data = JSON.parse(init.body); writes.push(data)
      if (records.has(data.rkey)) return Response.json({ error: 'RecordAlreadyExists' }, { status: 400 })
      const value = { uri: `at://${data.repo}/${data.collection}/${data.rkey}`, cid, value: data.record }
      records.set(data.rkey, value)
      if (loseResponse) throw new Error('Lost response after commit')
      return Response.json(value)
    }
    if (failReads) throw new Error('Offline')
    const record = records.get(new URL(path, 'https://pds.example').searchParams.get('rkey'))
    return record ? Response.json(record) : Response.json({ error: 'RecordNotFound' }, { status: 400 })
  } }
  return { records, writes, deactivate: () => { active = false }, service: createDiscussionService(session, { newKey: () => 'fixed-key', now: () => now, readParent }) }
}

test('publishes normalized text to the active account and reuses a successful attempt', async () => {
  const { service, writes } = setup()
  const attempt = service.prepare(ref, '  A question  ')
  const [one, two] = await Promise.all([attempt.publish(), attempt.publish()])
  assert.deepEqual(one, two)
  assert.equal((await attempt.publish()).uri, one.uri)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].repo, did)
  assert.equal(writes[0].collection, POST_COLLECTION)
  assert.equal(writes[0].record.subject, 'https://openalex.org/W123')
  assert.equal(one.authorDid, did)
  assert.equal(one.text, 'A question')
})
test('rejects signed-out, stale-session and blank submissions before making requests', async () => {
  assert.throws(() => createDiscussionService(null).prepare(ref, 'Question'))
  const { service, deactivate, writes } = setup()
  assert.throws(() => service.prepare(ref, ' \n '))
  const attempt = service.prepare(ref, 'Question')
  deactivate()
  await assert.rejects(attempt.publish(), /account|sign in/i)
  assert.equal(writes.length, 0)
})
test('recovers a committed post after losing the write response without creating a duplicate', async () => {
  const { service, writes, records } = setup({ loseResponse: true })
  const post = await service.prepare(ref, 'Question').publish()
  assert.equal(post.uri, `at://${did}/${POST_COLLECTION}/fixed-key`)
  assert.equal(writes.length, 1)
  assert.equal(records.size, 1)
})
test('an uncertain failure retries the same key and never overwrites another record', async () => {
  const { service, writes, records } = setup({ loseResponse: true, failReads: true })
  const attempt = service.prepare(ref, 'Question')
  await assert.rejects(attempt.publish())
  await assert.rejects(attempt.publish())
  assert.deepEqual(writes.map(w => w.rkey), ['fixed-key', 'fixed-key'])
  assert.equal(records.size, 1)
  const conflict = setup({ existing: row('fixed-key', 'Someone else’s text') })
  await assert.rejects(conflict.service.prepare(ref, 'Question').publish(), /different|conflict/i)
  assert.equal(conflict.records.get('fixed-key').value.text, 'Someone else’s text')
})
test('public reads preserve pagination and partial failures while skipping invalid posts', async () => {
  const calls = []
  const service = createDiscussionService(null, { read: async (...args) => {
    calls.push(args)
    return { records: [row('one'), { ...row('bad'), value: { ...row('bad').value, text: 42 } }], failedUris: ['at://unavailable'], cursor: 'next' }
  } })
  const controller = new AbortController()
  const result = await service.list(ref, 'page-2', controller.signal)
  assert.equal(result.posts.length, 1)
  assert.equal(result.posts[0].authorDid, did)
  assert.deepEqual(result.failedUris, ['at://unavailable'])
  assert.equal(result.skipped, 1)
  assert.equal(result.cursor, 'next')
  assert.deepEqual(calls[0], ['https://openalex.org/W123', POST_COLLECTION, 'page-2', controller.signal])
})
test('discovery outages reject instead of appearing as an empty room', async () => {
  const service = createDiscussionService(null, { read: async () => { throw new Error('Index unavailable') } })
  await assert.rejects(service.list(ref), /Index unavailable/)
})

const parent = row('parent')
const replyTarget = { source: 'post', uri: parent.uri, paper: ref }

test('replies validate their parent, publish in the existing collection and recover a lost response', async () => {
  const reads = []
  const { service, writes, records } = setup({ loseResponse: true, readParent: async (...args) => { reads.push(args); return parent } })
  const attempt = service.prepare(replyTarget, 'An answer')
  const controller = new AbortController()
  const [first, second] = await Promise.all([attempt.publish(controller.signal), attempt.publish(controller.signal)])
  assert.deepEqual(first, second)
  assert.equal(reads.length, 1)
  assert.deepEqual(reads[0], [parent.uri, controller.signal])
  assert.equal(writes.length, 1)
  assert.equal(writes[0].record.subject, parent.uri)
  assert.equal(writes[0].collection, POST_COLLECTION)
  assert.equal(first.authorDid, did)
  assert.equal(records.size, 1)
})

test('missing, different-room, nested-reply and mismatched parents prevent writes', async () => {
  const wrongRoom = { ...parent, value: { ...parent.value, subject: 'https://openalex.org/W999' } }
  const nestedReply = { ...parent, value: { ...parent.value, subject: row('another-parent').uri } }
  for (const value of [null, wrongRoom, nestedReply, { ...parent, uri: row('different-parent').uri }]) {
    const { service, writes } = setup({ readParent: async () => value })
    await assert.rejects(service.prepare(replyTarget, 'Answer').publish(), /original post|parent/i)
    assert.equal(writes.length, 0)
  }
})

test('a failed parent read can retry, but an account change during validation cannot write', async () => {
  let available = false
  const first = setup({ readParent: async () => { if (!available) throw new Error('Parent unavailable'); return parent } })
  const attempt = first.service.prepare(replyTarget, 'Answer')
  await assert.rejects(attempt.publish(), /Parent unavailable/)
  assert.equal(first.writes.length, 0)
  available = true
  await attempt.publish()
  assert.equal(first.writes.length, 1)

  const second = setup({ readParent: async () => { second.deactivate(); return parent } })
  await assert.rejects(second.service.prepare(replyTarget, 'Answer').publish(), /account|sign in/i)
  assert.equal(second.writes.length, 0)
})

test('reply discovery queries only the parent URI and keeps partial-page information', async () => {
  const calls = []
  const reply = { ...row('reply'), value: postRecord(replyTarget, 'Reply', now) }
  const service = createDiscussionService(null, { read: async (...args) => {
    calls.push(args)
    return { records: [reply, parent], failedUris: ['unavailable'], cursor: 'next' }
  } })
  const result = await service.list(replyTarget, 'page-2')
  assert.deepEqual(calls[0], [parent.uri, POST_COLLECTION, 'page-2', undefined])
  assert.deepEqual(result.posts.map(post => post.uri), [reply.uri])
  assert.equal(result.skipped, 1)
  assert.equal(result.cursor, 'next')
  assert.deepEqual(result.failedUris, ['unavailable'])
})
