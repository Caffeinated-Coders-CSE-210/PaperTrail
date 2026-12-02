import { useEffect, useState } from 'react'
import type { Identity } from '../auth/session'
import { usableHandle } from './authors'

export function AuthorName({ did, viewer, lookup }: {
  did: string
  viewer?: Identity | null
  lookup: (did: string) => Promise<string | null>
}) {
  const ownHandle = viewer?.did === did && usableHandle(viewer.handle) ? viewer.handle : null
  const [resolved, setResolved] = useState<{ did: string; handle: string | null }>()
  useEffect(() => {
    if (ownHandle) return
    let active = true
    void lookup(did).then(handle => { if (active) setResolved({ did, handle }) })
    return () => { active = false }
  }, [did, ownHandle, lookup])
  const handle = ownHandle ?? (resolved?.did === did ? resolved.handle : null)
  const label = handle ? `@${handle}` : did.length > 24 ? `${did.slice(0, 14)}…${did.slice(-4)}` : did
  return <span className="reading-room__author" title={did} aria-label={handle ? `${label} (${did})` : did}>{label}</span>
}
