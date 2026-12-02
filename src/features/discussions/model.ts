import { isValidDatetime, isValidDid, isValidRecordKey } from '@atproto/syntax'
import type { PaperRef } from '../../shared/paper.ts'
import { likeSubject } from '../likes/lexicon.ts'
import { publicationUri } from '../publishing/model.ts'
import { recordObject, type RepositoryRecord } from '../repository/client.ts'

export const POST_COLLECTION = 'app.papertrail.discussion.post'
export const MAX_POST_LENGTH = 3000
export interface DiscussionPost {
  uri: string
  authorDid: string
  text: string
  createdAt: string
}

export function postSubject(ref: PaperRef): string {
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

export function postRecord(ref: PaperRef, text: string, createdAt: string) {
  return { $type: POST_COLLECTION, subject: postSubject(ref), text: postText(text), createdAt: timestamp(createdAt) }
}

export function parsePost(row: RepositoryRecord, ref: PaperRef): DiscussionPost {
  const match = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(row.uri)
  if (!match || !isValidDid(match[1]) || match[2] !== POST_COLLECTION || !isValidRecordKey(match[3])) throw new Error('Invalid post identity.')
  const value = recordObject(row.value)
  if (value.$type !== POST_COLLECTION || value.subject !== postSubject(ref)) throw new Error('Post belongs to a different room or collection.')
  return { uri: row.uri, authorDid: match[1], text: postText(value.text), createdAt: timestamp(value.createdAt) }
}
