import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { AuthorName } from './AuthorName'

afterEach(cleanup)
const did = 'did:plc:oigzezbqmx5kajsifwrrppcs'
test('shows the current account handle immediately without a public lookup', () => {
  const lookup = vi.fn()
  render(<AuthorName did={did} viewer={{ did, handle: 'rnithin.bsky.social' }} lookup={lookup} />)
  expect(screen.getByText('@rnithin.bsky.social')).toBeTruthy()
  expect(screen.getByLabelText(`@rnithin.bsky.social (${did})`).getAttribute('title')).toBe(did)
  expect(lookup).not.toHaveBeenCalled()
})
test('resolves other authors and keeps a shortened, accessible DID when lookup is unavailable', async () => {
  const lookup = vi.fn().mockResolvedValueOnce('alice.bsky.social').mockResolvedValue(null)
  const view = render(<AuthorName did={did} lookup={lookup} />)
  expect(await screen.findByText('@alice.bsky.social')).toBeTruthy()
  view.rerender(<AuthorName did="did:plc:bbbbbbbbbbbbbbbbbbbbbbbb" lookup={lookup} />)
  await act(async () => {})
  const fallback = screen.getByLabelText('did:plc:bbbbbbbbbbbbbbbbbbbbbbbb')
  expect(fallback.textContent).toBe('did:plc:bbbbbb…bbbb')
  expect(fallback.getAttribute('title')).toBe('did:plc:bbbbbbbbbbbbbbbbbbbbbbbb')
})
test('a late lookup cannot label a different author', async () => {
  let finish!: (handle: string | null) => void
  const lookup = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValue(null)
  const view = render(<AuthorName did={did} lookup={lookup} />)
  view.rerender(<AuthorName did="did:web:bob.example" lookup={lookup} />)
  await act(async () => { finish('alice.bsky.social') })
  expect(screen.queryByText('@alice.bsky.social')).toBeNull()
  expect(screen.getByLabelText('did:web:bob.example')).toBeTruthy()
})
