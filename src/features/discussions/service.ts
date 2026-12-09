import type { FetchHandler } from '../auth/session.ts'
import { listSubjectRecords } from '../community/discovery.ts'
import { createPublicRepositoryClient, createRepositoryClient, PdsError, type RepositoryRecord } from '../repository/client.ts'
import { parsePost, postIdentity, postSubject, postRecord, POST_COLLECTION, type DiscussionPost, type DiscussionTarget } from './model.ts'

export interface DiscussionPage {
  posts: DiscussionPost[]
  cursor?: string
  failedUris: string[]
  skipped: number
}
export interface PostAttempt { publish(signal?: AbortSignal): Promise<DiscussionPost> }
export interface DiscussionService {
  list(ref: DiscussionTarget, cursor?: string, signal?: AbortSignal): Promise<DiscussionPage>
  prepare(ref: DiscussionTarget, text: string): PostAttempt
}
export type DiscussionSession = { did: string; fetchHandler: FetchHandler; isActive(): boolean }

async function readParent(uri: string, signal?: AbortSignal): Promise<RepositoryRecord | null> {
  const { did, rkey } = postIdentity(uri)
  const client = await createPublicRepositoryClient(did, { signal })
  return client.getRecord(POST_COLLECTION, rkey, { signal })
}

export function createDiscussionService(session: DiscussionSession | null, dependencies: {
  read?: typeof listSubjectRecords
  readParent?: typeof readParent
  newKey?: () => string
  now?: () => string
} = {}): DiscussionService {
  return {
    async list(ref, cursor, signal) {
      const page = await (dependencies.read ?? listSubjectRecords)(postSubject(ref), POST_COLLECTION, cursor, signal)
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
      let parentChecked = false
      function check(signal?: AbortSignal) {
        signal?.throwIfAborted()
        if (!account.isActive()) throw new PdsError('authentication', 'The posting account changed. Sign in again.')
      }
      async function run(signal?: AbortSignal) {
        if (ref.source === 'post' && !parentChecked) {
          const parent = await (dependencies.readParent ?? readParent)(ref.uri, signal)
          check(signal)
          if (!parent) throw new PdsError('invalid-record', 'The original post is no longer available. Your reply has not been sent.')
          try {
            if (parent.uri !== ref.uri) throw new Error('Different parent.')
            parsePost(parent, ref.paper)
          } catch { throw new PdsError('invalid-record', 'The original post is not a top-level post in this Reading Room. Your reply has not been sent.') }
          parentChecked = true
        }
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

export function discussionErrorMessage(error: unknown, isReply = false): string {
  if (error instanceof PdsError && error.code === 'permission') return 'PaperTrail needs permission to publish discussion posts. Copy your draft first. Sign out and sign in again.'
  if (error instanceof PdsError && error.code === 'authentication') return error.message
  if (error instanceof PdsError && error.code === 'invalid-record') return error.message
  const noun = isReply ? 'reply' : 'post'
  return `The ${noun} could not be confirmed. Your draft is kept. Retry to check or save the same ${noun}.`
}
