# PaperTrail

**A research paper discovery and organization web application.**

PaperTrail is a course project developed for UCSD CSE 210: Principles of Software Engineering. It aims to help users discover, save, and organize research papers while exploring AT Protocol for user authentication and user-owned data.

## Run locally

Use Node.js 22.22.2+ on the 22.x line, 24.15+ on the 24.x line, or 26+ (the component test environment requires these versions). From the repository root:

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

Open the `http://127.0.0.1` URL printed by Vite. On Home, enter your AT Protocol handle to begin sign-in. To preview a production build locally, run `npm run build` followed by `npm run preview -- --host 127.0.0.1`. See [Authentication](docs/authentication.md) for OAuth deployment setup.

Paper discovery uses [OpenAlex](https://help.openalex.org/api/), which supports keyless API requests. For more reliable local testing, you can optionally add `VITE_OPENALEX_API_KEY=your_api_key` to a repository-root `.env.local` file and restart Vite.

> [!WARNING]
> Do not commit API keys or use a personal `VITE_` key in a public deployment: Vite exposes these variables to the browser. See [OpenAlex API Integration](docs/openalex.md) for search behavior and data mapping.

## Start a feature

The first demo follows sign-in → search → details → bookmark → saved papers. Sign-in is on Home. Browse/Search shows OpenAlex paper cards with pagination, and details loads metadata from its route ID. Signed-in users can like a paper from its details page, and cards and details show its total likes. Bookmarks and saved papers use browser-local storage, isolated by the signed-in account's DID. The publishing flow adds PDF upload → public confirmation → My publications → publication details.

| Route | Page entry | Team issue |
| --- | --- | --- |
| `/` | `src/features/auth/HomePage.tsx` | [AT Protocol login #4](https://github.com/Caffeinated-Coders-CSE-210/PaperTrail/issues/4) |
| `/search` | `src/features/discovery/SearchPage.tsx` | [OpenAlex discovery #12](https://github.com/Caffeinated-Coders-CSE-210/PaperTrail/issues/12) |
| `/papers/:paperId` | `src/features/discovery/DetailsPage.tsx` | #12, with the bookmark control from #8 and the like button |
| `/saved` | `src/features/bookmarks/SavedPage.tsx` | [Bookmarks and library #8](https://github.com/Caffeinated-Coders-CSE-210/PaperTrail/issues/8) |
| `/publish` | `src/features/publishing/AccountPublishingPage.tsx` (form) | [Paper publishing #37](https://github.com/Caffeinated-Coders-CSE-210/PaperTrail/issues/37) |
| `/publications` | `src/features/publishing/AccountPublishingPage.tsx` (list) | #37 |
| `/publications/:repoDid/:rkey` | `src/features/publishing/PublicationDetailsPage.tsx` | #37 metadata/PDF retrieval; #15 uploaded-paper reader |

To check routing, open **Search**, select a paper card, and refresh. Its metadata reloads from OpenAlex. **Saved papers** and **Home** remain reachable from the header. The deployment owner should configure the host to serve `index.html` for direct page requests.

### Run checks locally

After `npm ci`, run:

```sh
npm run lint
npm test
npm run build
```

These check for common code mistakes, run the Node service and Vitest component
tests, and check TypeScript/build the app. Tests live beside their features and
use fake services or responses; these checks need no personal API keys or login.
GitHub Actions runs the same commands when a PR is opened or updated and when
changes reach `main`. The PR shows **Lint** and **Tests and build** results; open
a failed check's log, fix the problem, and push again to rerun checks. Passing
checks support code review; merge enforcement requires repository branch rules.

See [PR checks verification](docs/ci-development.md) for the deliberate failure
examples and [Browse development](docs/browse-development.md) for the incremental
test record and integration notes for issue #2.

See [AGENTS.md](AGENTS.md) for service contracts, component conventions, and shared-file ownership.

Browse also links to public papers from other PaperTrail accounts. See [Community discovery](docs/community-discovery.md) for publisher lookup and paper-specific records.

Both kinds of paper detail pages include a **Reading Room**. Public posts load automatically. Use **Refresh posts** to check again, or sign in and choose **Post publicly** to contribute. Existing sessions need renewed discussion permission; deployments must regenerate OAuth metadata. See [Reading Room development and verification](docs/reading-room-development.md) for the test-first record and current limits.

Choose **Replies** beneath a post to read or add a public reply. Replies use the same discussion permission, with separate drafts and refresh/pagination per thread. See [Reply development and verification](docs/replies-development.md) for the incremental test record and live-verification limits.

## End-to-end tests

Install the Playwright browser once with `npx playwright install chromium`, then
run `npm run test:e2e`. Playwright starts the development server automatically.
The tests mock OpenAlex and the AT Protocol session, so they run without network access to those services or real account credentials.

## Project Goals

- Make research papers easier to discover, save, and discuss.
- Support useful interactions between readers, such as sharing notes and asking questions.
- Explore AT Protocol as a foundation for identity and user-owned structured records.
- Deliver a focused, tested MVP within the course's short development window.

## Software Engineering Goals

As part of CSE 210, we also aim to follow good software engineering practices throughout the project:

- Documentation: Maintain clear project documentation, including setup instructions, architecture, and contribution guidelines.

- Collaboration: Use GitHub issues, pull requests, and code reviews to coordinate development.

- Testing: Test core functionality and check for regressions as the project evolves.

- Maintainability: Keep the code organized and modular to make it easier to understand and extend.

## Why AT Protocol?

The architecture plan uses **AT Protocol OAuth** for login. Users can sign in with an existing AT Protocol identity, including a Bluesky account.

PaperTrail also plans to use users' **Personal Data Servers (PDSs)** to store public paper-related records. Custom **Lexicons** will define the record types used by the app, starting with `app.papertrail.like` for likes. This lets us use AT Protocol for data storage as well as login.

## Features and Development Plan

We started with the basic features needed to discover and interact with research papers. For the next sprints, we plan to expand AT Protocol integration and add more ways for users to share and discuss papers.

The table below shows the features we worked on during Sprint 1 and what we plan to work on next.

| Feature | Sprint 1 | Follow-up Sprints | Future / Optional |
| --- | :---: | :---: | :---: |
| AT Protocol Login | ✓ | | |
| Paper Search and Discovery | ✓ | | |
| Browse and Paper Details | ✓ | | |
| Read Papers (OpenAlex PDF sources) | ✓ | | |
| Like Papers | ✓ | | |
| Bookmarks and Saved Papers | ✓ | | |
| Publish Research Papers | | ✓ | |
| Edit and Delete Published Papers | | ✓ | |
| Cross-User Record Discovery | | ✓ | |
| Reading Room Discussion Posts | | ✓ | |
| Reply to Discussion Posts | | ✓ | |
| Edit and Delete Discussion Posts | | | ✓ |
| Share Papers to Bluesky | | ✓ | |
| Save Public Bookmarks to PDS | | ✓ | |
| Direct Messaging | | | ✓ |

Some features are still being planned and may change depending on our progress and implementation priorities.

## Proposed Tech Stack

| Technology | Purpose |
| --- | --- |
| React | Frontend UI and reusable components |
| TypeScript | Reduce integration errors across modules |
| Vite | Keep the frontend setup simple |
| AT Protocol SDK | OAuth and communication with user repositories |
| OpenAlex | Academic paper search and metadata |
| Vercel | Frontend hosting and deployment |
| Constellation | Like counts across accounts without a backend |

For the initial MVP, the proposed design does **not** include a separate backend server or SQL database. The frontend would communicate with AT Protocol services, OpenAlex, and Constellation, with browser storage for information that users do not want to publish.

```mermaid
flowchart TD
    UI[React + TypeScript + Vite frontend]
    AT[AT Protocol SDK]
    PDS[User PDS]
    OA[OpenAlex API]
    LOCAL[Browser storage]
    CONST[Constellation]
    UI --> AT --> PDS
    UI --> OA
    UI --> LOCAL
    UI --> CONST
    PDS -. firehose .-> CONST
```

More details are in [Architecture](docs/architecture.md) and [Architecture Decisions](docs/decisions.md).

## Documentation

- [Contributing Guidelines](docs/CONTRIBUTING.md): guidelines for issues, branching, commit messages, pull requests, and code reviews.
- [PR template](.github/pull_request_template.md): a template to keep pull requests consistent and easy to review.
- [Architecture](docs/architecture.md): an overview of the proposed system architecture and tech stack.
- [Decisions](docs/decisions.md): proposed technical decisions and the reasoning behind them.
- [MVP and Project Requirements](docs/mvp.md): our initial project goals, core features, user flow, and future ideas. 
- [Authentication](docs/authentication.md): AT Protocol OAuth sign-in, local development, HTTPS deployment, and auth state integration.
- [Publishing](docs/publishing.md): publication identity, metadata, PDF storage/retrieval, repository operations, retries and uploaded-paper reading.
- [OpenAlex API Integration](docs/openalex.md): paper search, data mapping, and API configuration.
- [Likes](docs/likes.md): like records, OAuth scope, and Constellation like counts.

## License

This project uses the [MIT License](LICENSE).
