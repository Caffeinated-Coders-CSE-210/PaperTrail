import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { Lexicons } from '@atproto/lexicon'
import { POST_COLLECTION, postSubject, postRecord, parsePost } from './model.ts'

const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
const ref = { source: 'openalex', id: 'W123' }
const time = '2026-12-01T12:00:00.000Z'
const envelope = value => ({ uri: `at://${did}/${POST_COLLECTION}/post-1`, cid: 'cid', value })

test('uses the existing canonical subject for each kind of paper, never a title', () => {
  assert.equal(postSubject(ref), 'https://openalex.org/W123')
  assert.equal(postSubject({ source: 'publication', repoDid: did, rkey: 'paper-1' }), `at://${did}/app.papertrail.paper/paper-1`)
  assert.throws(() => postSubject({ source: 'openalex', id: 'not-a-work' }))
})
test('normalizes plain text and derives author identity from record ownership', () => {
  const record = postRecord(ref, '  A useful question.  ', time)
  assert.deepEqual(record, { $type: POST_COLLECTION, subject: postSubject(ref), text: 'A useful question.', createdAt: time })
  const post = parsePost(envelope({ ...record, author: 'did:web:impostor.example' }), ref)
  assert.equal(post.authorDid, did)
  assert.equal(post.text, 'A useful question.')
  assert.equal(post.uri, envelope(record).uri)
  assert.equal(post.createdAt, time)
})
test('rejects blank/oversized text and malformed, wrong-room or wrong-collection records', () => {
  for (const text of ['', ' \n\t ', 'x'.repeat(3001)]) assert.throws(() => postRecord(ref, text, time))
  assert.equal(postRecord(ref, '🧪'.repeat(3000), time).text.length, 6000)
  const valid = postRecord(ref, 'Question', time)
  for (const changes of [{ text: 123 }, { text: ' ' }, { subject: 'https://openalex.org/W999' }, { $type: 'app.papertrail.like' }, { createdAt: 'yesterday' }, { createdAt: '2025-02-30T00:00:00Z' }]) {
    assert.throws(() => parsePost(envelope({ ...valid, ...changes }), ref))
  }
  assert.throws(() => parsePost({ ...envelope(valid), uri: `at://${did}/app.papertrail.like/post-1` }, ref))
})
test('checked-in Lexicon accepts emitted records and rejects missing fields or oversized text', () => {
  const schema = JSON.parse(readFileSync(new URL('../../../lexicons/app.papertrail.discussion.post.json', import.meta.url)))
  const lexicons = new Lexicons([schema])
  const valid = postRecord(ref, 'A question', time)
  assert.equal(lexicons.validate(POST_COLLECTION, valid).success, true)
  assert.equal(lexicons.validate(POST_COLLECTION, { ...valid, text: '🧪'.repeat(3000) }).success, true)
  for (const text of [undefined, '', 'x'.repeat(12001)]) assert.equal(lexicons.validate(POST_COLLECTION, { ...valid, text }).success, false)
})

test('replies reuse the record shape but target a full parent URI, separate from the paper and other parents', () => {
  const uri = `at://${did}/${POST_COLLECTION}/parent`
  const target = { source: 'post', uri, paper: ref }
  const value = postRecord(target, '  A follow-up  ', time)
  assert.deepEqual(value, { $type: POST_COLLECTION, subject: uri, text: 'A follow-up', createdAt: time })
  assert.equal(parsePost(envelope(value), target).text, 'A follow-up')
  assert.throws(() => parsePost(envelope(value), ref))
  assert.throws(() => parsePost(envelope(value), { ...target, uri: `at://did:web:other.example/${POST_COLLECTION}/parent` }))
  assert.throws(() => parsePost(envelope(postRecord(ref, 'Original', time)), target))
  const schema = JSON.parse(readFileSync(new URL('../../../lexicons/app.papertrail.discussion.post.json', import.meta.url)))
  assert.equal(new Lexicons([schema]).validate(POST_COLLECTION, value).success, true)
})

test('reply targets and reply content obey the same identity, text and timestamp constraints', () => {
  const target = { source: 'post', uri: `at://${did}/${POST_COLLECTION}/parent`, paper: ref }
  for (const uri of ['https://example.org/post', `at://${did}/app.papertrail.like/parent`, `at://${did}/${POST_COLLECTION}/../parent`]) {
    assert.throws(() => postRecord({ ...target, uri }, 'Reply', time))
  }
  for (const text of ['', ' \n ', 'x'.repeat(3001)]) assert.throws(() => postRecord(target, text, time))
  assert.throws(() => postRecord(target, 'Reply', 'yesterday'))
  assert.equal(postRecord(target, '🧪'.repeat(3000), time).text.length, 6000)
})
