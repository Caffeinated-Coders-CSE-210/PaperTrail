# Browse Papers development log

Issue #2 uses OpenAlex works as the MVP catalog, rather than community uploads.
The initial implementation proceeded test-first: adapter pagination, cards,
Browse interactions, then details loading. The later client-side pagination
iteration is recorded below. Tests describe observable behavior, not component internals.

## Baseline

- Started on `feat/browse-papers` with a clean working tree.
- Existing `npm test`: 16 tests passed.
- Reviewed PR #17's component test setup: Vitest, React Testing Library,
  user-event, and jsdom. Reuse that approach without importing the PDF feature.

## Incremental results

Results below are recorded after executing each step. Expected failures from new
tests are distinguished from unexpected problems.

### 1. Adapter pagination

- Added default-page assertions and page-2 checks for browsing, Paper search,
  and Author search. Ran before implementation: four tests failed because the
  request omitted `page` (five existing adapter tests passed).
- Added optional page arguments, exposed default browsing on `PaperService`,
  and shared `PAPER_PAGE_SIZE = 20`. All nine adapter tests then passed.
- Integration finding: the first runtime TypeScript import in the Node-tested
  adapter needed an explicit `.ts` extension. Node could run it, but typechecking
  rejected it (TS5097). Enabled `allowImportingTsExtensions` with the existing
  `noEmit` configuration so Node tests and Vite share the same source files.

### 2. Cards and component test setup

- The complete-metadata/link test first failed because `PaperCard` did not exist;
  implemented the component and the test passed.
- Added a missing-metadata/date-fallback test. It failed on missing fallback
  text; added the fallbacks and reran both tests successfully.
- Used PR #17's testing libraries, with a feature-wide test pattern so future
  reader/bookmark tests can use the same runner. Existing Node tests have their
  own script; `npm test` runs both suites.
- Dependency finding: installed jsdom 31 requires Node `^22.22.2 || ^24.15.0 ||
  >=26.0.0`, stricter than PR #17's proposed Node minimum. Updated the declared
  requirement to match. This workspace's Node 22.22.3 satisfies it.

### 3. Browse interactions

- Initial-render test failed because the page ignored the supplied service;
  injected `PaperService` and replaced the rows with `PaperCard`. Test passed.
- Added navigation, Paper/Author search pagination, and Clear tests. Four failed
  because pagination controls were absent; the initial-render test still passed.
- Implemented one submitted-request state (query, mode, page) and an effect that
  loads it. All five tests passed. Unsubmitted edits do not change pagination's
  active query. This replaced the separate default/search loading paths.
- Empty-result and pending/rejected-request tests passed on their first run;
  these behaviors followed from the retained loading/error handling.
- Nontrivial regression: a StrictMode test found two initial service calls,
  whereas the old page reused one. Kept only the latest request promise so the
  repeated startup effect reuses it. This avoids extra rate-limit pressure without
  introducing a general cache. All eight Browse tests then passed.

### 4. Details loading

- Direct-URL test failed against the placeholder because it did not load or show
  the requested paper. Implemented route-ID lookup and metadata rendering; passed.
- Missing-paper and request-error tests passed on their first run: the initial
  implementation already handled the service's nullable result and rejection.
- This is incremental test-first development at the behavior-group level, not a
  claim that every assertion was independently observed failing. The records
  above identify the checks that passed immediately.

## Integration notes

- `PaperCard` takes only `{ paper: Paper }`. Saved papers can reuse it without
  auth or OpenAlex setup. Bookmark state continues to belong to bookmarks.
- `SearchPage` and `DetailsPage` accept an optional `PaperService`; application
  routes use the real default. Tests supply a fake. Other implementations of
  `PaperService` now need `listDefaultPapers`; existing search calls still work.
- `DetailsPage` owns the loaded `Paper`. It is ready to pass that paper to the
  bookmark control and `pdfUrl`, `title`, and `url` to PR #17's reader. Those
  components are not implemented or imported by this change.
- Root routing, auth, and the shared `Paper` shape are unchanged. Shared build
  changes are limited to component-test dependencies/scripts and TypeScript's
  explicit-extension setting. When merging PR #17, retain the feature-wide
  Vitest include pattern and both suites in `npm test`.
- The MVP's published-paper catalog is OpenAlex. No local publication-state
  filter is invented. Metadata can be unavailable; cards say so.
- Browse now requests the first 20 works and displays four per page locally.
  Next never requests another API batch. The optional adapter page argument
  remains available. Returning from details starts Browse at page 1; preserving
  browsing state in URLs is outside this change.

## Initial implementation verification

- Automated suite: 18 Node tests and 13 component tests passed.
- Production build (including typechecking) and `git diff --check` passed.
- Repeated the full verification after a clean `npm ci`: install, all 31 tests,
  and build passed. npm still reports the pre-existing 15 AT Protocol/Zod audit
  findings; this feature does not change that dependency chain.
- Headless Chromium on the production preview, using fixed OpenAlex responses:
  card selection, direct details URL and reload, Back to Browse, Previous/Next,
  both search modes, Clear, empty results, request failures, and missing papers
  passed. Keyboard Tab/Enter navigation worked; Browse and details had no
  horizontal overflow at 320px. No browser page errors were observed.
- Inspected desktop (1280px) and narrow (320px) screenshots: readable two-column
  and single-column cards, respectively. Screenshots from this run are at
  `/tmp/papertrail-browse-desktop.png` and `/tmp/papertrail-browse-mobile.png`.
- A separate live OpenAlex browser request returned 20 cards with no error.
  Automated tests remain independent of live service availability.
- The browser smoke-check script and Playwright installation were temporary
  (`/tmp/papertrail-browser`); they are not new project dependencies or a required
  test runner. Vitest/jsdom does not verify CSS layout; browser checks cover it.
- Environment finding: starting an additional dev server hit the machine's
  inotify watcher limit (`ENOSPC`); port 5174 was also occupied. Used the production
  preview on a separate port for browser checks, without changing machine limits
  or stopping the user's servers. If needed locally, run Vite with
  `CHOKIDAR_USEPOLLING=true npm run dev -- --host 127.0.0.1`.

## Issue #2 acceptance coverage

| Criterion | Implementation and evidence |
| --- | --- |
| Browse page available | Existing `/search` route; initial-render test and browser check. |
| Organized cards | Responsive card grid; desktop/narrow screenshot inspection. |
| Title, authors, abstract, research area, publication date | Card metadata and fallback tests; abstract preview in cards, full abstract in details. |
| Select a paper to view details | Card URL test, direct-details test, browser selection/reload/back check. |
| Only published papers | Agreed MVP scope: use OpenAlex works as the catalog; there is no community draft store. |
| Empty results handled | Default and searched empty-state test. |
| Pagination as the listing grows | Current agreed scope: paginate the first 20 results locally, four cards per page. Tests cover navigation, Search/Clear resets, and a partially filled last page. Results beyond that batch require a different search; this is not exhaustive catalog browsing. |

## Iteration: client-side pagination

Requested change: show five cards per page from the first 20 OpenAlex results.
Previous/Next must not fetch more papers. Retain the service interface and reusable
cards/details; change only Browse, its tests, and documentation. Work continued on
the user's `issue_2_integration` branch, with the original development log preserved.

1. **Baseline:** all eight existing Browse tests passed.
2. **Test first — initial display and navigation:** updated two tests to require
   five cards, a page count, the 20-result notice, and navigation through all four
   display pages with only one service call. Both failed against API pagination:
   the page showed 20 cards and Next fetched a new batch instead of showing 6–10.
   Separated the display page from the submitted request and used `slice` to
   select cards. Both tests passed.
3. **Test first — search and Clear:** updated the Paper and Author scenarios and
   Clear test to require returning to display page 1. All three failed: the first
   implementation retained display page 2 when new results arrived. Resetting the
   display page when a new fetch starts fixed this; all five changed tests passed.
   Search tests use distinguishable results and assert that navigating or editing
   an unsubmitted query does not make another service request.
4. **Remaining checks:** changed the loading/error test to trigger a new search,
   rather than Next, and recover with Clear. Added one test for seven results
   displayed as five plus two, with Next disabled at the end. Both passed on their
   first run; the implementation already covered them. Empty-state and StrictMode
   tests stayed applicable and passed. All nine Browse tests passed.

The design change was one independent display-page state and a derived array
slice/page count. No new components, packages, cache, or service changes were
needed. The reset failures were expected feedback from the incremental change;
there were no additional nontrivial implementation failures in these steps.

Final verification:

- Updated six existing Browse test cases and added one: nine Browse tests,
  14 component tests overall, and 18 Node tests. All 32 tests passed.
- `npm run build` (including typechecking) and `git diff --check` passed.
- Headless Chromium against the production preview with fixed API responses:
  traversed all four display pages, moved backward, searched in both modes,
  navigated a seven-result batch, and used Clear. Exactly four API requests were
  made (initial, Paper search, Author search, Clear), all for API page 1.
  Previous/Next made zero requests. No browser page errors occurred.
- Desktop and 320px layouts were inspected; no horizontal overflow at 320px.
  This iteration's screenshots are `/tmp/papertrail-client-pagination-desktop.png`
  and `/tmp/papertrail-client-pagination-mobile.png`. The temporary smoke script
  is `/tmp/papertrail-browser/client-pagination.mjs`.


## Iteration: four-card pages and controls above the cards

- The existing workspace tests already expected four cards per page. Ran the
  initial-display test before changing the component: it failed with five cards
  instead of four.
- Changed the single `CARDS_PER_PAGE` constant from 5 to 4. The slice and page
  count derive from that constant, so no pagination logic needed rewriting.
  Twenty results now give five display pages; seven results give four plus three.
- Moved the existing pagination navigation above the cards. The existing responsive
  grid provides two columns on desktop and one on narrow screens; no CSS change
  or new component was needed.
- Kept the prior iteration records above intact; their five-card behavior describes
  that earlier implementation. Updated the current API notes and acceptance table.
- Verification: all 32 tests, production build, and whitespace checks passed.
  Browser checks confirmed a desktop 2×2 grid, controls above the cards on desktop
  and at 320px, five pages for 20 papers, and one API request across all pages.
  No unexpected failures. Screenshot: `/tmp/papertrail-four-cards.png`.

## Iteration: available full-text link on details

- Followed the Paper Details requirement in #12 referenced by Emily's handoff:
  display a full-text link when available, independently of the PDF reader.
- Before implementation, added a parameterized link test (prefer `pdfUrl`; fall
  back to `url`) and extended the existing metadata test for unavailable links.
  The focused run had three expected failures because neither the link nor its
  fallback text existed; the other two details tests passed.
- Added a derived URL and one conditional paragraph. It displays “Read full text”
  pointing to the PDF, or the landing page if no PDF exists. When neither is
  available, it displays “Full-text link unavailable”. No additional fetching,
  dependencies, or PDF-reader integration was needed.
- All five details tests then passed. Full verification: 34 tests passed
  (18 Node, 16 component), production build and `git diff --check` passed.
- A Chromium smoke check confirmed clicking the link navigates to the selected
  PDF URL and browser Back restores details. API and external document responses
  were stubbed; this checks navigation, not publisher availability.
- No unexpected implementation failures occurred.

## Investigation: app stalls after merging the PDF reader

- Installed the merged dependencies with `npm ci` to resolve missing `react-pdf`
  imports. The production build passed, but the user's browser still stalled
  through VS Code SSH forwarding on port 5174.
- A browser running on the remote machine loaded the same app successfully.
  This established that a local browser check alone could not verify the fix.
- Tested whether eagerly downloading PDF code blocked startup. Added a failing
  startup test before trying a lazy reader import; the focused tests passed after
  the change and Home stopped requesting PDF code. However, the user's forwarded
  browser still stalled. Reverted both the experimental change and its test
  because they did not resolve the reported problem.
- Started the original code on port 5190 and asked the user to open its new VS
  Code forwarded address. The remote browser loaded it successfully, and the
  user confirmed that this address worked too.
- This points to a problem specific to the old port/forwarding connection, rather
  than requiring a PDF-reader code change. The exact failure of that connection
  was not established. No application or dependency changes were retained.
- Continue using the forwarded address for port 5190. The diagnostic server used
  `CHOKIDAR_USEPOLLING=true npm run dev -- --host 127.0.0.1 --port 5190 --strictPort`
  because this remote host had previously exhausted its file-watcher allowance.
