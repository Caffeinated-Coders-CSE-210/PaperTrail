import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import type { FetchHandler, Identity } from '../auth/session'
import { AccountReadingRoom } from './AccountReadingRoom'

const auth = vi.hoisted(() => ({ identity: null as Identity | null, fetchHandler: null as FetchHandler | null, pending: null as string | null }))
// Discussion performs a public read on mount; keep this suite independent of the network.
vi.mock('../community/discovery', () => ({
  listPaperRecords: async () => ({ records: [], failedUris: [] }),
  listSubjectRecords: async () => ({ records: [], failedUris: [] }),
}))

vi.mock('../auth/AuthProvider', () => ({ useAuth: () => auth }))
afterEach(() => { cleanup(); auth.identity = null; auth.fetchHandler = null; auth.pending = null })
const paperRef = { source: 'openalex', id: 'W123' } as const

test('only offers posting for a ready authorized account and clears the previous account’s draft', async () => {
  const view = render(<AccountReadingRoom paperRef={paperRef} />)
  expect(screen.queryByRole('textbox')).toBeNull()
  auth.identity = { did: 'did:web:alice.example', handle: 'alice.example' }
  auth.fetchHandler = vi.fn()
  view.rerender(<AccountReadingRoom paperRef={paperRef} />)
  await userEvent.type(screen.getByRole('textbox'), 'Alice draft')
  auth.identity = { did: 'did:web:bob.example', handle: 'bob.example' }
  view.rerender(<AccountReadingRoom paperRef={paperRef} />)
  expect(screen.getByRole('textbox')).toHaveProperty('value', '')
  auth.pending = 'sign-out'
  view.rerender(<AccountReadingRoom paperRef={paperRef} />)
  expect(screen.queryByRole('textbox')).toBeNull()
})

test('a write completed after sign-out cannot display success or trigger recovery requests', async () => {
  let finish!: (response: Response) => void
  const fetchHandler = vi.fn(() => new Promise<Response>(resolve => { finish = resolve }))
  auth.identity = { did: 'did:web:alice.example', handle: 'alice.example' }
  auth.fetchHandler = fetchHandler
  const view = render(<AccountReadingRoom paperRef={paperRef} />)
  await userEvent.type(screen.getByRole('textbox'), 'Question')
  await userEvent.click(screen.getByRole('button', { name: 'Post publicly' }))
  auth.identity = null; auth.fetchHandler = null
  view.rerender(<AccountReadingRoom paperRef={paperRef} />)
  await act(async () => { finish(Response.json({ error: 'Offline' }, { status: 503 })) })
  expect(screen.queryByRole('article')).toBeNull()
  expect(screen.queryByText('Post saved publicly.')).toBeNull()
  expect(fetchHandler).toHaveBeenCalledTimes(1)
})
