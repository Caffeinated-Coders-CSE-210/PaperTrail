import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { PaperRef } from '../../shared/paper'
import type { Identity } from '../auth/session'
import { AuthorName } from './AuthorName'
import { createAuthorLookup } from './authors'
import { MAX_POST_LENGTH, postSubject, type DiscussionPost, type DiscussionTarget } from './model'
import { discussionErrorMessage, type DiscussionService, type PostAttempt } from './service'

interface ReadingRoomProps { paperRef: PaperRef; service: DiscussionService; canPost: boolean; viewer?: Identity | null }

export function ReadingRoom(props: ReadingRoomProps) {
  return <Room key={postSubject(props.paperRef)} {...props} />
}

function mergePosts(previous: DiscussionPost[], incoming: DiscussionPost[]) {
  return [...new Map([...previous, ...incoming].map(post => [post.uri, post])).values()]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.uri.localeCompare(b.uri))
}

function Room({ paperRef, ...props }: ReadingRoomProps) {
  const lookup = useMemo(() => createAuthorLookup(), [])
  const [refreshVersion, setRefreshVersion] = useState(0)
  return <section className="reading-room" aria-label="Reading Room">
    <h2>Reading Room</h2>
    <p className="reading-room__intro">Notes, summaries and questions about this paper.</p>
    <DiscussionThread target={paperRef} lookup={lookup} refreshVersion={refreshVersion}
      onRefresh={() => setRefreshVersion(version => version + 1)} {...props} />
  </section>
}

interface ThreadProps extends Omit<ReadingRoomProps, 'paperRef'> {
  target: DiscussionTarget
  lookup: ReturnType<typeof createAuthorLookup>
  refreshVersion: number
  active?: boolean
  onRefresh?: () => void
}

function DiscussionThread({ target, service, canPost, viewer, lookup, refreshVersion, active = true, onRefresh }: ThreadProps) {
  const inputId = useId()
  const subject = postSubject(target)
  const isReply = target.source === 'post'
  const noun = isReply ? 'reply' : 'post'
  const plural = isReply ? 'replies' : 'posts'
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
    // Exact target identity is stable even when a parent render recreates the reference.
  }, [service, subject])

  const lastRefresh = useRef(refreshVersion)
  useEffect(() => {
    if (lastRefresh.current === refreshVersion) return
    lastRefresh.current = refreshVersion
    // Hidden threads retain drafts but do not fetch on a room refresh.
    // Keep this separate from lifecycle cleanup so refreshing never aborts a write.
    if (active) void load()
  }, [refreshVersion, active])

  async function submit() {
    if (!canPost || writing.current || !length || length > MAX_POST_LENGTH) return
    const controller = new AbortController()
    writing.current = controller
    setSaving(true); setWriteError(null); setSaved(false)
    try {
      attempt.current ??= service.prepare(target, draft)
      const post = await attempt.current.publish(controller.signal)
      if (controller.signal.aborted) return
      setPosts(previous => mergePosts(previous, [post]))
      setDraft(''); setSaved(true); attempt.current = null
    } catch (error) { if (!controller.signal.aborted) setWriteError(discussionErrorMessage(error, isReply)) }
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
      const page = await service.list(target, requestCursor, controller.signal)
      if (controller.signal.aborted) return
      setPosts(previous => mergePosts(previous, page.posts))
      setSkipped(previous => previous || page.skipped > 0)
      setLoadError(page.failedUris.length > 0)
      setCursor(page.failedUris.length ? requestCursor : page.cursor)
    } catch {
      if (!controller.signal.aborted) { setLoadError(true); setCursor(requestCursor) }
    }
    finally {
      if (reading.current === controller) reading.current = null
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  const composer = canPost ? <form onSubmit={event => { event.preventDefault(); void submit() }}>
      <div className="reading-room__composer-heading">
        <label htmlFor={inputId}>Your {noun}</label>
        <span id={`${inputId}-visibility`} className="reading-room__muted">{isReply ? 'Replies' : 'Posts'} are public</span>
      </div>
      <textarea id={inputId} aria-describedby={`${inputId}-visibility ${inputId}-count`} value={draft} disabled={saving} rows={3} onChange={event => {
        if (event.target.value.trim() !== draft.trim()) attempt.current = null
        setDraft(event.target.value); setWriteError(null); setSaved(false)
      }} />
      <div className="reading-room__actions">
        <span id={`${inputId}-count`} className="reading-room__muted">{length.toLocaleString()} / {MAX_POST_LENGTH.toLocaleString()} characters</span>
        <div className="reading-room__submit">
          {saved && <span role="status" className="reading-room__muted">{isReply ? 'Reply' : 'Post'} saved publicly.</span>}
          <button className="reading-room__primary" disabled={saving || !length || length > MAX_POST_LENGTH} type="submit">
            {saving ? 'Posting…' : writeError ? `Retry ${noun}` : isReply ? 'Reply publicly' : 'Post publicly'}
          </button>
        </div>
      </div>
      {writeError && <p role="alert">{writeError}</p>}
    </form> : <p><a href="/">Sign in to {isReply ? 'reply' : 'post'}</a></p>

  return <>
    {!isReply && composer}
    <div className="reading-room__discussion-heading">
      {isReply ? <h4>Replies</h4> : <h3>Discussion</h3>}
      {!isReply && <button disabled={loading} onClick={onRefresh}>Refresh discussion</button>}
    </div>
    {(loadError || cursor) && <button disabled={loading} onClick={() => void load(cursor)}>
      {loadError ? `Retry loading ${plural}` : `Load more ${plural}`}
    </button>}
    {loading && <p role="status">Loading {isReply ? 'replies' : 'discussion'}…</p>}
    {loadError && <p role="alert">Some {plural} could not be loaded. Retry to check for more.</p>}
    {skipped && <p>Some invalid {plural} were skipped.</p>}
    {!loading && !loadError && !cursor && !posts.length && <p>{isReply ? 'No replies yet.' : 'No discussion posts yet.'}</p>}
    <p className="reading-room__muted">Newest loaded {plural} first. New {plural} may take a moment to appear for others.</p>
    {posts.map(post => <article key={post.uri} className="reading-room__post">
      <div className="reading-room__post-meta">
        <AuthorName did={post.authorDid} viewer={viewer} lookup={lookup} />
        <time dateTime={post.createdAt}>{new Date(post.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
      </div>
      <p className="reading-room__text">{post.text}</p>
      {target.source !== 'post' && <Replies target={{ source: 'post', uri: post.uri, paper: target }}
        service={service} canPost={canPost} viewer={viewer} lookup={lookup} refreshVersion={refreshVersion} />}
    </article>)}
    {isReply && composer}
  </>
}

function Replies(props: ThreadProps) {
  const id = useId()
  const [visibility, setVisibility] = useState<'unopened' | 'open' | 'closed'>('unopened')
  const expanded = visibility === 'open'
  return <>
    <button className="reading-room__replies-toggle" aria-expanded={expanded} aria-controls={id}
      onClick={() => setVisibility(expanded ? 'closed' : 'open')}>
      {expanded ? 'Hide replies' : 'Replies'}
    </button>
    <section id={id} className="reading-room__replies" aria-label="Replies" hidden={!expanded}>
      {visibility !== 'unopened' && <DiscussionThread {...props} active={expanded} />}
    </section>
  </>
}
