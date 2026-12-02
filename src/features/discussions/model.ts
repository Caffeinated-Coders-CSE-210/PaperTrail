import { isValidDatetime, isValidDid, isValidRecordKey } from '@atproto/syntax'
import type { PaperRef } from '../../shared/paper.ts'
import { likeSubject } from '../likes/lexicon.ts'
import { publicationUri } from '../publishing/model.ts'
import { recordObject, type RepositoryRecord } from '../repository/client.ts'

export const POST_COLLECTION = 'app.papertrail.discussion.post'
export const MAX_POST_LENGTH = 3000
export type ReplyTarget = { source: 'post'; uri: string; paper: PaperRef }
export type DiscussionTarget = PaperRef | ReplyTarget
export interface DiscussionPost {
  uri: string
  authorDid: string
  text: string
  createdAt: string
}

export function postIdentity(uri: string) {
  const match = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(uri)
  if (!match || !isValidDid(match[1]) || match[2] !== POST_COLLECTION || !isValidRecordKey(match[3])) throw new Error('Invalid post identity.')
  return { did: match[1], rkey: match[3] }
}

export function postSubject(ref: DiscussionTarget): string {
  if (ref.source === 'post') {
    postIdentity(ref.uri)
    if (!['openalex', 'publication'].includes(ref.paper?.source)) throw new Error('A reply needs a paper context.')
    postSubject(ref.paper)
    return ref.uri
  }
  if (ref.source === 'publication') return publicationUri(ref)
  if (!/^W\d+$/.test(ref.id)) throw new Error('Invalid OpenAlex work ID.')
  return likeSubject(ref.id)
}

function postText(input: unknown): string {
  if (typeof input !== 'string' || !input.trim() || Array.from(input.trim()).length > MAX_POST_LENGTH) {
    throw new Error(`Enter a post of 1–${MAX_POST_LENGTH.toLocaleString()} characters.`)
  }
  return input.trim()
}

function timestamp(input: unknown): string {
  if (typeof input !== 'string' || !isValidDatetime(input) ||
      new Date(input.slice(0, 10)).toISOString().slice(0, 10) !== input.slice(0, 10)) throw new Error('Invalid post timestamp.')
  return input
}

export function postRecord(ref: DiscussionTarget, text: string, createdAt: string) {
  return { $type: POST_COLLECTION, subject: postSubject(ref), text: postText(text), createdAt: timestamp(createdAt) }
}

export function parsePost(row: RepositoryRecord, ref: DiscussionTarget): DiscussionPost {
  const { did } = postIdentity(row.uri)
  const value = recordObject(row.value)
  if (value.$type !== POST_COLLECTION || value.subject !== postSubject(ref)) throw new Error('Post belongs to a different room or collection.')
  return { uri: row.uri, authorDid: did, text: postText(value.text), createdAt: timestamp(value.createdAt) }
}
