# Discussion replies: development and verification (#32)

## Contract and approach, before implementation

Started on `issue_32_integration`, clean at `9add64e` (the committed #31 work).
This is a stacked change on #31. No new collection, OAuth permission, dependency,
router or global state is planned.

A discussion record describes text about its `subject`. A top-level post targets
the canonical paper URI; a reply targets the full AT URI of its parent post.
Both use `app.papertrail.discussion.post`, with the existing text and timestamp
rules and repository ownership as author identity. Exact-subject queries keep
the room's post list separate from each parent's replies.

The application supports one reply level. Before the first write of an attempt,
read the parent publicly and verify that it is a top-level post for the current
paper. This is a check at that moment, not an atomic guarantee against a later
parent deletion. Retries retain their identity and can recover a committed reply.

Expected user behavior and tests:

1. Existing paper lists remain unchanged; a reply appears only beneath the exact
   parent, even when two authors use the same record key. Both paper types work.
2. Expand Replies to load the thread. Visitors can read; only an active account
   can submit. Reuse handles/DID fallbacks, timestamps and the current styles.
3. Reject blank/oversized replies. Preserve drafts on failure and avoid duplicate
   writes when responses are lost or a user clicks repeatedly.
4. Empty results differ from failures. Preserve successes and pagination during
   partial errors; allow refresh/retry. Invalid records cannot enter another thread.
5. Confirmed replies remain visible during index lag and merge by URI. Thread
   drafts and requests stay separate; leaving a paper/account discards its state.
6. Two-account browser checks exercise public reply discovery and reload with
   controlled HTTP responses. Live provider/index behavior remains a separate check.

For each slice: write examples, observe failure, implement the narrow change,
rerun, and record the result. Reuse proven behavior instead of duplicating its
implementation or building a general threaded-comment framework. Small visual
adjustments are checked in the browser rather than by asserting CSS constants.

## Evidence log

### Baseline and target/discovery contract

- Baseline `npm test` passed: 105 Node + 114 component tests (219).
- Added two model examples and one discovery example before changing production
  code. Initial run: four existing model tests passed, two new model tests failed,
  and discovery could not import the not-yet-created subject reader.
- Extended the feature's internal target type with a parent URI and paper context;
  the shared `PaperRef` is unchanged. Reply records have no extra fields. The
  existing Lexicon accepts them; only its description changed.
- Extracted `listSubjectRecords` from the existing reader and kept
  `listPaperRecords` as its compatibility wrapper. All eight model/discovery
  examples passed, including existing public hydration and partial-failure checks.

### Reply service and parent validation

- Added four service examples and updated the existing dependency-boundary
  assertion to require an exact subject string. Five tests failed before the
  service change; the other five retained their previous behavior.
- Both posts and replies now use the same read and prepared-write implementation.
  Before a reply attempt's first write, publicly retrieve the parent and check its
  URI and paper subject. Reject deleted, mismatched, different-paper and nested
  reply parents. Recheck the active account after the asynchronous parent read.
- All 20 model, author, service and discovery tests passed. Tests include a failed
  parent read followed by retry, concurrent submit, lost-response recovery, and an
  account change during parent validation. The existing permission is unchanged.
- Existing page tests mocked the paper-specific reader. Updated those fixtures to
  also expose the common subject reader, keeping tests independent of live APIs.
  All 28 focused component/page tests passed before adding reply UI.

### Reply interaction

- Added four component scenarios before adding the controls. All failed because
  Replies was absent. Examples cover exact-parent placement/identity/timestamps,
  signed-out reading, empty/oversized input, retained drafts/retry identity after
  collapsing, confirmed replies during index lag, partial-page recovery, and
  navigation while reads and writes are pending.
- Reused the existing composer/list lifecycle in one internal DiscussionThread
  component. A root thread may expand replies; a reply thread has no further reply
  controls. This shares loading, validation and retry handling without creating a
  generic comment framework. Author lookups are shared across the room.
- Replies load on first expansion. Collapsing hides the mounted thread, preserving
  the draft and pending attempt; it does not silently reset an uncertain write.
  Leaving the paper/account still discards the thread with the existing boundary.
- All 16 discussion component tests passed, including the unchanged #31 cases.

### Browser integration and visual checks

- Extended the existing two-account browser journeys for both paper types, using
  the real model, service, parent validation, repository and discovery adapters.
  A writes a post; B replies; both writes commit before their responses are lost.
  Each is recovered by its stable key. B's confirmed reply survives an empty
  index response; after indexing, A reloads and reads B's reply under its parent.
- Seeded a second parent's record with the same key under a different DID. Its
  thread remains empty. Replies do not appear in the top-level paper list or a
  different paper's room. Public parent reads are checked for absent Authorization.
- Both journeys passed on their first run after extension. This is integration
  verification of behavior already driven by lower-level tests, not a claim that
  these browser assertions were separately observed failing.
- Added only a thread divider, toggle spacing and a light reply-card background
  using feature-scoped styles. Inspected desktop and 320px screenshots; the browser
  overflow assertions passed. Artifacts: `/tmp/papertrail-32-*-desktop.png` and
  `/tmp/papertrail-32-*-mobile.png`.

## Final verification

- `npm test`: 112 Node and 118 component tests passed (230 total, 11 added).
- `npm run lint` and `npm run build` passed. The build retains the existing
  large-bundle warning; no dependency or build configuration changed.
- The two expanded discussion browser journeys passed, covering OpenAlex and
  uploaded publications. The three existing community/publishing browser tests
  also passed after the shared discovery helper extraction.
- `git diff --check` passed. No OAuth scope, shared paper model, router or package
  manifest changed. Work remains local and uncommitted on `issue_32_integration`.
- Test-first run logs are in `/tmp/papertrail-32-model-red.log`,
  `/tmp/papertrail-32-service-red.log` and `/tmp/papertrail-32-ui-red.log`;
  full-suite output is in `/tmp/papertrail-32-tests.log`. These temporary artifacts
  supplement this durable record and are not part of the repository.

## What changed from the initial design expectation

The same collection and exact subject were sufficient: no extra record field,
scope, deployment metadata change or schema migration was needed. The discovery
helper extraction retained its original public wrapper. Sharing the composer and
thread state required updating the injected reader in existing tests; it did not
require a new state store or separate reply retry implementation. No unexpected
application failures occurred during these slices. Red tests identified the
missing target/service behavior and controls; the existing regression tests stayed
green after each completed slice.

## Acceptance coverage and limits

| #32 criterion | Evidence |
| --- | --- |
| Logged-in users can reply to existing posts | Active-session guard and public parent validation; visitor UI has no composer. |
| Replies appear under the correct post | Exact parent URI in records, discovery and keyed UI; equal-key/different-author cases at model, discovery, UI and browser boundaries. |
| Identity and timestamp | Shared author presentation and timestamp rendering; component and cross-account browser assertions. |
| Saved and visible to others | Existing PDS create/recovery; two-account browser reload/discovery with controlled services. Live indexing remains unverified. |
| Empty replies rejected | Shared UI/service validation; reply examples include blank, whitespace-only and oversized content. |
| Submission/loading errors handled | Draft and attempt preservation, per-thread retry, partial-page success retention and late-response isolation. |

Replies are public, one level deep, newest first among the loaded entries. Opening
a thread starts loading; hiding it preserves its state. Leaving the paper/account
clears that state. One parent check precedes the first write of a prepared attempt;
retries of that attempt reuse the check so they can confirm an earlier committed
reply even if the parent has since disappeared. Concurrent deletion cannot be made
atomic across two users' repositories. The UI is not a live mirror of later remote
edits/deletions, as already documented for #31.

No live records were created. A real-account check is still needed: A posts, B
replies, then A reloads and expands that thread after indexing. Verify that a
different parent and paper exclude the reply. Repeat for an uploaded publication.
Mocked HTTP tests do not establish actual index coverage or delay.

## Follow-up: conversation order and shared refresh

The first live screenshot made a usability problem clear: putting the reply
composer before existing replies interrupts reading. Separate refresh controls
also expose the implementation's separate lists to the reader.

- Added a DOM-order example first; it failed with the composer before the reply.
  Moved the existing composer after the reply list, keeping the top-level post
  composer in place. Added one spacing rule. All five reply tests then passed.
- Before implementing shared refresh, added examples for refreshing first pages
  while pagination is available, expanded versus hidden/unopened threads,
  preserving drafts and in-flight writes, and locally retrying a partial refresh
  failure. Updated existing refresh assertions to use the single room control.
  Six tests failed and nine passed before the implementation.
- Added a room-owned refresh counter passed to the existing threads. Only the
  root and expanded reply threads load on a change; hidden threads keep their
  state. Refresh has a separate effect from lifecycle cleanup, so it cannot abort
  a pending submission. No service or storage change was needed.
- Kept Load more and error Retry controls local. A refresh always starts at the
  first page. This exposed a pagination detail: a failed first-page refresh must
  replace the old cursor with the failed request's cursor so Retry fetches the
  correct page. The partial-refresh example verifies that behavior and retention
  of already loaded replies.
- All 20 discussion component tests passed, followed by the main suite:
  112 Node + 122 component tests (234 total). Lint, production build and whitespace
  checks passed; the existing bundle-size warning remains.
- Both discussion browser journeys passed. During review of the renamed browser
  control, corrected its locator to refresh the replying account's room, then
  reran both journeys with explicit single-refresh and reply-before-composer
  assertions. Inspected the updated desktop and 320px screenshots; no horizontal
  overflow. Live indexing limitations above still apply.

Follow-up logs: `/tmp/papertrail-32-order-red.log`,
`/tmp/papertrail-32-refresh-red.log`, `/tmp/papertrail-32-refresh-green.log`, and
`/tmp/papertrail-32-ux-tests.log`. The earlier evidence and counts above describe
the initial implementation; this section records the subsequent UX change.
