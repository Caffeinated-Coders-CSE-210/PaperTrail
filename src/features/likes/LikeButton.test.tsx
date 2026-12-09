import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import type { PaperId } from '../../shared/paper'
import { LikeButton } from './LikeButton'
import { LikeCount } from './LikeCount'
import { LikesProvider } from './LikesContext'
import { LikePermissionError, type LikeCounter, type LikeStore } from './service'

afterEach(cleanup)

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function fakeStore(overrides: Partial<LikeStore> = {}): LikeStore {
  return {
    hasLiked: vi.fn(async () => false),
    like: vi.fn(async () => {}),
    unlike: vi.fn(async () => {}),
    ...overrides,
  }
}

function fakeCounter(count = 3): LikeCounter {
  return { countLikes: vi.fn(async () => count) }
}

interface Props {
  store?: LikeStore | null
  counter?: LikeCounter
  authPending?: boolean
  paperId?: PaperId
  withCount?: boolean
}

function tree({ store = null, counter = fakeCounter(), authPending = false, paperId = 'W123', withCount = false }: Props) {
  return (
    <MemoryRouter>
      <LikesProvider store={store} counter={counter} authPending={authPending}>
        <LikeButton paperId={paperId} />
        {withCount && <div data-testid="card"><LikeCount paperId={paperId} /></div>}
      </LikesProvider>
    </MemoryRouter>
  )
}

function setup(props: Props = {}) {
  const resolved = { store: fakeStore() as LikeStore | null, counter: fakeCounter(), ...props }
  const { rerender } = render(tree(resolved))
  return {
    ...resolved,
    user: userEvent.setup(),
    rerender: (next: Props) => rerender(tree({ ...resolved, ...next })),
  }
}

function likeButton() {
  return screen.getByRole('button', { name: /^Like/ }) as HTMLButtonElement
}

test('signed-out users see the count and a sign-in link instead of the button', async () => {
  setup({ store: null })
  expect(await screen.findByText('3 likes')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/')
  expect(screen.queryByRole('button')).toBeNull()
})

test('the button waits while the session is being restored, then enables once signed in', async () => {
  const store = fakeStore()
  const { rerender } = setup({ store: null, authPending: true })
  expect(await screen.findByText('3 likes')).toBeTruthy()
  expect(likeButton().disabled).toBe(true)
  expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull()

  rerender({ store, authPending: false })
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  expect(store.hasLiked).toHaveBeenCalledWith('W123')
})

test('a restoration that ends signed out shows the sign-in link', async () => {
  const { rerender } = setup({ store: null, authPending: true })
  await screen.findByText('3 likes')
  rerender({ authPending: false })
  expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})

test('the button stays disabled until the account’s like state is known', async () => {
  const lookup = deferred<boolean>()
  const { store, user } = setup({ store: fakeStore({ hasLiked: vi.fn(() => lookup.promise) }) })
  await screen.findByText('3 likes')
  expect(likeButton().disabled).toBe(true)
  await user.click(likeButton())
  expect(store!.like).not.toHaveBeenCalled()

  await act(async () => lookup.resolve(true))
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  expect(likeButton().getAttribute('aria-pressed')).toBe('true')
})

test('liking a paper marks the button and increases the count', async () => {
  const { store, counter, user } = setup()
  await screen.findByText('3 likes')
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  expect(counter.countLikes).toHaveBeenCalledWith('W123')
  expect(likeButton().getAttribute('aria-pressed')).toBe('false')
  expect(likeButton().textContent).toBe('Like')

  await user.click(likeButton())
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  expect(likeButton().textContent).toBe('Liked')
  expect(screen.getByText('4 likes')).toBeTruthy()
  expect(store!.like).toHaveBeenCalledTimes(1)
  expect(store!.like).toHaveBeenCalledWith('W123')
})

test('a paper the account already liked loads as liked and can be unliked', async () => {
  const { store, user } = setup({ store: fakeStore({ hasLiked: vi.fn(async () => true) }) })
  await screen.findByText('3 likes')
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))

  await user.click(likeButton())
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('false'))
  expect(screen.getByText('2 likes')).toBeTruthy()
  expect(store!.unlike).toHaveBeenCalledWith('W123')
})

test('the count updates immediately and the button is disabled while a like is saved', async () => {
  const write = deferred()
  const like = vi.fn(() => write.promise)
  const { user } = setup({ store: fakeStore({ like }) })
  await screen.findByText('3 likes')
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  await user.dblClick(likeButton())
  expect(like).toHaveBeenCalledTimes(1)
  expect(screen.getByText('4 likes')).toBeTruthy()
  expect(likeButton().getAttribute('aria-pressed')).toBe('true')
  expect(likeButton().disabled).toBe(true)

  await act(async () => write.resolve())
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  expect(screen.getByText('4 likes')).toBeTruthy()
})

test('a failed like shows an error and rolls back the button and count', async () => {
  const write = deferred()
  const { user } = setup({ store: fakeStore({ like: vi.fn(() => write.promise) }) })
  await screen.findByText('3 likes')
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())
  expect(screen.getByText('4 likes')).toBeTruthy()

  await act(async () => write.reject(new Error('offline')))
  expect((await screen.findByRole('alert')).textContent).toBe('Could not like this paper. Try again.')
  expect(likeButton().getAttribute('aria-pressed')).toBe('false')
  expect(likeButton().disabled).toBe(false)
  expect(screen.getByText('3 likes')).toBeTruthy()
})

test('a failed unlike shows an error and keeps the paper liked', async () => {
  const write = deferred()
  const { user } = setup({
    store: fakeStore({ hasLiked: vi.fn(async () => true), unlike: vi.fn(() => write.promise) }),
  })
  await screen.findByText('3 likes')
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  await user.click(likeButton())
  expect(screen.getByText('2 likes')).toBeTruthy()
  expect(likeButton().disabled).toBe(true)

  await act(async () => write.reject(new Error('offline')))
  expect((await screen.findByRole('alert')).textContent).toBe('Could not remove your like. Try again.')
  expect(likeButton().getAttribute('aria-pressed')).toBe('true')
  expect(likeButton().disabled).toBe(false)
  expect(screen.getByText('3 likes')).toBeTruthy()
})

test('a session without like permission asks the user to sign in again', async () => {
  const { user } = setup({
    store: fakeStore({ like: vi.fn(async () => { throw new LikePermissionError('scope') }) }),
  })
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())
  expect((await screen.findByRole('alert')).textContent).toBe('Sign out and sign in again to allow likes.')
})

test('an unavailable count does not block liking', async () => {
  const counter: LikeCounter = { countLikes: vi.fn(async () => { throw new Error('offline') }) }
  const { store, user } = setup({ counter })
  expect(await screen.findByText('Likes unavailable')).toBeTruthy()
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  expect(store!.like).toHaveBeenCalledWith('W123')
  expect(screen.getByText('Likes unavailable')).toBeTruthy()
})

test('a failed like-state lookup shows an error and keeps the button disabled', async () => {
  setup({ store: fakeStore({ hasLiked: vi.fn(async () => { throw new Error('offline') }) }) })
  expect((await screen.findByRole('alert')).textContent).toContain('Could not check whether you liked this paper.')
  expect(likeButton().disabled).toBe(true)
})

test('uses singular wording for one like', async () => {
  setup({ counter: fakeCounter(1) })
  expect(await screen.findByText('1 like')).toBeTruthy()
})

test('counts the account’s own like before the public index catches up', async () => {
  setup({ store: fakeStore({ hasLiked: vi.fn(async () => true) }), counter: fakeCounter(0) })
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  expect(await screen.findByText('1 like')).toBeTruthy()
})

test('the button and a card count share one count that updates and rolls back together', async () => {
  const write = deferred()
  const counter = fakeCounter(3)
  const { user } = setup({ counter, withCount: true, store: fakeStore({ like: vi.fn(() => write.promise) }) })
  await waitFor(() => expect(screen.getAllByText('3 likes')).toHaveLength(2))
  expect(counter.countLikes).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  await user.click(likeButton())
  expect(screen.getAllByText('4 likes')).toHaveLength(2)
  await act(async () => write.reject(new Error('offline')))
  await waitFor(() => expect(screen.getAllByText('3 likes')).toHaveLength(2))
})

test('switching accounts reloads the like state and ignores the old account’s lookup', async () => {
  const oldLookup = deferred<boolean>()
  const oldStore = fakeStore({ hasLiked: vi.fn(() => oldLookup.promise) })
  const newStore = fakeStore({ hasLiked: vi.fn(async () => false) })
  const { rerender, user } = setup({ store: oldStore })
  await screen.findByText('3 likes')

  rerender({ store: newStore })
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await act(async () => oldLookup.resolve(true))
  expect(likeButton().getAttribute('aria-pressed')).toBe('false')

  await user.click(likeButton())
  expect(newStore.like).toHaveBeenCalledWith('W123')
  expect(oldStore.like).not.toHaveBeenCalled()
})

test('signing out clears the liked state', async () => {
  const { rerender } = setup({ store: fakeStore({ hasLiked: vi.fn(async () => true) }) })
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  rerender({ store: null })
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy()
  expect(screen.getByText('3 likes')).toBeTruthy()
})

test('changing papers shows the new paper’s likes and ignores the old paper’s late results', async () => {
  const oldCount = deferred<number>()
  const counter: LikeCounter = {
    countLikes: vi.fn((id: PaperId) => (id === 'W123' ? oldCount.promise : Promise.resolve(9))),
  }
  const store = fakeStore({ hasLiked: vi.fn(async (id: PaperId) => id === 'W456') })
  const { rerender } = setup({ counter, store })

  rerender({ paperId: 'W456' })
  expect(await screen.findByText('9 likes')).toBeTruthy()
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  await act(async () => oldCount.resolve(1))
  expect(screen.getByText('9 likes')).toBeTruthy()
  expect(screen.queryByText('1 like')).toBeNull()
})

test('a like made while the count is loading is added to the late count and rolled back with it', async () => {
  const count = deferred<number>()
  const write = deferred()
  const { user } = setup({
    counter: { countLikes: vi.fn(() => count.promise) },
    store: fakeStore({ like: vi.fn(() => write.promise) }),
  })
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())

  await act(async () => count.resolve(3))
  expect(screen.getByText('4 likes')).toBeTruthy()
  await act(async () => write.reject(new Error('offline')))
  expect(await screen.findByText('3 likes')).toBeTruthy()
})

test('an old account’s failed write does not change the count or alert the new account', async () => {
  const write = deferred()
  const oldStore = fakeStore({ like: vi.fn(() => write.promise) })
  const newStore = fakeStore()
  const { rerender, user } = setup({ store: oldStore })
  await screen.findByText('3 likes')
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())
  expect(screen.getByText('4 likes')).toBeTruthy()

  rerender({ store: newStore })
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  expect(screen.getByText('3 likes')).toBeTruthy()
  await act(async () => write.reject(new Error('offline')))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText('3 likes')).toBeTruthy()
  expect(likeButton().getAttribute('aria-pressed')).toBe('false')
})

test('unliking and liking again keeps the count consistent when the index has not caught up', async () => {
  const { user } = setup({ store: fakeStore({ hasLiked: vi.fn(async () => true) }), counter: fakeCounter(0) })
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  expect(screen.getByText('1 like')).toBeTruthy()
  await user.click(likeButton())
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  expect(screen.getByText('0 likes')).toBeTruthy()
  await user.click(likeButton())
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  expect(screen.getByText('1 like')).toBeTruthy()
})

test('a failed like-state lookup can be retried', async () => {
  const hasLiked = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(true)
  const { user } = setup({ store: fakeStore({ hasLiked }) })
  await screen.findByRole('alert')
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  expect(likeButton().disabled).toBe(false)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(hasLiked).toHaveBeenCalledTimes(2)
})

test('switching back to an earlier account reloads its like state', async () => {
  const first = fakeStore({ hasLiked: vi.fn(async () => true) })
  const second = fakeStore()
  const { rerender } = setup({ store: first })
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  rerender({ store: second })
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('false'))
  rerender({ store: first })
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  expect(likeButton().disabled).toBe(false)
})

test('a write from an earlier session of the same account does not corrupt the count', async () => {
  const write = deferred()
  const lookups = [deferred<boolean>(), deferred<boolean>()]
  let call = 0
  const first = fakeStore({ hasLiked: vi.fn(() => lookups[call++].promise), like: vi.fn(() => write.promise) })
  const { rerender, user } = setup({ store: first })
  await screen.findByText('3 likes')
  await act(async () => lookups[0].resolve(false))
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())

  rerender({ store: fakeStore() })
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  rerender({ store: first })
  await act(async () => write.resolve())
  expect(screen.queryByText(/NaN/)).toBeNull()
  expect(screen.getByText('3 likes')).toBeTruthy()

  await act(async () => lookups[1].resolve(true))
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  expect(screen.getByText('3 likes')).toBeTruthy()
})

test('a lookup from an earlier session of the same account is ignored', async () => {
  const lookups = [deferred<boolean>(), deferred<boolean>()]
  let call = 0
  const first = fakeStore({ hasLiked: vi.fn(() => lookups[call++].promise) })
  const { rerender } = setup({ store: first })
  await screen.findByText('3 likes')

  rerender({ store: fakeStore() })
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  rerender({ store: first })
  await act(async () => lookups[1].resolve(false))
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await act(async () => lookups[0].resolve(true))
  expect(likeButton().getAttribute('aria-pressed')).toBe('false')
})

test('loads once, likes once, and switches accounts under StrictMode', async () => {
  const counter = fakeCounter(3)
  const first = fakeStore()
  const second = fakeStore({ hasLiked: vi.fn(async () => true) })
  const strict = (store: LikeStore) => (
    <StrictMode>
      <MemoryRouter>
        <LikesProvider store={store} counter={counter}><LikeButton paperId="W123" /></LikesProvider>
      </MemoryRouter>
    </StrictMode>
  )
  const { rerender } = render(strict(first))
  const user = userEvent.setup()
  await screen.findByText('3 likes')
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  expect(counter.countLikes).toHaveBeenCalledTimes(1)
  expect(first.hasLiked).toHaveBeenCalledTimes(1)

  await user.click(likeButton())
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  expect(first.like).toHaveBeenCalledTimes(1)
  expect(screen.getByText('4 likes')).toBeTruthy()

  rerender(strict(second))
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  expect(second.hasLiked).toHaveBeenCalledTimes(1)
  expect(screen.getByText('3 likes')).toBeTruthy()
})

function retryCountButton() {
  return screen.getByRole('button', { name: 'Retry like count' }) as HTMLButtonElement
}

test('a failed count can be retried even when the like state loaded', async () => {
  const countLikes = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(5)
  const { user } = setup({ counter: { countLikes }, store: fakeStore({ hasLiked: vi.fn(async () => true) }) })
  expect(await screen.findByText('Likes unavailable')).toBeTruthy()
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  await user.click(retryCountButton())
  expect(await screen.findByText('5 likes')).toBeTruthy()
  expect(countLikes).toHaveBeenCalledTimes(2)
  expect(likeButton().getAttribute('aria-pressed')).toBe('true')
  expect(likeButton().disabled).toBe(false)
  expect(screen.queryByRole('button', { name: 'Retry like count' })).toBeNull()
})

test('signed-out users can retry a failed count', async () => {
  const countLikes = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(2)
  const { user } = setup({ store: null, counter: { countLikes } })
  await screen.findByText('Likes unavailable')
  await user.click(retryCountButton())
  expect(await screen.findByText('2 likes')).toBeTruthy()
})

test('the count stays unavailable while a retry is in flight and repeated loads do not duplicate it', async () => {
  const retried = deferred<number>()
  const countLikes = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(() => retried.promise)
  const { user, rerender } = setup({ counter: { countLikes } })
  await screen.findByText('Likes unavailable')
  await user.click(retryCountButton())
  expect(countLikes).toHaveBeenCalledTimes(2)
  expect(screen.getByText('Likes unavailable')).toBeTruthy()
  expect(retryCountButton().disabled).toBe(true)
  expect(retryCountButton().getAttribute('aria-busy')).toBe('true')
  // A card mounting for the same paper loads it again while the retry is in flight.
  rerender({ withCount: true })
  expect(countLikes).toHaveBeenCalledTimes(2)
  await act(async () => retried.resolve(4))
  expect(screen.getAllByText('4 likes')).toHaveLength(2)
})

test('a retry that fails again re-enables the count retry', async () => {
  const countLikes = vi.fn(async () => { throw new Error('offline') })
  const { user } = setup({ counter: { countLikes } })
  await screen.findByText('Likes unavailable')
  await user.click(retryCountButton())
  await waitFor(() => expect(retryCountButton().disabled).toBe(false))
  expect(countLikes).toHaveBeenCalledTimes(2)
})

test('retrying the like-state lookup also retries a failed count', async () => {
  const countLikes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(1)
  const hasLiked = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(true)
  const { user } = setup({ counter: { countLikes }, store: fakeStore({ hasLiked }) })
  await screen.findByText('Likes unavailable')
  const alertRetry = await screen.findByRole('button', { name: 'Retry' })
  // The alert's Retry recovers both, so the count Retry stays hidden while the alert shows.
  expect(screen.queryByRole('button', { name: 'Retry like count' })).toBeNull()
  await user.click(alertRetry)
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  expect(await screen.findByText('1 like')).toBeTruthy()
  expect(countLikes).toHaveBeenCalledTimes(2)
  expect(hasLiked).toHaveBeenCalledTimes(2)
})

test('a later load re-requests a failed count without clicking Retry', async () => {
  const countLikes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(7)
  const { rerender } = setup({ counter: { countLikes } })
  await screen.findByText('Likes unavailable')
  // A card for the same paper mounts and loads it again.
  rerender({ withCount: true })
  expect(await screen.findAllByText('7 likes')).toHaveLength(2)
  expect(countLikes).toHaveBeenCalledTimes(2)
})

test('a retried count that already includes a like made since is not counted twice', async () => {
  const countLikes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(4)
  const includesLike = vi.fn(async () => true)
  const { user } = setup({ counter: { countLikes, includesLike }, store: { ...fakeStore(), did: 'did:plc:reader' } })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  await user.click(retryCountButton())
  expect(await screen.findByText('4 likes')).toBeTruthy()
  expect(includesLike).toHaveBeenCalledWith('W123', 'did:plc:reader')
  // Later changes still apply on top of the reconciled count.
  await user.click(likeButton())
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  expect(screen.getByText('3 likes')).toBeTruthy()
})

test('a retried count the index has not caught up with keeps the session’s like', async () => {
  const countLikes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(3)
  const includesLike = vi.fn(async () => false)
  const { user } = setup({ counter: { countLikes, includesLike }, store: { ...fakeStore(), did: 'did:plc:reader' } })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  await user.click(retryCountButton())
  expect(await screen.findByText('4 likes')).toBeTruthy()
})

test('a retried count that already excludes an unlike made since is not reduced twice', async () => {
  const countLikes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(2)
  const includesLike = vi.fn(async () => false)
  const store = { ...fakeStore({ hasLiked: vi.fn(async () => true) }), did: 'did:plc:reader' }
  const { user } = setup({ counter: { countLikes, includesLike }, store })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  await user.click(likeButton())
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('false'))

  await user.click(retryCountButton())
  expect(await screen.findByText('2 likes')).toBeTruthy()
})

test('a failed index check keeps the session’s change on the retried count', async () => {
  const countLikes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(3)
  const includesLike = vi.fn(async () => { throw new Error('offline') })
  const { user } = setup({ counter: { countLikes, includesLike }, store: { ...fakeStore(), did: 'did:plc:reader' } })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  await user.click(retryCountButton())
  expect(await screen.findByText('4 likes')).toBeTruthy()
})

test('a like that overlaps a retried count keeps the session’s change instead of a mismatched index answer', async () => {
  const count = deferred<number>()
  const write = deferred()
  const countLikes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(() => count.promise)
  // The index check answers before the like lands; the count arrives after it was indexed.
  const includesLike = vi.fn(async () => false)
  const store = { ...fakeStore({ like: vi.fn(() => write.promise) }), did: 'did:plc:reader' }
  const { user } = setup({ counter: { countLikes, includesLike }, store })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  await user.click(retryCountButton())
  expect(includesLike).toHaveBeenCalledTimes(1)
  await user.click(likeButton())
  await act(async () => write.resolve())
  // The index now has the like, but the earlier check said it did not.
  includesLike.mockResolvedValue(true)
  countLikes.mockResolvedValueOnce(4)
  await act(async () => count.resolve(4))
  expect(await screen.findByText('4 likes')).toBeTruthy()
  expect(countLikes).toHaveBeenCalledTimes(3)
})

test('a count that arrives while an overlapping like is saving is checked again once it is saved', async () => {
  const write = deferred()
  const countLikes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(4)
  const includesLike = vi.fn(async () => false)
  const store = { ...fakeStore({ like: vi.fn(() => write.promise) }), did: 'did:plc:reader' }
  const { user } = setup({ counter: { countLikes, includesLike }, store })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  await user.click(likeButton())
  await user.click(retryCountButton())
  await act(async () => {})
  // The count is held back rather than shown with a baseline that may be wrong.
  expect(screen.getByText('Likes unavailable')).toBeTruthy()
  expect(screen.queryByText('5 likes')).toBeNull()
  includesLike.mockResolvedValue(true)
  await act(async () => write.resolve())
  expect(await screen.findByText('4 likes')).toBeTruthy()
  expect(countLikes).toHaveBeenCalledTimes(3)
})

test('a like already saving when the count is retried is checked again even if it lands first', async () => {
  const write = deferred()
  const count = deferred<number>()
  const countLikes = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(() => count.promise)
    .mockResolvedValue(4)
  const includesLike = vi.fn(async () => true)
  const store = { ...fakeStore({ like: vi.fn(() => write.promise) }), did: 'did:plc:reader' }
  const { user } = setup({ counter: { countLikes, includesLike }, store })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  await user.click(likeButton())
  await user.click(retryCountButton())
  expect(includesLike).not.toHaveBeenCalled()
  await act(async () => write.resolve())
  await act(async () => count.resolve(4))
  expect(await screen.findByText('4 likes')).toBeTruthy()
  expect(countLikes).toHaveBeenCalledTimes(3)
  // Only the request made after the like was saved checks the index, before and after its count.
  expect(includesLike).toHaveBeenCalledTimes(2)
})

test('a like indexed while the retried count is requested is checked again', async () => {
  const countLikes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(4)
  // The like reaches the index between the first check and the count.
  const includesLike = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
  const { user } = setup({ counter: { countLikes, includesLike }, store: { ...fakeStore(), did: 'did:plc:reader' } })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  await user.click(retryCountButton())
  expect(await screen.findByText('4 likes')).toBeTruthy()
  expect(countLikes).toHaveBeenCalledTimes(3)
  expect(includesLike).toHaveBeenCalledTimes(4)
})

test('a count that fails its second index check is shown with the session’s change', async () => {
  const countLikes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(3)
  const includesLike = vi.fn().mockResolvedValueOnce(false).mockRejectedValue(new Error('offline'))
  const { user } = setup({ counter: { countLikes, includesLike }, store: { ...fakeStore(), did: 'did:plc:reader' } })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  await user.click(retryCountButton())
  expect(await screen.findByText('4 likes')).toBeTruthy()
  expect(countLikes).toHaveBeenCalledTimes(2)
})

test('a retried count still in flight when the account switches is requested again for the new account', async () => {
  const count = deferred<number>()
  const countLikes = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(() => count.promise)
    .mockResolvedValue(4)
  const includesLike = vi.fn(async (_id: PaperId, did: string) => did === 'did:plc:second')
  const counter = { countLikes, includesLike }
  const first = { ...fakeStore(), did: 'did:plc:first' }
  const second = { ...fakeStore({ hasLiked: vi.fn(async () => true) }), did: 'did:plc:second' }
  const { rerender, user } = setup({ counter, store: first })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(retryCountButton())

  rerender({ counter, store: second })
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  await act(async () => count.resolve(4))
  // The new account's like is in the index, so it is not added again.
  expect(await screen.findByText('4 likes')).toBeTruthy()
  expect(countLikes).toHaveBeenCalledTimes(3)
  expect(includesLike).toHaveBeenCalledWith('W123', 'did:plc:second')
})

test('a count retried after switching accounts checks the new account', async () => {
  const countLikes = vi.fn().mockRejectedValue(new Error('offline'))
  const includesLike = vi.fn(async () => false)
  const counter = { countLikes, includesLike }
  const first = { ...fakeStore(), did: 'did:plc:first' }
  const second = { ...fakeStore({ hasLiked: vi.fn(async () => true) }), did: 'did:plc:second' }
  const { rerender, user } = setup({ counter, store: first })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  rerender({ counter, store: second })
  await waitFor(() => expect(likeButton().getAttribute('aria-pressed')).toBe('true'))
  includesLike.mockClear()
  countLikes.mockResolvedValueOnce(3)
  await user.click(retryCountButton())
  // The new account's like is not indexed yet, so it is added to the count.
  expect(await screen.findByText('4 likes')).toBeTruthy()
  expect(includesLike).toHaveBeenCalledWith('W123', 'did:plc:second')
  expect(includesLike).not.toHaveBeenCalledWith('W123', 'did:plc:first')
})

test('a count held back for a pending like is requested again when the account signs out', async () => {
  const write = deferred()
  const countLikes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(4)
  const includesLike = vi.fn(async () => false)
  const store = { ...fakeStore({ like: vi.fn(() => write.promise) }), did: 'did:plc:reader' }
  const { user, rerender } = setup({ counter: { countLikes, includesLike }, store })
  await screen.findByText('Likes unavailable')
  await waitFor(() => expect(likeButton().disabled).toBe(false))

  await user.click(likeButton())
  await user.click(retryCountButton())
  await act(async () => {})
  expect(screen.getByText('Likes unavailable')).toBeTruthy()

  // The old account's like never settles, but the signed-out page still gets the public count.
  rerender({ counter: { countLikes, includesLike }, store: null })
  expect(await screen.findByText('4 likes')).toBeTruthy()
  expect(countLikes).toHaveBeenCalledTimes(3)
})

test('a like made after an unchecked retried count was requested is not counted twice', async () => {
  const count = deferred<number>()
  const countLikes = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(() => count.promise)
    .mockResolvedValue(4)
  const includesLike = vi.fn(async () => true)
  const hasLiked = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(false)
  const store = { ...fakeStore({ hasLiked }), did: 'did:plc:reader' }
  const { user } = setup({ counter: { countLikes, includesLike }, store })
  await screen.findByText('Likes unavailable')

  // Both lookups failed, so the retried count starts before the like state is known.
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  await user.click(likeButton())
  await waitFor(() => expect(likeButton().disabled).toBe(false))
  // The count already includes the like.
  await act(async () => count.resolve(4))
  expect(await screen.findByText('4 likes')).toBeTruthy()
  expect(screen.queryByText('5 likes')).toBeNull()
})
