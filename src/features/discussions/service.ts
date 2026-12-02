import type { PaperRef } from '../../shared/paper.ts'
import type { FetchHandler } from '../auth/session.ts'
import { listPaperRecords } from '../community/discovery.ts'
import { createRepositoryClient, PdsError } from '../repository/client.ts'
import { parsePost, postRecord, POST_COLLECTION, type DiscussionPost } from './model.ts'

export interface DiscussionPage {
  posts: DiscussionPost[]
  cursor?: string
  failedUris: string[]
  skipped: number
}
export interface PostAttempt { publish(signal?: AbortSignal): Promise<DiscussionPost> }
export interface DiscussionService {
  list(ref: PaperRef, cursor?: string, signal?: AbortSignal): Promise<DiscussionPage>
  prepare(ref: PaperRef, text: string): PostAttempt
}
export type DiscussionSession = { did: string; fetchHandler: FetchHandler; isActive(): boolean }

export function createDiscussionService(session: DiscussionSession | null, dependencies: {
  read?: typeof listPaperRecords
  newKey?: () => string
  now?: () => string
} = {}): DiscussionService {
  return {
    async list(ref, cursor, signal) {
      const page = await (dependencies.read ?? listPaperRecords)(ref, POST_COLLECTION, cursor, signal)
      const posts: DiscussionPost[] = []
      let skipped = 0
      for (const row of page.records) {
        try { posts.push(parsePost(row, ref)) } catch { skipped++ }
      }
      return { posts, cursor: page.cursor, failedUris: page.failedUris, skipped }
    },
    prepare(ref, text) {
      if (!session?.isActive()) throw new PdsError('authentication', 'Sign in to post in this Reading Room.')
      const account = session
      const record = postRecord(ref, text, dependencies.now?.() ?? new Date().toISOString())
      const key = dependencies.newKey?.() ?? crypto.randomUUID()
      const repo = createRepositoryClient(account.did, account.fetchHandler)
      let pending: Promise<DiscussionPost> | undefined
      let result: DiscussionPost | undefined
      function check(signal?: AbortSignal) {
        signal?.throwIfAborted()
        if (!account.isActive()) throw new PdsError('authentication', 'The posting account changed. Sign in again.')
      }
      async function run(signal?: AbortSignal) {
        try {
          const identity = await repo.createRecord(POST_COLLECTION, key, record, { signal })
          check(signal)
          return parsePost({ ...identity, value: record }, ref)
        } catch (error) {
          check(signal)
          // A failed response does not establish whether the write committed.
          // Recovery and subsequent retries use this attempt's fixed identity.
          if (!(error instanceof PdsError) || !['network', 'conflict', 'api', 'invalid-response'].includes(error.code)) throw error
          const existing = await repo.getRecord(POST_COLLECTION, key, { signal })
          check(signal)
          if (!existing) throw error
          const post = parsePost(existing, ref)
          if (post.text !== record.text || post.createdAt !== record.createdAt) throw new PdsError('conflict', 'A different post already uses this identifier. It has not been overwritten.')
          return post
        }
      }
      return {
        publish(signal) {
          try { check(signal) } catch (error) { return Promise.reject(error) }
          if (result) return Promise.resolve(result)
          return pending ??= run(signal).then(post => { result = post; return post }).finally(() => { pending = undefined })
        },
      }
    },
  }
}

export function discussionErrorMessage(error: unknown): string {
  if (error instanceof PdsError && error.code === 'permission') return 'PaperTrail needs permission to publish discussion posts. Copy your draft first. Sign out and sign in again.'
  if (error instanceof PdsError && error.code === 'authentication') return error.message
  return 'The post could not be confirmed. Your draft is kept. Retry to check or save the same post.'
}
