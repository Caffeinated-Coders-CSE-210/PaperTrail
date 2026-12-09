import { expect, test as base } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

/**
 * Chromium logs every 4xx/5xx response as a console error. These tests fail requests on purpose,
 * and a missing like record is a 400 from the PDS.
 */
const expectedFailure = /Failed to load resource: the server responded with a status of (400|500)/

const test = base.extend<{ noBrowserErrors: void }>({
  noBrowserErrors: [async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error' && !expectedFailure.test(message.text())) errors.push(message.text())
    })
    await use()
    expect(errors).toEqual([])
  }, { auto: true }],
})

const paper = {
  id: 'https://openalex.org/W123',
  title: 'E2E test paper',
  authorships: [{ author: { display_name: 'Alex Researcher' } }],
  publication_year: 2025,
  publication_date: '2025-03-12',
  abstract_inverted_index: { A: [0], useful: [1], 'abstract.': [2] },
  primary_topic: { field: { display_name: 'Computer Science' } },
  keywords: [{ display_name: 'Testing' }],
  best_oa_location: { landing_page_url: 'https://papers.example.test/W123' },
}

const PDS = 'https://pds.e2e.test'
const CONSTELLATION = 'https://constellation.microcosm.blue/**'
const cors = { 'Access-Control-Allow-Origin': '*' }

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) })
}

/**
 * Signs in a fake account whose PDS requests go to `PDS`, so each test can fail or answer them.
 * `likeLookupFails` decides whether the account's like-state lookup fails.
 */
async function mockServices(page: Page, { likeLookupFails = () => false }: { likeLookupFails?: () => boolean } = {}) {
  await page.route('**/src/features/auth/browserAuth.ts*', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export const browserAuth = {
        onSessionEnded: () => () => {},
        restoreSession: async () => ({
          did: 'did:plc:e2e-reader',
          handle: 'reader.test',
          displayName: 'E2E Reader',
        }),
        getFetchHandler: () => (path, init) => fetch(new URL(path, '${PDS}'), init),
        signIn: async () => {},
        signOut: async () => {},
      }
    `,
  }))

  await page.route('https://api.openalex.org/works**', (route) => json(route, paper))

  await page.route(`${PDS}/**`, (route) => {
    const url = new URL(route.request().url())
    const isLikeLookup = url.pathname.endsWith('/com.atproto.repo.getRecord')
      && url.searchParams.get('collection') === 'app.papertrail.like'
    if (isLikeLookup && likeLookupFails()) return json(route, { error: 'InternalServerError' }, 500)
    // Other features (bookmarks) list their records; give them an empty account.
    if (url.pathname.endsWith('/com.atproto.repo.listRecords')) return json(route, { records: [] })
    return json(route, { error: 'RecordNotFound' }, 400)
  })
}

/** Fails like-count requests until `recover()` is called, then answers with `total`. */
async function mockCounts(page: Page, total: number, { hold }: { hold?: Promise<void> } = {}) {
  let available = false
  let requests = 0
  await page.route(CONSTELLATION, async (route) => {
    // The account's like is never in the index here; only count requests are tallied.
    if (new URL(route.request().url()).pathname.endsWith('.getBacklinks')) return json(route, { total: 0, records: [] })
    requests += 1
    if (!available) return json(route, { error: 'unavailable' }, 500)
    await hold
    return json(route, { total })
  })
  return {
    recover: () => { available = true },
    requests: () => requests,
  }
}

const countRetry = (page: Page) => page.getByRole('button', { name: 'Retry like count' })
const likeButton = (page: Page) => page.getByRole('button', { name: 'Like', exact: true })
const likeStateAlert = (page: Page) => page.getByRole('alert').filter({ hasText: 'Could not check whether you liked this paper.' })

test('a failed like count can be retried without reloading the page', async ({ page }) => {
  await mockServices(page)
  const counts = await mockCounts(page, 5)
  await page.goto('/papers/W123')

  await expect(page.getByText('Likes unavailable')).toBeVisible()
  await expect(likeButton(page)).toBeEnabled()
  // The page may already have asked again on its own (e.g. when the session restored), so count from here.
  const before = counts.requests()
  counts.recover()
  await countRetry(page).click()

  await expect(page.getByText('5 likes')).toBeVisible()
  await expect(countRetry(page)).toHaveCount(0)
  await expect(likeButton(page)).toBeEnabled()
  expect(counts.requests()).toBe(before + 1)
})

test('the count stays unavailable and the retry is disabled while the retry is in flight', async ({ page }) => {
  let release!: () => void
  const hold = new Promise<void>((resolve) => { release = resolve })
  await mockServices(page)
  const counts = await mockCounts(page, 4, { hold })
  await page.goto('/papers/W123')

  await expect(page.getByText('Likes unavailable')).toBeVisible()
  await expect(likeButton(page)).toBeEnabled()
  const before = counts.requests()
  counts.recover()
  await countRetry(page).click()

  await expect(countRetry(page)).toBeDisabled()
  await expect(countRetry(page)).toHaveText('Retrying…')
  await expect(page.getByText('Likes unavailable')).toBeVisible()
  expect(counts.requests()).toBe(before + 1)

  release()
  await expect(page.getByText('4 likes')).toBeVisible()
  expect(counts.requests()).toBe(before + 1)
})

test('when the count and the like state both fail, one Retry recovers both', async ({ page }) => {
  let lookupFails = true
  await mockServices(page, { likeLookupFails: () => lookupFails })
  const counts = await mockCounts(page, 2)
  await page.goto('/papers/W123')

  await expect(likeStateAlert(page)).toBeVisible()
  await expect(page.getByText('Likes unavailable')).toBeVisible()
  await expect(countRetry(page)).toHaveCount(0)

  lookupFails = false
  counts.recover()
  await likeStateAlert(page).getByRole('button', { name: 'Retry' }).click()

  await expect(page.getByText('2 likes')).toBeVisible()
  await expect(likeButton(page)).toBeEnabled()
  await expect(likeStateAlert(page)).toHaveCount(0)
})
