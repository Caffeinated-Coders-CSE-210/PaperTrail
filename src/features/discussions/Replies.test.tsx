import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { ReadingRoom } from './ReadingRoom'
import type { DiscussionPost, DiscussionTarget } from './model'
import type { DiscussionPage, DiscussionService } from './service'

vi.mock('./authors', async importOriginal => ({
  ...await importOriginal<typeof import('./authors')>(), createAuthorLookup: () => async () => null,
}))
afterEach(cleanup)
const paperRef = { source: 'openalex', id: 'W123' } as const
const parent: DiscussionPost = { uri: 'at://did:web:alice.example/app.papertrail.discussion.post/same-key', authorDid: 'did:web:alice.example', text: 'Parent A', createdAt: '2026-12-01T12:00:00Z' }
const other = { ...parent, uri: 'at://did:web:bob.example/app.papertrail.discussion.post/same-key', authorDid: 'did:web:bob.example', text: 'Parent B' }
const reply = { ...other, uri: other.uri + '-reply', text: 'An answer', createdAt: '2026-12-02T12:00:00Z' }
const page = (posts: DiscussionPost[] = [], extra: Partial<DiscussionPage> = {}): DiscussionPage => ({ posts, failedUris: [], skipped: 0, ...extra })
const target = { source: 'post', uri: parent.uri, paper: paperRef } as const
async function openThread(text = parent.text) {
  const article = (await screen.findByText(text)).closest('article')!
  await userEvent.click(within(article).getByRole('button', { name: 'Replies' }))
  return within(article).getByRole('region', { name: 'Replies' })
}

test('shows the conversation before the reply composer', async () => {
  const list = vi.fn<DiscussionService['list']>(async ref => page(ref.source === 'post' ? [reply] : [parent]))
  render(<ReadingRoom paperRef={paperRef} service={{ list, prepare: vi.fn() }} canPost />)
  const thread = await openThread()
  const answer = await within(thread).findByText(reply.text)
  const input = within(thread).getByRole('textbox', { name: 'Your reply' })
  expect(answer.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('one refresh reloads first pages of posts and expanded replies, preserving drafts and leaving other threads alone', async () => {
  const unopened = { ...parent, uri: parent.uri + '-unopened', text: 'Parent C' }
  const list = vi.fn<DiscussionService['list']>(async ref => ref.source === 'post'
    ? page([reply], { cursor: 'more-replies' }) : page([parent, other, unopened], { cursor: 'more-posts' }))
  render(<ReadingRoom paperRef={paperRef} service={{ list, prepare: vi.fn() }} canPost />)
  const thread = await openThread()
  await openThread(other.text)
  await userEvent.click(within(screen.getByText(other.text).closest('article')!).getByRole('button', { name: 'Hide replies' }))
  const input = within(thread).getByRole('textbox')
  await userEvent.type(input, 'Keep this draft')
  expect(screen.queryByRole('button', { name: 'Refresh replies' })).toBeNull()
  expect(screen.getAllByRole('button', { name: /Refresh/ })).toHaveLength(1)
  list.mockClear()
  await userEvent.click(screen.getByRole('button', { name: 'Refresh discussion' }))
  expect(list.mock.calls.map(([ref, cursor]) => [ref, cursor])).toEqual(expect.arrayContaining([
    [paperRef, undefined], [target, undefined],
  ]))
  expect(list).toHaveBeenCalledTimes(2)
  expect(input).toHaveProperty('value', 'Keep this draft')
  await userEvent.click(within(thread).getByRole('button', { name: 'Load more replies' }))
  expect(list).toHaveBeenLastCalledWith(target, 'more-replies', expect.any(AbortSignal))
  await userEvent.click(screen.getByRole('button', { name: 'Load more posts' }))
  expect(list).toHaveBeenLastCalledWith(paperRef, 'more-posts', expect.any(AbortSignal))
  const calls = list.mock.calls.length
  await userEvent.click(within(screen.getByText(other.text).closest('article')!).getByRole('button', { name: 'Replies' }))
  expect(list).toHaveBeenCalledTimes(calls)
})

test('a partial refresh failure retries the first reply page locally, retaining the conversation', async () => {
  const replies = vi.fn().mockResolvedValueOnce(page([reply], { cursor: 'next' }))
    .mockResolvedValueOnce(page([], { failedUris: ['unavailable'] }))
    .mockResolvedValueOnce(page([reply], { cursor: 'next' }))
  const list = vi.fn<DiscussionService['list']>((ref, cursor) => ref.source === 'post' ? replies(cursor) : Promise.resolve(page([parent])))
  render(<ReadingRoom paperRef={paperRef} service={{ list, prepare: vi.fn() }} canPost={false} />)
  const thread = await openThread()
  await within(thread).findByText(reply.text)
  await userEvent.click(screen.getByRole('button', { name: 'Refresh discussion' }))
  await within(thread).findByRole('alert')
  expect(within(thread).getByText(reply.text)).toBeTruthy()
  list.mockClear()
  await userEvent.click(within(thread).getByRole('button', { name: 'Retry loading replies' }))
  expect(replies.mock.calls.map(([cursor]) => cursor)).toEqual([undefined, undefined, undefined])
  expect(list).toHaveBeenCalledTimes(1)
  expect(within(thread).queryByRole('alert')).toBeNull()
})

test('shared refresh does not cancel an in-flight reply submission', async () => {
  let finishWrite!: (post: DiscussionPost) => void
  const publish = vi.fn<(signal?: AbortSignal) => Promise<DiscussionPost>>(() => new Promise(resolve => { finishWrite = resolve }))
  const list = vi.fn<DiscussionService['list']>(async ref => page(ref.source === 'post' ? [] : [parent]))
  render(<ReadingRoom paperRef={paperRef} service={{ list, prepare: () => ({ publish }) }} canPost />)
  const thread = await openThread()
  await userEvent.type(within(thread).getByRole('textbox'), reply.text)
  await userEvent.click(within(thread).getByRole('button', { name: 'Reply publicly' }))
  await userEvent.click(screen.getByRole('button', { name: 'Refresh discussion' }))
  expect(publish.mock.calls[0][0]?.aborted).toBe(false)
  await act(async () => { finishWrite(reply) })
  expect(within(thread).getByText('Reply saved publicly.')).toBeTruthy()
  expect(within(thread).getByText(reply.text)).toBeTruthy()
})

test('visitors open one parent’s replies with identity and timestamp without mixing equal record keys', async () => {
  const list = vi.fn<DiscussionService['list']>(async ref => ref.source === 'post' ? page(ref.uri === parent.uri ? [reply] : []) : page([parent, other]))
  render(<ReadingRoom paperRef={paperRef} service={{ list, prepare: vi.fn() }} canPost={false} />)
  await screen.findByText(parent.text)
  expect(list).toHaveBeenCalledTimes(1)
  const thread = await openThread()
  const item = await within(thread).findByRole('article')
  expect(within(item).getByText(reply.text)).toBeTruthy()
  expect(within(item).getByLabelText(reply.authorDid)).toBeTruthy()
  expect(item.querySelector('time')?.dateTime).toBe(reply.createdAt)
  expect(within(item).queryByRole('button', { name: 'Replies' })).toBeNull()
  expect(within(thread).getByRole('link', { name: 'Sign in to reply' })).toBeTruthy()
  expect(within(thread).queryByRole('textbox')).toBeNull()
  expect(list).toHaveBeenLastCalledWith(target, undefined, expect.any(AbortSignal))
  const otherThread = await openThread(other.text)
  await within(otherThread).findByText('No replies yet.')
  expect(within(otherThread).queryByText(reply.text)).toBeNull()
})

test('validates replies, keeps failed drafts and attempts when collapsed, and merges confirmed replies through index lag', async () => {
  const publish = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(reply)
  const prepare = vi.fn(() => ({ publish }))
  let indexed = false
  const list = vi.fn<DiscussionService['list']>(async ref => ref.source === 'post' ? page(indexed ? [reply] : []) : page([parent, other]))
  render(<ReadingRoom paperRef={paperRef} service={{ list, prepare }} canPost />)
  const thread = await openThread()
  const user = userEvent.setup()
  const input = within(thread).getByRole('textbox', { name: 'Your reply' })
  for (const value of [' \n ', 'x'.repeat(3001)]) {
    fireEvent.change(input, { target: { value } })
    fireEvent.submit(input.closest('form')!)
    expect(prepare).not.toHaveBeenCalled()
  }
  await user.clear(input)
  await user.type(input, reply.text)
  await user.click(within(thread).getByRole('button', { name: 'Reply publicly' }))
  await within(thread).findByRole('alert')
  expect(input).toHaveProperty('value', reply.text)
  const parentArticle = screen.getByText(parent.text).closest('article')!
  await user.click(within(parentArticle).getByRole('button', { name: 'Hide replies' }))
  await user.click(within(parentArticle).getByRole('button', { name: 'Replies' }))
  expect(input).toHaveProperty('value', reply.text)
  await user.click(within(thread).getByRole('button', { name: 'Retry reply' }))
  await within(thread).findByText('Reply saved publicly.')
  expect(prepare).toHaveBeenCalledTimes(1)
  expect(prepare).toHaveBeenCalledWith(target, reply.text)
  expect(input).toHaveProperty('value', '')
  await user.click(screen.getByRole('button', { name: 'Refresh discussion' }))
  expect(within(thread).getAllByRole('article')).toHaveLength(1)
  indexed = true
  await user.click(screen.getByRole('button', { name: 'Refresh discussion' }))
  expect(within(thread).getAllByRole('article')).toHaveLength(1)
  const otherThread = await openThread(other.text)
  expect(within(otherThread).getByRole('textbox')).toHaveProperty('value', '')
})

test('reply loading failures retain successes and retry the same page independently of the room', async () => {
  const later = { ...reply, uri: reply.uri + '-later', text: 'Another answer' }
  const replies = vi.fn().mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(page([reply], { cursor: 'next' }))
    .mockResolvedValueOnce(page([later], { cursor: 'last', failedUris: ['unavailable'] }))
    .mockResolvedValueOnce(page([reply, later]))
  const list = vi.fn<DiscussionService['list']>((ref, cursor) => ref.source === 'post' ? replies(cursor) : Promise.resolve(page([parent])))
  render(<ReadingRoom paperRef={paperRef} service={{ list, prepare: vi.fn() }} canPost={false} />)
  const thread = await openThread()
  await within(thread).findByRole('alert')
  expect(within(thread).queryByText('No replies yet.')).toBeNull()
  await userEvent.click(within(thread).getByRole('button', { name: 'Retry loading replies' }))
  await userEvent.click(await within(thread).findByRole('button', { name: 'Load more replies' }))
  await within(thread).findByRole('alert')
  expect(within(thread).getAllByRole('article')).toHaveLength(2)
  await userEvent.click(within(thread).getByRole('button', { name: 'Retry loading replies' }))
  expect(replies.mock.calls.map(call => call[0])).toEqual([undefined, undefined, 'next', 'next'])
  expect(within(thread).getAllByRole('article')).toHaveLength(2)
  expect(screen.getByText(parent.text)).toBeTruthy()
})

test('leaving a paper cancels pending reply reads and writes without leaking them into the next room', async () => {
  let finishRead!: (page: DiscussionPage) => void
  let finishWrite!: (post: DiscussionPost) => void
  const list = vi.fn<DiscussionService['list']>(async (ref: DiscussionTarget) => {
    if (ref.source === 'post') return new Promise(resolve => { finishRead = resolve })
    return page(ref.source === 'openalex' && ref.id === 'W123' ? [parent] : [other])
  })
  const publish = vi.fn(() => new Promise<DiscussionPost>(resolve => { finishWrite = resolve }))
  const api = { list, prepare: () => ({ publish }) }
  const view = render(<ReadingRoom paperRef={paperRef} service={api} canPost />)
  const thread = await openThread()
  await userEvent.type(within(thread).getByRole('textbox'), reply.text)
  await userEvent.dblClick(within(thread).getByRole('button', { name: 'Reply publicly' }))
  expect(publish).toHaveBeenCalledTimes(1)
  expect(within(thread).getByRole('textbox')).toHaveProperty('disabled', true)
  view.rerender(<ReadingRoom paperRef={{ source: 'openalex', id: 'W999' }} service={api} canPost />)
  await screen.findByText(other.text)
  await act(async () => { finishRead(page([reply])); finishWrite(reply) })
  expect(screen.queryByText(reply.text)).toBeNull()
  expect(screen.queryByText('Reply saved publicly.')).toBeNull()
})
