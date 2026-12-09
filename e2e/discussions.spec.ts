import { expect, test, type Page } from '@playwright/test'

const alice = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
const bob = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb'
const collection = 'app.papertrail.discussion.post'
const cid = 'bafkreibjfgx2gprinfvicegelk5kosd6y2frmqpqzwqkg7usac74l3t2v4'

for (const source of ['openalex', 'publication'] as const) {
  test(`${source}: two accounts publish and reply, recover lost responses, reload and keep parents and papers separate`, async ({ context, page }) => {
    const errors: string[] = []
    const records = new Map<string, { uri: string; cid: string; value: { subject: string; text: string } }>()
    const path = source === 'openalex' ? '/papers/W123' : `/publications/${encodeURIComponent(alice)}/paper-1`
    const otherPath = source === 'openalex' ? '/papers/W999' : `/publications/${encodeURIComponent(alice)}/paper-2`
    const subject = source === 'openalex' ? 'https://openalex.org/W123' : `at://${alice}/app.papertrail.paper/paper-1`
    let indexed = false
    let repliesIndexed = false
    let writes = 0
    let profileReads = 0
    await context.route('https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?**', route => {
      profileReads++
      expect(route.request().headers().authorization).toBeUndefined()
      const did = new URL(route.request().url()).searchParams.get('actor')
      return route.fulfill({ json: { did, handle: did === alice ? 'alice.bsky.social' : 'bob.bsky.social' } })
    })
    await context.route('https://api.openalex.org/works/**', route => route.fulfill({ json: {
      id: `https://openalex.org/${new URL(route.request().url()).pathname.split('/').pop()}`, title: 'Discussion sample', authorships: [],
    } }))
    await context.route('https://constellation.microcosm.blue/**', route => {
      const url = new URL(route.request().url())
      if (!url.pathname.endsWith('getBacklinks')) return route.fulfill({ json: { total: 0 } })
      expect(url.searchParams.get('source')).toBe(collection + ':subject')
      return route.fulfill({ json: { records: indexed ? [...records.values()]
        .filter(row => row.value.subject === url.searchParams.get('subject') && (row.value.subject === subject || repliesIndexed))
        .map(row => ({ did: row.uri.split('/')[2], collection, rkey: row.uri.split('/').pop() })) : [] } })
    })
    await context.route('https://plc.directory/**', route => {
      const did = new URL(route.request().url()).pathname.slice(1)
      return route.fulfill({ json: { id: did, service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.discussions.test' }] } })
    })
    await context.route('https://pds.discussions.test/**', route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.pathname.endsWith('createRecord')) {
        const data = request.postDataJSON()
        expect(data.collection).toBe(collection)
        if (data.record.subject === subject) expect(data.repo).toBe(alice)
        else {
          expect(data.repo).toBe(bob)
          expect(data.record.subject).toBe([...records.values()][0].uri)
        }
        expect(request.headers().authorization).toBe('Bearer test-account')
        writes++
        const row = { uri: `at://${data.repo}/${collection}/${data.rkey}`, cid, value: data.record }
        records.set(row.uri, row)
        return route.abort('failed') // Committed; response lost. The app must recover by key.
      }
      if (url.pathname.endsWith('listRecords')) return route.fulfill({ json: { records: [] } })
      const requestedCollection = url.searchParams.get('collection')
      const key = url.searchParams.get('rkey')
      if (requestedCollection === 'app.papertrail.paper') return route.fulfill({ json: {
        uri: `at://${alice}/app.papertrail.paper/${key}`, cid,
        value: { $type: 'app.papertrail.paper', title: 'Discussion sample', authors: ['Researcher'], createdAt: '2026-12-01T12:00:00Z',
          pdf: { $type: 'blob', ref: { $link: cid }, mimeType: 'application/pdf', size: 24 } },
      } })
      const row = records.get(`at://${url.searchParams.get('repo')}/${requestedCollection}/${key}`)
      if (indexed && requestedCollection === collection && url.searchParams.get('repo') === alice) expect(request.headers().authorization).toBeUndefined()
      return route.fulfill(row ? { json: row } : { status: 400, json: { error: 'RecordNotFound' } })
    })
    async function signIn(browserPage: Page, did: string) {
      browserPage.on('pageerror', error => errors.push(error.message))
      await browserPage.route('**/src/features/auth/browserAuth.ts*', route => route.fulfill({ contentType: 'text/javascript', body: `
        const handler = (path, init) => fetch('https://pds.discussions.test' + path, {
          ...init, headers: { ...init?.headers, Authorization: 'Bearer test-account' }
        });
        export const browserAuth = {
          onSessionEnded: () => () => {}, restoreSession: async () => ({ did: '${did}', handle: '${did === alice ? 'alice.bsky.social' : 'bob.bsky.social'}' }),
          getFetchHandler: () => handler, signIn: async () => {}, signOut: async () => {},
        };
      ` }))
    }
    await signIn(page, alice)
    await page.goto(path)
    const room = page.getByRole('region', { name: 'Reading Room' })
    await room.getByRole('textbox', { name: 'Your post' }).fill('Does this result generalize?')
    await room.getByRole('button', { name: 'Post publicly' }).click()
    await expect(room.getByText('Post saved publicly.', { exact: true })).toBeVisible()
    await room.getByRole('button', { name: 'Refresh discussion' }).click()
    await expect(room.getByRole('article')).toHaveCount(1) // Index lag must not hide our confirmed post.
    await expect(room.getByRole('article')).toContainText('@alice.bsky.social')
    expect(profileReads).toBe(0) // Own handle is already known from authentication.
    expect(writes).toBe(1)
    await room.screenshot({ path: `/tmp/papertrail-31-${source}-saved-desktop.png` })
    await page.setViewportSize({ width: 320, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await room.screenshot({ path: `/tmp/papertrail-31-${source}-saved-mobile.png` })

    indexed = true
    const reader = await context.newPage()
    await signIn(reader, bob)
    await reader.goto(path)
    const otherRoom = reader.getByRole('region', { name: 'Reading Room' })
    await expect(otherRoom.getByRole('article')).toContainText('@alice.bsky.social')
    await expect(otherRoom.getByLabel(`@alice.bsky.social (${alice})`)).toHaveAttribute('title', alice)
    await expect(otherRoom.getByRole('article')).toContainText('Does this result generalize?')
    await reader.reload()
    await expect(otherRoom.getByRole('article')).toHaveCount(1)
    await reader.screenshot({ path: `/tmp/papertrail-31-${source}-desktop.png`, fullPage: true })
    await reader.setViewportSize({ width: 320, height: 800 })
    await expect(otherRoom.getByRole('textbox')).toBeVisible()
    expect(await reader.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await reader.screenshot({ path: `/tmp/papertrail-31-${source}-mobile.png`, fullPage: true })
    // Bob replies to Alice; the write commits but the response is lost again.
    await otherRoom.getByRole('button', { name: 'Replies', exact: true }).click()
    const replyThread = otherRoom.getByRole('region', { name: 'Replies', exact: true })
    await expect(replyThread.getByText('No replies yet.')).toBeVisible()
    await replyThread.getByRole('textbox', { name: 'Your reply' }).fill('Yes, on a second dataset.')
    await replyThread.getByRole('button', { name: 'Reply publicly' }).click()
    await expect(replyThread.getByText('Reply saved publicly.', { exact: true })).toBeVisible()
    await expect(replyThread.getByRole('article')).toContainText('@bob.bsky.social')
    await expect(otherRoom.getByRole('button', { name: /Refresh/ })).toHaveCount(1)
    await otherRoom.getByRole('button', { name: 'Refresh discussion' }).click()
    await expect(replyThread.getByRole('article')).toHaveCount(1)
    expect(await replyThread.evaluate(thread => {
      const reply = thread.querySelector('article')!
      const composer = thread.querySelector('form')!
      return Boolean(reply.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING)
    })).toBe(true)
    expect(writes).toBe(2)

    // Another author has a different top-level post with the identical record key.
    const original = [...records.values()][0]
    const twinUri = original.uri.replace(alice, bob)
    records.set(twinUri, { ...original, uri: twinUri, value: { ...original.value, text: 'Another post' } })
    repliesIndexed = true
    await page.reload()
    await expect(room.getByText('Another post', { exact: true })).toBeVisible()
    await expect(room.getByText('Yes, on a second dataset.', { exact: true })).toHaveCount(0)
    const originalArticle = room.getByRole('article').filter({ has: page.getByText('Does this result generalize?', { exact: true }) })
    await originalArticle.getByRole('button', { name: 'Replies', exact: true }).click()
    const savedReplies = originalArticle.getByRole('region', { name: 'Replies', exact: true })
    await expect(savedReplies.getByRole('article')).toContainText('Yes, on a second dataset.')
    await expect(savedReplies.getByRole('article')).toContainText('@bob.bsky.social')
    const twin = room.getByRole('article').filter({ has: page.getByText('Another post', { exact: true }) })
    await twin.getByRole('button', { name: 'Replies', exact: true }).click()
    await expect(twin.getByText('No replies yet.')).toBeVisible()
    await expect(twin.getByText('Yes, on a second dataset.')).toHaveCount(0)
    await page.setViewportSize({ width: 1280, height: 900 })
    await room.screenshot({ path: `/tmp/papertrail-32-${source}-desktop.png` })
    await page.setViewportSize({ width: 320, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await room.screenshot({ path: `/tmp/papertrail-32-${source}-mobile.png` })

    await reader.goto(otherPath)
    await expect(otherRoom.getByText('No discussion posts yet.')).toBeVisible()
    await expect(otherRoom.getByRole('article')).toHaveCount(0)
    expect(errors).toEqual([])
    await reader.close()
  })
}
