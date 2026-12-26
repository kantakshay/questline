# Questline

**Naming:** the project is called **Questline** everywhere: code, Docker (`questline-*`),
packages (`questline-api`, `questline-frontend`), database (`questline`), domains
(`questline.io`), CLI (`questline`). Don't introduce other names.

A peer coding learning platform. Students clone quest repos from a self-hosted
Gitea, push code, open PRs, and get peer-reviewed. Akshay (admin) is the final
approver who merges. Teams are organised by language; v1 is JavaScript only.

## Working rules

- Never commit, push, or create branches unless explicitly asked. The user handles git.
- **No AI features yet.** The AI PR reviewer (Claude API) is deferred until just
  before release. Don't add the Anthropic SDK or AI code unless asked. The hook point
  is marked in `api/src/webhooks/giteaHandlers.js` ("AI reviewer hook").
- Students always clone and push locally. Don't build a browser-based editor.
- Quests should feel like missions, not homework. This matters for copy and UI text.
- ask for approval before using git commands
- add test cases for every feature added or any bug,security fix positive test and negetive test.
- explain me every feature bug or security fix we do while building this project in points
- try to explain in simple words instead of making it too complicated to understand you can use analogies.
- no need to keep so short that it looses the context or the seriousness of this code changes.
- Make the code and test changes; run npm run lint, npm run format:check, npm test.
- create a interview_questions.md file and put every interview question and answers possible related to this project, node js, backend development, and every feature or fix.
- relate node.js, backend & frontend development and system design question from this repo and level of questions must be for an experince dev
- answers must be in details,in points
- this project is also for learning new tech so please create a doc where you explains the Architecture of this project and how does it works   

## Layout

- `api/` (service questline-api): Node 20 + Express 5, CommonJS, PostgreSQL via `pg` (Neon in prod for v1; Aurora later)
- Production v1: Vercel (frontend, `app.questline.io`) · Railway (questline-api, `api.questline.io`) ·
  Neon (Postgres) · Hetzner CX22 VPS (Gitea + Nginx, `git.questline.io`) · Cloudflare DNS.
  Details in `ARCHITECTURE.md` §7.
  - `src/index.js`: entry point. `src/app.js`: `createApp(deps)` with injected DB deps so tests run without Postgres
  - `src/config.js`: all env config (loads `.env` via dotenv)
  - `src/db/pool.js`: pg pool + `withTransaction(fn)`
  - `src/db/store.js`: SQL used by webhook handlers; all methods run on the transaction client
  - `src/db/migrations/*.sql`: schema, applied in filename order by `src/db/scripts/migrate.js`
  - `src/webhooks/`: `POST /webhooks/gitea` (signature check, delivery dedupe, event dispatch)
  - `src/auth/`: Sign in with Gitea (OAuth2 + PKCE + state), session tokens, cookie parsing
  - `src/api/`: `/api/*` JSON routes for the frontend, `{ data, error }` envelope, bodies validated with zod
    (`src/quests/questSchemas.js`):
    - `GET/PATCH /api/me`; `/api/me/enrollments|progress|reviews`; `/api/me/tokens` (CLI tokens, session-only)
    - `GET /api/quests`, `GET /api/quests/:slug` (includes your `enrollment`), `POST /api/quests/:slug/enroll`
    - admin (`requireAdmin`): `/api/admin/quests` (mission control), `/api/admin/prs` (queue),
      `POST /api/admin/prs/:owner/:repo/:number/merge|sync`, `PUT …/ai-verdict`, `GET /api/admin/quests/:slug/reviewers`
    - PR review (`prReviewRouter.js`, author / assigned reviewer / admin only, else 404): `GET /api/prs/:owner/:repo/:number`
      `[/commits|/files|/diff|/reviews]`, `POST …/reviews` `{ event: APPROVE|REQUEST_CHANGES|COMMENT, body, comments:[{path,line|oldLine,body}] }`.
      Gitea is called with `Sudo: req.user.gitea_login` (never a client-supplied login); authors may only COMMENT;
      creating a review waits 30s (`WRITE_TIMEOUT_MS`) and a timeout is 504 "may have been saved" (never retried; the page re-reads first); the diff is
      stream-capped at 2 MB (422), per-file patches >100 KB are omitted; patches come from splitting the `.diff`
      (`src/gitea/diffParser.js`). The review lands in the DB via the normal review webhook, not by this route.
      Mission repos are PRIVATE: student = write (on enroll), assigned graduate reviewer = read (after-commit `grantRead`
      effect on PR open, before the comment), admin = site admin (never added). If a reviewer can't see the repo, the PR
      review API grants read on demand (role `reviewer` only, never author/admin: PUT collaborator would downgrade write).
      `npm run gitea:sync-access` (`src/gitea/syncRepoAccess.js`) repairs all repos; access is only added, never removed.
    - `dto.js` shapes rows for the browser (no internal ids)
  - `src/quests/startMission.js`: enroll = create the student's repo from the template in Gitea (collaborator +
    protected `main`), compensating delete if a later step fails, then insert the enrollment (idempotent)
  - `src/gitea/giteaApi.js`: Gitea REST client (admin token, timeouts, `GiteaApiError`; status 0 = network/timeout)
  - `src/webhooks/reconcile.js`: re-read a PR from Gitea and apply it with the webhook handler (merge/Sync)
  - `src/http/security.js`: CORS (frontend origin only), CSRF origin check, session or Bearer token loading,
    `requireAuth`/`requireAdmin`, security headers, `/auth` rate limit. `src/http/shutdown.js`: graceful SIGTERM
  - `src/db/userStore.js`: users, sessions, API tokens SQL. `missionStore.js`: enrollments/progress/reviews.
    `adminStore.js`: PR queue, AI verdicts, quest graduates
- `frontend/`: React 19 + Vite. `src/api/client.js` is the only place that calls the backend.
  All pages use real data: sign-in, onboarding, dashboard (your missions + stats), quest board/briefing with
  "Start mission", Reviews (`/reviews`), PR review page (`/prs/:owner/:repo/:number`, `src/pages/prReview/`: tabs
  Overview/Commits/Files/Reviews, diff2html lazy-loaded in `DiffView.jsx`, review comments placed under their diff line
  (`inlineComments.js`; off-diff ones listed above the file) as `CommentThread` portals into stable `<tr>`s with a Reply box
  (reply = COMMENT review, empty body, one comment on the same path + `line`/`oldLine`; only when `canReview`). Webhook: a review
  comment from the PR author is just a comment (no `in_review`, no assignment completed, not in `reviews_given`). Review form mirrors the API's zod rules;
  `client.js` refuses PR addresses with dot/extra segments before fetching), Settings (`/settings`, CLI tokens), and admin-only Mission control
  (`/admin/quests`) and PR queue (`/admin/prs`). Has its own ESLint (`eslint.config.js`) and Prettier
  (`.prettierrc.json`, width 120): use `npm run format` there, never `npx prettier` from another folder.
  On Windows run Vitest from an uppercase drive path (`F:\…`): a lowercase `f:` cwd loads Vitest twice and every
  suite fails with "Cannot read properties of undefined (reading 'config')". Deploys to Vercel.
- `.github/workflows/ci.yml`: api (lint, format, unit, integration with a Postgres service) and frontend
  (lint, format, test, build) on every push/PR.
- `docker-compose.yml`: local Gitea (:3001) and Postgres (:5432).
- `notes/`, `dev-cycle-architecture.html`: personal notes, gitignored.
- `ARCHITECTURE.md`: learning doc with Mermaid diagrams (system, backend layers, webhook sequence,
  quest lifecycle, data model, local/prod setup). Update it when architecture changes.
- `interview_questions.md`: interview Q&A tied to this repo. Add to it with every feature or fix.

## Commands

```bash
docker compose up -d gitea postgres   # from repo root
cd api
cp .env.example .env                  # then set GITEA_WEBHOOK_SECRET, GITEA_ADMIN_LOGIN, GITEA_ADMIN_TOKEN, GITEA_OAUTH_CLIENT_ID/SECRET
npm run migrate                       # apply SQL migrations
npm run seed                          # insert missing starter quests (idempotent; never overwrites: edit quests in mission control)
npm run gitea:bootstrap               # create Gitea orgs, one template repo per quest, and the org webhook (idempotent)
npm run gitea:sync-access             # make mission repos private + give assigned reviewers read access (idempotent)
npm run dev                           # API on :4000 with --watch (reloads on src changes, NOT .env: restart after editing .env)
npm test                              # node:test, no DB needed
TEST_DATABASE_URL=postgres://questline:questline@localhost:5432/questline_test npm run test:integration
                                      # real-Postgres store tests; DB name must contain "test" (it is wiped)
npm run lint                          # ESLint (eslint.config.js)
npm run format:check                  # Prettier check; `npm run format` to fix

cd frontend && npm run dev            # Vite dev server (:5173)
cd frontend && npm test               # Vitest + Testing Library (jsdom)
cd frontend && npm run lint && npm run format:check && npm run build
```

## Authentication

- **v1: Sign in with Gitea.** Gitea is the identity provider (OAuth2 authorization code + PKCE + `state`).
  Questline never sees or stores passwords. Users are created on first sign-in, keyed by
  `gitea_user_id`; they pick junior/senior once at onboarding (`PATCH /api/me`, 409 if already set).
  `GITEA_ADMIN_LOGIN` gets `role = admin`, re-derived on every sign-in.
- **Sessions:** opaque random token in an `HttpOnly; SameSite=Lax` cookie (`ql_session`, 30 days,
  `Secure` in prod); only its SHA-256 is stored in `sessions`. Not JWTs, so logout and revocation are instant.
- **Browser security:** CORS allows only `FRONTEND_URL` with credentials; every non-GET `/api` and
  `/auth/logout` request must carry `Origin: FRONTEND_URL` (CSRF). Webhooks get no CORS.
- **CLI tokens (004):** `Authorization: Bearer ql_pat_…`; only SHA-256 stored (`api_tokens`, `public_id` UUID in URLs).
  A Bearer request ignores cookies and is exempt from the CSRF check (browsers never attach it automatically).
  Creating/listing/revoking tokens requires a browser session (403 with a token).
- **Hardening:** security headers (CSP `default-src 'none'`, HSTS only in production), fixed-window rate limit on
  `/auth/*` (429 + Retry-After), `TRUST_PROXY` for the real client IP, JSON bodies max 50kb, graceful SIGTERM.
- **Planned (option 2): branded Questline sign-up.** Questline's own sign-up page; the backend creates the
  matching Gitea account through the Gitea admin API and stores it on the same `users` row
  (`gitea_user_id`, `password_hash` already exist). Both sign-in methods can coexist. See ARCHITECTURE.md §8.

## Data model (`api/src/db/migrations/`)

users (role student|admin, experience_level junior|senior, gitea_login) · teams + team_members ·
quests (slug, track frontend|backend (003), briefing, difficulty, xp, template_repo; starter missions via
`npm run seed`, 3 per track, frontend first) · quest_enrollments (one Gitea repo per
student per quest; status in_progress → in_review → changes_requested → merged) ·
pull_requests (state open|closed|merged; review_status drives the reviewer queue) ·
review_assignments (seniors assigned to a PR) · review_comments (human or AI; AI columns
record model/prompt/rules versions) · feedback_log (one row per AI comment: admin verdict
approved|edited|rejected + auto-filled final outcome; this is the reviewer's eval dataset) ·
webhook_deliveries (dedupe by X-Gitea-Delivery) · sessions (002: hashed session tokens;
`users.experience_level` is NULL until onboarding) · quest_completions (004: one per user+quest, XP awarded on
merge; also makes the user a graduate reviewer of that quest) · api_tokens (004: CLI tokens, hashed, revocable).

Conventions: enums are CHECK constraints (not PG enum types); case-insensitive uniqueness
via `lower()` indexes; new schema changes go in a new numbered migration file, never by
editing an applied one. Primary keys are `BIGINT GENERATED ALWAYS AS IDENTITY` (internal only);
never put raw IDs in public URLs: use slugs, `/api/me`-style routes, or (if ever needed) a separate
`public_id` UUIDv7 column. Authorization checks are what protect data, not unguessable IDs.

## Gitea webhook flow

Configure a Gitea webhook (content type `application/json`, the shared secret, events:
Pull Request + Pull Request Reviews) pointing at `http://host.docker.internal:4000/webhooks/gitea`
for local dev. The handler:

- verifies `X-Gitea-Signature` (HMAC-SHA256 of the raw body) and rejects if no secret is configured
- records `X-Gitea-Delivery` and returns `duplicate` for redeliveries
- applies the whole event in one transaction; on error returns 500 so Gitea redelivery retries it
- `opened`/`reopened` → queue for review; `synchronized` after changes requested → back in queue;
  `closed` → merged/closed state, enrollment status, `feedback_log` outcome; reviews → `review_comments`,
  assignment completed, review_status updated
- PRs in non-quest repos are still tracked, with `quest_id` NULL
- **Gotcha (Gitea 1.22):** the `X-Gitea-Event` header for reviews is the SHORT name (`pull_request_approved`,
  `pull_request_rejected`, `pull_request_comment`); the payload's `review.type` uses the long
  `pull_request_review_*` names. The dispatcher accepts both. Pushes to an open PR arrive as `pull_request` +
  `synchronized`.
- On open: a graduate of the quest is assigned (`FOR UPDATE SKIP LOCKED`, least recently assigned, never the
  author), else the admin; a "Mission debrief started" comment is posted AFTER the transaction commits (`effects`).
- On merge: `quest_completions` row + XP. If Gitea merges but the webhook never arrives (seen locally: merge API
  returned 500 after 11s), `POST …/sync` reconciles from Gitea.
- `npm run gitea:bootstrap` registers the webhook on the `questline-missions` org, so mission repos need no
  per-repo setup.

## Roadmap (3 phases, from the master build plan)

**Decisions that override the master plan text** (agreed 2026-12-10):
- **Auth stays "Sign in with Gitea" + cookie sessions** for the web, not email/password + JWT.
  The CLI gets its own revocable API token (browser sign-in once, sent as `Authorization: Bearer`).
  Branded email sign-up remains the later option 2.
- **CLI is named `questline`** (crate `questline-cli`), not `devquest`.
- **Graduated reviewers:** a student whose PR for a quest is merged can review that quest.
  Auto-assign = graduates of that quest only (excluding the author, least recently assigned first);
  if none, Akshay reviews directly. Junior/senior is a self-declared profile label, not review power.
- **Merge ≠ AI verdict:** a merge records the PR outcome; Akshay's approved/edited/rejected verdict on the
  AI comment is recorded separately in `feedback_log` (otherwise every merged PR scores the AI as right).
- Tests stay on `node:test` (not Mocha/Jest); request validation with zod; JSON responses `{ data, error }`.
- Repo layout: one repo, one folder per service (`api/`, `frontend/`, later `ai/`, `cli/`), each deployed separately (Railway/Vercel root directory per service).

**Phase 1: questline-api (Node/Express), in progress**
- ✅ Gitea webhook (HMAC, dedupe, PR lifecycle), schema + migrations, Sign in with Gitea, onboarding, frontend wiring
- ✅ Quests (list, detail, admin create/edit) · enrollments (repo from template via Gitea API, clone URL) ·
  `quest_completions` on merge · graduated reviewer assignment + Gitea PR comment (incl. "AI review: pending") ·
  admin PR queue + merge/sync via Gitea API · `/api/admin/quests/:slug/reviewers`, `/api/me/reviews` · CLI API tokens ·
  PR review API `/api/prs/…` (Gitea sudo) ·
  hardening (headers, rate limit, graceful shutdown) · integration tests · CI
- ⏳ Deploy (Railway, Vercel, Neon, Hetzner Gitea) per ARCHITECTURE.md §7.
- Branding later: Questline-branded sign-up (option 2, Gitea account auto-created).

**Phase 2: questline-ai (Python 3.11+ / FastAPI / Anthropic SDK)**
- `POST /review { diff, quest_id, language } → { comment, model, tokens_used }`, `GET /health`, always HTTP 200 with `{ error }` on failure.
- Iterate: v1 diff + JS rules prompt → v2 per-language rules YAML → v3 RAG (pgvector) → v4 eval set of 30–50 PRs from `feedback_log`.
- The API replaces its stub with an HTTP call to `AI_SERVICE_URL`.

**Phase 3: `questline` CLI (Rust: clap v4, reqwest + tokio, serde_json, comfy-table)**
- `login`, `quests`, `start <quest-id>`, `status`, `whoami`, `reviews`; config in `~/.questline/config.toml`;
  distributed via `cargo install` and GitHub Releases binaries.

**Out of scope:** other language packs, Rust quests, AI scrum master/team chat, browser editor, payments.
