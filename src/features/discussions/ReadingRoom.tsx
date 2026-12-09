import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { PaperRef } from '../../shared/paper'
import type { Identity } from '../auth/session'
import { AuthorName } from './AuthorName'
import { createAuthorLookup } from './authors'
import { MAX_POST_LENGTH, postSubject, type DiscussionPost } from './model'
import { discussionErrorMessage, type DiscussionService, type PostAttempt } from './service'

interface ReadingRoomProps { paperRef: PaperRef; service: DiscussionService; canPost: boolean; viewer?: Identity | null }

export function ReadingRoom(props: ReadingRoomProps) {
  return <Room key={postSubject(props.paperRef)} {...props} />
}

function mergePosts(previous: DiscussionPost[], incoming: DiscussionPost[]) {
  return [...new Map([...previous, ...incoming].map(post => [post.uri, post])).values()]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.uri.localeCompare(b.uri))
}

function Room({ paperRef, service, canPost, viewer }: ReadingRoomProps) {
  const inputId = useId()
  const lookup = useMemo(() => createAuthorLookup(), [])
  const subject = postSubject(paperRef)
  const [posts, setPosts] = useState<DiscussionPost[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [skipped, setSkipped] = useState(false)
  const [cursor, setCursor] = useState<string>()
  const reading = useRef<AbortController | null>(null)
  const writing = useRef<AbortController | null>(null)
  const attempt = useRef<PostAttempt | null>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [writeError, setWriteError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const length = Array.from(draft.trim()).length
  useEffect(() => {
    void load()
    return () => {
      reading.current?.abort()
      reading.current = null
      writing.current?.abort()
    }
    // Subject is the semantic paper identity; parent renders may recreate paperRef.
  }, [service, subject])

  async function submit() {
    if (!canPost || writing.current || !length || length > MAX_POST_LENGTH) return
    const controller = new AbortController()
    writing.current = controller
    setSaving(true); setWriteError(null); setSaved(false)
    try {
      attempt.current ??= service.prepare(paperRef, draft)
      const post = await attempt.current.publish(controller.signal)
      if (controller.signal.aborted) return
      setPosts(previous => mergePosts(previous, [post]))
      setDraft(''); setSaved(true); attempt.current = null
    } catch (error) { if (!controller.signal.aborted) setWriteError(discussionErrorMessage(error)) }
    finally {
      if (writing.current === controller) writing.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  async function load(requestCursor?: string) {
    if (reading.current) return
    const controller = new AbortController()
    reading.current = controller
    setLoading(true); setLoadError(false)
    try {
      const page = await service.list(paperRef, requestCursor, controller.signal)
      if (controller.signal.aborted) return
      setPosts(previous => mergePosts(previous, page.posts))
      setSkipped(previous => previous || page.skipped > 0)
      setLoadError(page.failedUris.length > 0)
      if (!page.failedUris.length) setCursor(page.cursor)
    } catch { if (!controller.signal.aborted) setLoadError(true) }
    finally {
      if (reading.current === controller) reading.current = null
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  return <section className="reading-room" aria-label="Reading Room">
    <h2>Reading Room</h2>
    <p className="reading-room__intro">Notes, summaries and questions about this paper.</p>
    {canPost ? <form onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="reading-room__composer-heading">
        <label htmlFor={inputId}>Your post</label>
        <span id={`${inputId}-visibility`} className="reading-room__muted">Posts are public</span>
      </div>
      <textarea id={inputId} aria-describedby={`${inputId}-visibility ${inputId}-count`} value={draft} disabled={saving} rows={3} onChange={event => {
        if (event.target.value.trim() !== draft.trim()) attempt.current = null
        setDraft(event.target.value); setWriteError(null); setSaved(false)
      }} />
      <div className="reading-room__actions">
        <span id={`${inputId}-count`} className="reading-room__muted">{length.toLocaleString()} / {MAX_POST_LENGTH.toLocaleString()} characters</span>
        <div className="reading-room__submit">
          {saved && <span role="status" className="reading-room__muted">Post saved publicly.</span>}
          <button className="reading-room__primary" disabled={saving || !length || length > MAX_POST_LENGTH} type="submit">
            {saving ? 'Posting…' : writeError ? 'Retry post' : 'Post publicly'}
          </button>
        </div>
      </div>
      {writeError && <p role="alert">{writeError}</p>}
    </form> : <p><a href="/">Sign in to post</a></p>}
    <div className="reading-room__discussion-heading">
      <h3>Discussion</h3>
      <button disabled={loading} onClick={() => void load(cursor)}>
        {loadError ? 'Retry loading posts' : cursor ? 'Load more posts' : 'Refresh posts'}
      </button>
    </div>
    {loading && <p role="status">Loading discussion…</p>}
    {loadError && <p role="alert">Some posts could not be loaded. Retry to check for more.</p>}
    {skipped && <p>Some invalid posts were skipped.</p>}
    {!loading && !loadError && !cursor && !posts.length && <p>No discussion posts yet.</p>}
    <p className="reading-room__muted">Newest loaded posts first. New posts may take a moment to appear for others.</p>
    {posts.map(post => <article key={post.uri} className="reading-room__post">
      <div className="reading-room__post-meta">
        <AuthorName did={post.authorDid} viewer={viewer} lookup={lookup} />
        <time dateTime={post.createdAt}>{new Date(post.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
      </div>
      <p className="reading-room__text">{post.text}</p>
    </article>)}
  </section>
}
