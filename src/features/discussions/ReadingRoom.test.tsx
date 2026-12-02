import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { ReadingRoom } from './ReadingRoom'
import type { DiscussionService, DiscussionPage } from './service'
import type { DiscussionPost } from './model'
import { PdsError } from '../repository/client'

vi.mock('./authors', async importOriginal => ({
  ...await importOriginal<typeof import('./authors')>(),
  createAuthorLookup: () => async () => null,
}))

afterEach(cleanup)
const paperRef = { source: 'openalex', id: 'W123' } as const
const post: DiscussionPost = { uri: 'at://did:web:alice.example/app.papertrail.discussion.post/one', authorDid: 'did:web:alice.example', text: 'How was this evaluated?', createdAt: '2026-12-01T12:00:00Z' }
const page = (posts: DiscussionPost[] = [], extra: Partial<DiscussionPage> = {}): DiscussionPage => ({ posts, failedUris: [], skipped: 0, ...extra })
function service(overrides: Partial<DiscussionService> = {}): DiscussionService {
  return { list: vi.fn(async () => page()), prepare: vi.fn(), ...overrides }
}

test('visitors automatically load public posts with identity and timestamp, rendering content as text', async () => {
  const api = service({ list: vi.fn(async () => page([{ ...post, text: '<img src=x onerror=alert(1)>' }])) })
  render(<ReadingRoom paperRef={paperRef} service={api} canPost={false} />)
  expect(api.list).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('link', { name: 'Sign in to post' }).getAttribute('href')).toBe('/')
  expect(screen.queryByRole('textbox')).toBeNull()
  const item = await screen.findByRole('article')
  expect(within(item).getByLabelText(post.authorDid)).toBeTruthy()
  expect(item.querySelector('time')?.dateTime).toBe(post.createdAt)
  expect(within(item).getByText('<img src=x onerror=alert(1)>')).toBeTruthy()
  expect(item.querySelector('img')).toBeNull()
  expect(api.list).toHaveBeenCalledWith(paperRef, undefined, expect.any(AbortSignal))
})
test('distinguishes an outage from an empty room and offers recovery', async () => {
  const list = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(page())
  render(<ReadingRoom paperRef={paperRef} service={service({ list })} canPost={false} />)
  await screen.findByRole('alert')
  expect(screen.queryByText('No discussion posts yet.')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Retry loading posts' }))
  expect(await screen.findByText('No discussion posts yet.')).toBeTruthy()
})
test('keeps successes on partial failure, retries the same cursor and merges pages by URI', async () => {
  const second = { ...post, uri: post.uri + '-two', text: 'A second question', createdAt: '2026-12-02T12:00:00Z' }
  const list = vi.fn()
    .mockResolvedValueOnce(page([post], { cursor: 'next' }))
    .mockResolvedValueOnce(page([second], { cursor: 'later', failedUris: ['unavailable'] }))
    .mockResolvedValueOnce(page([post, second], { skipped: 1 }))
  render(<ReadingRoom paperRef={paperRef} service={service({ list })} canPost={false} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Load more posts' }))
  expect(await screen.findAllByRole('article')).toHaveLength(2)
  await userEvent.click(screen.getByRole('button', { name: 'Retry loading posts' }))
  await screen.findByText('Some invalid posts were skipped.')
  expect(list.mock.calls.map(call => call[1])).toEqual([undefined, 'next', 'next'])
  expect(screen.getAllByRole('article')).toHaveLength(2)
  expect(screen.getAllByRole('article')[0].textContent).toContain('A second question')
})

test('validates before writing and retains the same draft/attempt on failure, then displays confirmed success once', async () => {
  const publish = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(post)
  const prepare = vi.fn(() => ({ publish }))
  const api = service({ prepare, list: vi.fn().mockResolvedValueOnce(page()).mockResolvedValueOnce(page()).mockResolvedValue(page([post])) })
  render(<ReadingRoom paperRef={paperRef} service={api} canPost />)
  const user = userEvent.setup()
  const input = screen.getByRole('textbox', { name: 'Your post' })
  expect(screen.getByText(/Posts are public/)).toBeTruthy()
  await user.type(input, '   ')
  expect(screen.getByRole('button', { name: 'Post publicly' })).toHaveProperty('disabled', true)
  expect(prepare).not.toHaveBeenCalled()
  await user.clear(input)
  await user.type(input, post.text)
  await user.click(screen.getByRole('button', { name: 'Post publicly' }))
  await screen.findByRole('alert')
  expect(input).toHaveProperty('value', post.text)
  await user.click(screen.getByRole('button', { name: 'Retry post' }))
  expect(await screen.findByRole('article')).toHaveProperty('textContent', expect.stringContaining(post.text))
  expect(input).toHaveProperty('value', '')
  expect(prepare).toHaveBeenCalledTimes(1)
  expect(prepare).toHaveBeenCalledWith(paperRef, post.text)
  await user.click(screen.getByRole('button', { name: 'Refresh discussion' })) // Index has not caught up yet.
  expect(screen.getAllByRole('article')).toHaveLength(1)
  await user.click(screen.getByRole('button', { name: 'Refresh discussion' }))
  expect(screen.getAllByRole('article')).toHaveLength(1)
})

test('prevents duplicate clicks while saving and ignores late reads/writes after changing papers', async () => {
  let resolveRead!: (page: DiscussionPage) => void
  let resolveWrite!: (post: DiscussionPost) => void
  const list = vi.fn(() => new Promise<DiscussionPage>(resolve => { resolveRead = resolve }))
  const publish = vi.fn(() => new Promise<DiscussionPost>(resolve => { resolveWrite = resolve }))
  const api = service({ list, prepare: () => ({ publish }) })
  const view = render(<ReadingRoom paperRef={paperRef} service={api} canPost />)
  const user = userEvent.setup()
  await user.type(screen.getByRole('textbox'), post.text)
  await user.dblClick(screen.getByRole('button', { name: 'Post publicly' }))
  expect(publish).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('textbox')).toHaveProperty('disabled', true)
  const finishOldRead = resolveRead
  view.rerender(<ReadingRoom paperRef={{ source: 'openalex', id: 'W999' }} service={api} canPost />)
  await act(async () => { finishOldRead(page([post])); resolveWrite(post) })
  expect(screen.queryByRole('article')).toBeNull()
  expect(screen.getByRole('textbox')).toHaveProperty('value', '')
  expect(screen.getByRole('button', { name: 'Post publicly' })).toHaveProperty('disabled', true)
})

test('enforces the Unicode text limit and explains missing permission without losing the draft', async () => {
  const publish = vi.fn().mockRejectedValue(new PdsError('permission', 'InsufficientScope'))
  const prepare = vi.fn(() => ({ publish }))
  render(<ReadingRoom paperRef={paperRef} service={service({ prepare })} canPost />)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'x'.repeat(3001) } })
  expect(screen.getByRole('button', { name: 'Post publicly' })).toHaveProperty('disabled', true)
  fireEvent.submit(input.closest('form')!)
  expect(prepare).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '🧪'.repeat(3000) } })
  await userEvent.click(screen.getByRole('button', { name: 'Post publicly' }))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('Sign out and sign in again'))
  expect(screen.getByRole('alert').textContent).toContain('Copy your draft first')
  expect(input).toHaveProperty('value', '🧪'.repeat(3000))
})


test('automatic loading survives StrictMode cleanup and refresh fetches the first page again', async () => {
  const list = vi.fn(async () => page([post]))
  render(<StrictMode><ReadingRoom paperRef={paperRef} service={service({ list })} canPost={false} /></StrictMode>)
  expect(screen.getByRole('status').textContent).toBe('Loading discussion…')
  expect(screen.queryByText('No discussion posts yet.')).toBeNull()
  await screen.findByRole('article')
  expect(screen.queryByRole('button', { name: 'Load discussion' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Refresh discussion' }))
  expect(list).toHaveBeenLastCalledWith(paperRef, undefined, expect.any(AbortSignal))
  expect(screen.getAllByRole('article')).toHaveLength(1)
})
