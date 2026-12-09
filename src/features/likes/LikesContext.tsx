import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PaperId } from '../../shared/paper'
import { constellationLikeCounter } from './constellation'
import { LikePermissionError, type LikeCounter, type LikeStore } from './service'

/** `retrying` keeps a failed count unavailable while a new request is in flight. */
type Count = number | 'error' | 'retrying'
type Liked = boolean | 'error'
export type WriteFailure = 'like' | 'unlike' | 'permission'

/**
 * One sign-in of an account, created whenever the store changes. Results from an earlier session are
 * ignored, even if the same store comes back. A write still running from an earlier session is not
 * tracked by the new one.
 */
interface Session {
  store: LikeStore | null
  /** Papers whose like state has been requested. */
  requested: Set<PaperId>
  /** Papers whose like state has loaded. */
  loaded: Set<PaperId>
  /** Papers with a write in progress. Blocks repeated clicks before the pending state renders. */
  writes: Set<PaperId>
  /** How many writes have started for each paper, to tell whether one overlapped a count request. */
  started: Map<PaperId, number>
  /** Papers whose count should be requested again when their write settles. */
  recount: Set<PaperId>
}

/** The active session's likes. */
interface AccountLikes {
  session: Session
  /**
   * Whether the public count includes each paper's like from this account: the like state when it was loaded,
   * or what the index reported alongside the latest count.
   */
  initial: Partial<Record<PaperId, boolean>>
  liked: Partial<Record<PaperId, Liked>>
  pending: ReadonlySet<PaperId>
  /** The last write that failed for each paper, cleared by the next attempt. */
  failed: Partial<Record<PaperId, WriteFailure>>
}

interface LikesValue {
  authPending: boolean
  counts: Partial<Record<PaperId, Count>>
  account: AccountLikes
  load(id: PaperId): void
  retry(id: PaperId): void
  /** Requests a failed count again. Ignored while a request for the paper is in flight. */
  retryCount(id: PaperId): void
  /** Restores the previous state and records the failure if the write fails. */
  toggle(id: PaperId): Promise<void>
}

const LikesContext = createContext<LikesValue | null>(null)

function newSession(store: LikeStore | null): Session {
  return { store, requested: new Set(), loaded: new Set(), writes: new Set(), started: new Map(), recount: new Set() }
}

function emptyAccount(session: Session): AccountLikes {
  return { session, initial: {}, liked: {}, pending: new Set(), failed: {} }
}

/**
 * Shares like counts and the signed-in account's likes across buttons and cards.
 * Mount once at the root with the account's store, or `null` when signed out.
 * The counter is expected to stay the same for the provider's lifetime.
 */
export function LikesProvider({
  store,
  authPending = false,
  counter = constellationLikeCounter,
  children,
}: {
  store: LikeStore | null
  /** While the session is being restored, disable the button instead of showing sign-in. */
  authPending?: boolean
  counter?: LikeCounter
  children: ReactNode
}) {
  const [session, setSession] = useState(() => newSession(store))
  if (session.store !== store) setSession(newSession(store))
  const [counts, setCounts] = useState<Partial<Record<PaperId, Count>>>({})
  const [savedAccount, setAccount] = useState(() => emptyAccount(session))
  const requestedCounts = useRef(new Set<PaperId>())
  const activeSession = useRef(session)

  const account = savedAccount.session === session ? savedAccount : emptyAccount(session)

  const update = useCallback((owner: Session, change: (account: AccountLikes) => AccountLikes) => {
    if (activeSession.current !== owner) return
    setAccount((prev) => change(prev.session === owner ? prev : emptyAccount(owner)))
  }, [])

  /** Starts a count request unless one is in flight or has succeeded. Failed requests can start again. */
  const loadCount = useCallback(function loadCount(id: PaperId, owner: Session) {
    if (requestedCounts.current.has(id)) return
    requestedCounts.current.add(id)
    setCounts((prev) => (prev[id] === 'error' ? { ...prev, [id]: 'retrying' } : prev))
    // Once the account's like state is known, a new count may already include a like or unlike made since.
    // Ask the index so the session's change is applied only when the count is missing it. The answer and the
    // count are separate snapshots, so the count is bracketed by two answers. If they differ, or a write
    // overlaps them, ask again once things settle and keep the previous count until then.
    const did = owner.store?.did
    const check = did && owner.loaded.has(id) && counter.includesLike
      ? () => counter.includesLike!(id, did).catch(() => undefined)
      : null
    const writesBefore = owner.started.get(id) ?? 0
    const writing = owner.writes.has(id)
    const overlapped = () => writing || owner.writes.has(id) || (owner.started.get(id) ?? 0) !== writesBefore
    const request = async () => {
      const before = check && !writing ? await check() : undefined
      const count = await counter.countLikes(id)
      const after = before !== undefined && check ? await check() : undefined
      // A failed check leaves the baseline alone instead of asking again.
      const changed = before !== undefined && after !== undefined && before !== after
      return { count, includes: changed ? undefined : after, changed }
    }
    request().then(
      ({ count, includes, changed }) => {
        const stale = activeSession.current !== owner
        // A write that started after an unchecked request may already be in its count, so ask again too.
        if (stale || changed || (did && counter.includesLike && overlapped())) {
          if (!stale && owner.writes.has(id)) owner.recount.add(id)
          else {
            requestedCounts.current.delete(id)
            loadCount(id, activeSession.current)
          }
          return
        }
        if (includes !== undefined) {
          update(owner, (prev) => ({ ...prev, initial: { ...prev.initial, [id]: includes } }))
        }
        setCounts((prev) => ({ ...prev, [id]: count }))
      },
      () => {
        // Forget the failure so the next load or retry asks again.
        requestedCounts.current.delete(id)
        setCounts((prev) => ({ ...prev, [id]: 'error' }))
      },
    )
  }, [counter, update])

  // Counts held back for an earlier session's write are requested again now, rather than when that write settles.
  useEffect(() => {
    const previous = activeSession.current
    activeSession.current = session
    if (previous === session) return
    for (const id of previous.recount) {
      requestedCounts.current.delete(id)
      loadCount(id, session)
    }
    previous.recount.clear()
  }, [session, loadCount])

  const load = useCallback((id: PaperId) => {
    loadCount(id, session)
    const { store, requested, loaded } = session
    if (!store || requested.has(id)) return
    requested.add(id)
    store.hasLiked(id).then(
      (value) => {
        loaded.add(id)
        update(session, (prev) => ({
          ...prev,
          initial: { ...prev.initial, [id]: value },
          liked: { ...prev.liked, [id]: value },
        }))
      },
      () => {
        requested.delete(id)
        update(session, (prev) => ({ ...prev, liked: { ...prev.liked, [id]: 'error' } }))
      },
    )
  }, [loadCount, session, update])

  const retryCount = useCallback((id: PaperId) => loadCount(id, session), [loadCount, session])

  /** Retries a failed like-state lookup and a failed count. A loaded like state is kept. */
  const retry = useCallback((id: PaperId) => {
    update(session, (prev) => {
      if (prev.liked[id] !== 'error') return prev
      const { [id]: _failed, ...liked } = prev.liked
      return { ...prev, liked }
    })
    load(id)
  }, [session, update, load])

  const toggle = useCallback(async (id: PaperId) => {
    const { store, writes, started } = session
    const current = account.liked[id]
    if (!store || typeof current !== 'boolean' || writes.has(id)) return

    function settle(liked: boolean, pending: boolean, failure?: WriteFailure) {
      update(session, (prev) => {
        const ids = new Set(prev.pending)
        if (pending) ids.add(id)
        else ids.delete(id)
        return {
          ...prev,
          liked: { ...prev.liked, [id]: liked },
          pending: ids,
          failed: { ...prev.failed, [id]: failure },
        }
      })
    }

    writes.add(id)
    started.set(id, (started.get(id) ?? 0) + 1)
    settle(!current, true)
    try {
      await (current ? store.unlike(id) : store.like(id))
      settle(!current, false)
    } catch (error) {
      settle(current, false, error instanceof LikePermissionError ? 'permission' : current ? 'unlike' : 'like')
    } finally {
      writes.delete(id)
      if (session.recount.delete(id)) {
        requestedCounts.current.delete(id)
        loadCount(id, activeSession.current)
      }
    }
  }, [account, session, update, loadCount])

  const value = useMemo(
    () => ({ authPending, counts, account, load, retry, retryCount, toggle }),
    [authPending, counts, account, load, retry, retryCount, toggle],
  )
  return <LikesContext.Provider value={value}>{children}</LikesContext.Provider>
}

export type LikeCountState = number | 'loading' | 'error'
export type LikedState = boolean | 'loading' | 'error' | 'signed-out' | 'restoring'

/** Like state for one paper, or `null` outside a `LikesProvider`. */
export function usePaperLikes(id: PaperId) {
  const likes = useContext(LikesContext)
  const load = likes?.load
  useEffect(() => { load?.(id) }, [load, id])
  if (!likes) return null

  const { account } = likes
  let liked: LikedState
  if (account.session.store) liked = account.liked[id] ?? 'loading'
  else liked = likes.authPending ? 'restoring' : 'signed-out'

  const stored = likes.counts[id]
  // A retry keeps showing the failure until a new count arrives.
  const countRetrying = stored === 'retrying'
  let count: LikeCountState = countRetrying ? 'error' : stored ?? 'loading'
  if (typeof count === 'number' && typeof liked === 'boolean') {
    // The public count comes from an index. Apply this session's change on top of it,
    // and count the account's own like even if the index has not caught up.
    count = Math.max(count - Number(account.initial[id]) + Number(liked), Number(liked))
  }

  return {
    count,
    countRetrying,
    liked,
    pending: account.pending.has(id),
    failure: account.failed[id],
    toggle: () => { void likes.toggle(id) },
    retry: () => likes.retry(id),
    retryCount: () => likes.retryCount(id),
  }
}

export function formatLikes(count: number) {
  return count === 1 ? '1 like' : `${count} likes`
}
