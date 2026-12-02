import type { PaperId } from '../../shared/paper'

/** The session was granted without permission to write likes. Signing in again requests it. */
export class LikePermissionError extends Error {}

/** Public like totals across all accounts. Rejects when the count is unavailable. */
export interface LikeCounter {
  countLikes(id: PaperId): Promise<number>
  /** Whether the public count includes a like from the account. Rejects when the index is unavailable. */
  includesLike?(id: PaperId, did: string): Promise<boolean>
}

/** The signed-in account's likes. Every method rejects on failure. */
export interface LikeStore {
  /** The account the store writes for, used to check whether the public count includes its like. */
  readonly did?: string
  hasLiked(id: PaperId): Promise<boolean>
  /** Liking an already-liked paper keeps a single like. */
  like(id: PaperId): Promise<void>
  unlike(id: PaperId): Promise<void>
}
