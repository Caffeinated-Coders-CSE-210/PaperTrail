import { useLayoutEffect, useMemo, useRef } from 'react'
import type { PaperRef } from '../../shared/paper'
import { useAuth } from '../auth/AuthProvider'
import { createDiscussionService } from './service'
import { ReadingRoom } from './ReadingRoom'
import './discussions.css'

export function AccountReadingRoom({ paperRef }: { paperRef: PaperRef }) {
  const { identity, fetchHandler, pending } = useAuth()
  const did = identity?.did
  const current = useRef({ did, fetchHandler, pending })
  useLayoutEffect(() => { current.current = { did, fetchHandler, pending } }, [did, fetchHandler, pending])
  const canPost = !!did && !!fetchHandler && pending === null
  const service = useMemo(() => createDiscussionService(did && fetchHandler && pending === null ? {
    did, fetchHandler,
    isActive: () => current.current.did === did && current.current.fetchHandler === fetchHandler && current.current.pending === null,
  } : null), [did, fetchHandler, pending])
  return <ReadingRoom key={`${did ?? 'visitor'}:${pending ?? 'ready'}`} paperRef={paperRef} service={service} canPost={canPost} viewer={identity} />
}
