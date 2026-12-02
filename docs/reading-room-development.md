# Reading Room posts: development and verification (#31)

## Intended behavior, before implementation

A Reading Room is the public discussion attached to one paper, not a separately
stored room. OpenAlex works and uploaded publications use the existing `PaperRef`
and discovery subject conventions. Posts contain plain text, a subject and a
timestamp. Repository ownership establishes author identity; record text cannot
claim another author. Stable record URIs will support replies in #32 later.

Readers need to distinguish an empty room from a failed request. Writers need to
know that posting is public, whether saving succeeded, and whether retrying is
safe. A newly saved post should remain visible while the discovery index catches
up. Navigation and account changes must not mix rooms, drafts or pending writes.

The plan is to define behavioral examples first, then execute small red/green/
refactor cycles. Tests target public boundaries (record conversion, service,
user interactions), not React state or private helpers. Fakes control network
outcomes without replacing the domain behavior under test. Integration/browser
checks will exercise the real adapters against controlled external responses.

Acceptance examples:

1. The same paper reference identifies the same room for different users; other
   papers remain separate. Both existing detail pages mount the same feature.
2. Visitors read posts with repository DID and timestamp, including empty and
   recoverable error states. Remote content is rendered as text.
3. An active account publishes nonblank text (at most 3,000 Unicode code points)
   to its own repository. Failed submissions retain the draft; retrying the same
   attempt reuses its record key. Old sessions cannot initiate writes.
4. Public discovery preserves successes on partial failure, retries the same
   page, and merges by URI. Malformed post records do not crash the room.
5. Confirmed posts display before indexing; pagination and refresh do not add
   duplicates. Display order is newest first among loaded posts, then URI.
6. Stale reads/writes cannot populate a different room or account's UI.

Scope: plain-text top-level posts, public reads and account-bound writes. Reuse
authentication, repository transport and cross-user discovery. No separate
backend, new dependencies, global discussion store, replies, or edit/delete UI.
Collection name follows the existing experimental `app.papertrail` namespace;
namespace ownership remains the existing project-level limitation.

## Baseline

- Started `feat/reading-room-posts` from local `main`.
- `docs/browse-development.md` was already untracked; it is left untouched.
- Existing `npm test` passed: 93 Node tests and 102 component tests (195 total).
- Existing repository client and `listPaperRecords` provide the needed write/read
  boundaries. OAuth currently has no discussion collection permission.

## Iteration evidence

This section is updated after running each step. Tests that pass immediately are
identified separately from tests observed failing before implementation.

### 1. Record and service contracts

- Wrote four model examples before `model.ts` or the Lexicon existed. The first
  run failed on the missing module. Added the record conversion and schema; all
  four passed. The domain counts Unicode code points; the Lexicon bounds UTF-8
  bytes (12,000), permitting 3,000 four-byte characters.
- Wrote six service examples before `service.ts` existed; observed the missing
  module failure. Added a small adapter over the existing repository/discovery
  interfaces. All ten model/service tests passed.
- The write examples include concurrent submission, stale authorization, a lost
  response after commit, retries after failed recovery, and a conflicting record.
  A prepared attempt owns one key and timestamp. It can confirm its own record
  after a lost response, but never overwrites an existing different record.
- Reused public discovery rather than creating another index client. Its partial
  failure and cursor information is retained. Malformed discussion content is
  skipped with a separate count; an index outage still rejects.

### 2. Reading and posting UI

- Wrote three reading examples before the component existed; import failed.
  Added the reading component, then observed two passing tests and one overly
  restrictive author assertion: the test expected an exact standalone text node,
  while the author was correctly displayed beside the timestamp. Changed that
  assertion to inspect the article's visible text, avoiding a markup constraint.
  All three passed without changing the author presentation.
- Discussion loading is explicit, matching the existing readers control and
  avoiding index/PDS traffic when someone only wants to read a paper.
- Added two posting/lifecycle examples. Both failed because there was no textbox.
  Added the public composer, validation, preserved retry attempt, confirmed-post
  merging, and cancellation on unmount. All five component examples passed.
- Tests control delayed reads and writes to verify that navigating away cannot
  populate another paper's room. The saved post stays visible through an empty
  index response and is deduplicated when that index later returns it.
- Retry identity lasts for the unchanged draft in the current mounted room.
  Editing the text starts a new attempt; reloading/leaving clears the draft and
  recovery state. No browser persistence or global cache is introduced.

### 3. Account and page integration

- Added two account-boundary tests before creating the account adapter; import
  failed. Extended both existing detail-page tests to require a Reading Room;
  both failed because it was absent. Extended the exact OAuth scope assertion;
  it failed on the missing discussion permission.
- Added one account adapter using `useAuth`, with the existing publishing pattern
  for invalidating stale sessions. Mounted it on both detail pages. Added only
  the discussion create permission to the shared local/deployment scope.
- All 19 focused component tests and both OAuth tests passed, as did typechecking.
- Added a Unicode-limit/permission-recovery example; it passed immediately against
  the existing implementation. This is additional verification, not a claimed
  red/green cycle. Lint caught an unused test import; removed it.

### 4. Integrated verification and visual refinement

- Wrote two browser journeys, one per paper kind, using the real UI, service,
  repository and discovery adapters with controlled HTTP responses. Account A
  writes, loses its response and recovers; its post survives an empty index page.
  Account B loads the same post, reloads, then opens another paper's empty room.
  The fixtures check canonical subjects, repository ownership and that public
  reads do not forward the account Authorization header.
- First browser launch could not import Playwright: local `node_modules` lacked
  the already-locked dependency. Ran `npm ci`; no manifest or lockfile changes.
  Both browser journeys then passed on their first actual execution. This verifies
  existing behavior; it is not evidence that every browser assertion failed first.
- Inspected the 320px screenshots. Found that publication-page CSS styled the
  controls while OpenAlex details fell back to small browser-default buttons.
  Gave the Reading Room its own scoped control styles matching the existing form
  conventions, so the same feature has a consistent appearance in both contexts.
  This is a visual refinement prompted by rendered evidence.
- Review identified a mismatch between permission recovery guidance and draft
  lifetime: signing out clears the draft. Added an assertion requiring advice to
  copy the draft first; it failed against the existing message. Updated the
  permission message, then all six Reading Room component tests passed.

## Operation and limits

- On either kind of paper detail page, **Load discussion** requests the first
  page. **Load more posts** continues; after the final page, **Refresh posts**
  starts again from the first page. Loaded records are merged by URI, newest
  first within the loaded set, without claiming a globally ordered index.
- Partial failure retains successful posts and retries the same cursor. Malformed
  post records are skipped with a notice. Empty results and failed loading are
  distinct. These are public reads through the existing Constellation/PDS adapter.
- The only new permission is `repo:app.papertrail.discussion.post?action=create`.
  Regenerate deployment client metadata and renew existing OAuth sessions. The
  composer explicitly labels posts public and uses the repository DID as author.
- Confirmed posts remain visible during the current room visit before discovery
  catches up. Reloading depends on the index; there is no persistent local cache.
  The merged view is not a live mirror of remote deletion or edits. Those features
  belong to later work. Leaving the paper or account clears drafts and attempts.
- Browser verification uses simulated identities and HTTP services. Real-provider
  OAuth consent, acceptance of the experimental collection and its actual indexing
  delay still need a two-account staging check. No real public posts were created.
- For that check: regenerate metadata, authorize account A, post a disposable note
  on a paper, then load that paper with account B after indexing. Confirm identity,
  timestamp, reload persistence and isolation from another paper. Repeat for an
  uploaded publication. Do not treat passing mocked tests as live-provider proof.

## Why these boundaries

Farley's small-step discipline is applied through executable behavior examples,
observed failures, narrow implementation and repeated feedback. The log separates
missing-module failures, assertion failures, test corrections and checks that
passed immediately; it does not claim every assertion independently failed.

Brooks's conceptual integrity is applied through one meaning of paper identity,
one public post model and one Reading Room experience. The feature composes the
existing account, repository and discovery interfaces instead of introducing a
room database, alternate authentication or a generic discussion framework.

The reader's concern is finding the right conversation and recognizing incomplete
results. The writer's concern is public visibility, draft preservation and knowing
whether a retry duplicates a post. The maintainer's concern is being able to change
presentation without rewriting transport tests. Those concerns determine the test
boundaries; test count and implementation coverage are not goals in themselves.

## Final verification

- After `npm ci`, `npm run lint`, `npm test`, `npm run build`, and
  `git diff --check` passed. Tests: 103 Node + 110 component = **213** (18 new
  tests plus strengthened existing page/scope assertions). The build retains
  the existing large-bundle warning. No dependencies or locked versions changed.
- Both new Playwright journeys passed for OpenAlex and uploaded publications.
  Each exercises two simulated accounts, confirmed-save recovery, index lag,
  cross-account reading, reload persistence and other-paper isolation. No browser
  page errors occurred. The 320px overflow assertions passed. Inspected desktop
  and mobile renderings; screenshots are in `/tmp/papertrail-31-*-desktop.png`
  and `/tmp/papertrail-31-*-mobile.png`.
- Ran the full browser suite: **10 passed, 2 failed**. The failing existing tests
  were the bookmark journey (`paper-flows.spec.ts:129`, Bookmark button unavailable)
  and Bluesky sharing (`sharing.spec.ts:3`, a bookmark-loading alert makes the
  generic alert selector ambiguous).
- To distinguish regressions from baseline failures, exported unchanged commit
  `55224da` to `/tmp/papertrail-31-baseline.E38kVY`, linked the same locked
  dependencies, and ran just those two tests. Both reproduced the same failures
  without any #31 changes. Their fixtures do not provide successful PDS bookmark
  loading. No unrelated production or fixture changes were made to hide failures.
- Local evidence logs: `/tmp/papertrail-31-final-tests.log`,
  `/tmp/papertrail-31-e2e.log`, and `/tmp/papertrail-31-baseline-e2e.log`.
- No commits were pushed, no PR was opened, and #31 was not closed. Real-provider
  authorization and cross-user indexing remain unverified as described above.

Focused commands:

```sh
node --experimental-strip-types --test src/features/discussions/*.test.mjs src/features/auth/oauthConfig.test.mjs
npx vitest run src/features/discussions src/features/discovery/DetailsPage.test.tsx src/features/publishing/pages.test.tsx
CHOKIDAR_USEPOLLING=true npm run test:e2e -- e2e/discussions.spec.ts --workers=1
```

Polling was used for this remote development host; it is not required by the
feature. Playwright uses the existing test server configuration and Chromium.

## Iteration: compact layout and readable author handles

The user's successful-post screenshot exposed a presentation problem: large
inherited paragraph margins separated related controls, the composer was too
wide, and a full DID dominated a short post. Expected improvement: one compact
composer, clear primary/secondary actions, readable author labels and no mobile
overflow, using the same feature on both paper pages.

1. **Tests first — author lookup:** added two Node tests and three component
   tests before creating `authors.ts` or `AuthorName.tsx`. Both initial runs failed
   on missing modules. Examples cover the current account's known handle without
   fetching, public lookup with no credentials, repeated-author request sharing,
   mismatched/invalid/unavailable profiles, accessible DID fallback, and a late
   response after the author changes. Implemented the lookup and label; all five
   passed. No discussion record or ownership rules changed.
2. **Tests first — integration:** strengthened the existing Reading Room test to
   require the full DID in an accessible label. It failed against the old plain
   text. Extended the browser journey to require `@alice.bsky.social`, no lookup
   for the signed-in author's own post, and a public lookup for another account.
   The OpenAlex journey failed on the expected handle while the full DID was
   still displayed. Passed the existing auth identity through the account adapter
   and mounted the new author label. Component and both browser journeys passed.
3. **Layout refinement:** limited the room to 48rem; grouped the public note with
   the composer label, counter with the submit action, and success message beside
   that action. Added a discussion heading with a quieter load/refresh button.
   Used the existing green accent for posting, tighter paragraph/card spacing,
   and smaller author/date metadata. Flex wrapping and one narrow-screen rule
   handle mobile. These reversible visual changes use browser inspection rather
   than tests that merely assert CSS values. Existing form/error/retry tests remain
   applicable without weakening their behavior assertions.
4. **Verification:** lint, all **218** tests (105 Node + 113 component), build and
   whitespace checks passed. Both browser journeys passed with updated author
   expectations and 320px overflow checks, including the saved-message state.
   Inspected desktop/mobile screenshots; saved-state crops are at
   `/tmp/papertrail-31-*-saved-desktop.png` and
   `/tmp/papertrail-31-*-saved-mobile.png`. No new packages or shared styles were
   needed. The previously reproduced unrelated browser failures were not rerun.

Author lookup reuses the public Bluesky profile endpoint already used by login.
It accepts only a matching DID and a valid, non-placeholder handle. The signed-in
account's known handle takes precedence. One short-lived map shares requests per
author during the room visit; it is discarded on leaving. Reads time out after
four seconds and failures fall back to a shortened DID, with the full DID in the
accessible label and hover title. A profile lookup failure never hides the post.
Failure results are retained for that visit; reopening the room permits a fresh
lookup. Accounts without a Bluesky profile can still post and read using the DID
fallback. Handles are presentation data, never stored as the post's authority.

Evidence: `/tmp/papertrail-31-polish-red.log` records the browser failure before
integration; `/tmp/papertrail-31-polish-tests.log` records the passing full suite.

## Iteration: load the discussion automatically

- Updated the behavioral tests first: opening a room must request its first page
  without a click, retain refresh and pagination, distinguish pending/empty/error
  states, and ignore the old paper's delayed response. Added one StrictMode case
  to exercise effect cleanup/restart and first-page refresh. Before implementation,
  six of seven Reading Room tests failed; the independent validation test passed.
- Moved initial loading into the room lifecycle and removed the obsolete
  `started` state and **Load discussion** label. The existing request function is
  shared by automatic loading, retry, pagination and refresh. Cleanup aborts and
  releases the current read so StrictMode can start a replacement request; old
  responses cannot clear a newer request. Effect dependencies use the canonical
  paper subject so recreating an equivalent reference does not refetch.
- All seven component tests passed. Updated browser journeys to observe posts
  immediately after navigation/reload and still exercise **Refresh posts**.
  Existing page/account tests now stub the public discovery boundary, since they
  mount the feature. Browser fixtures likewise return an empty discussion page
  where discussions are outside that test's scope; no live requests are needed.
- Full verification: lint and **219 tests** passed (105 Node, 114 component).
  Typechecking caught a test-only tuple inference problem in an assertion on a
  zero-argument mock's recorded arguments. Replaced it with the existing mock
  call matcher; the focused tests and production build then passed.
- All four discussion/publication browser journeys passed. The earlier unrelated
  bookmark/sharing failures were not rerun. README and architecture now describe
  automatic loading; earlier explicit-loading entries above are historical.
- Evidence: `/tmp/papertrail-31-autoload-red.log` and
  `/tmp/papertrail-31-autoload-tests.log`.
