# AGENTS.md

Guidance for AI coding agents (and humans) working in this repo. Keep it current: when a convention changes, update this file in the same change.

## What this is

Strix Panel is a self-hosted web panel that wraps the [Strix](https://github.com/usestrix/strix) CLI (an AI pentest agent, Python). Strix has no server of its own: a scan is `strix -n -t <target>`, it starts Docker sandbox containers, and it writes everything to `strix_runs/<run_name>/` on disk (`run.json` with status and `llm_usage` token/cost totals, `vulnerabilities.json`, `penetration_test_report.md`, `findings.sarif`, `.state/agents.json`). The panel launches those runs from the browser, tracks them live, stores findings and usage, and adds users, roles and an admin view.

Strix facts that shape the design:

- Needs Docker: whatever runs `strix` needs the Docker socket.
- The LLM is configured by env: `STRIX_LLM` (the model, `<provider>/<model>`) and one key, `LLM_API_KEY` (Azure uses `AZURE_API_KEY`/`AZURE_API_BASE`/`AZURE_API_VERSION` instead). The panel sets both per scan: see Models below. Budget cap: `--max-budget`. Strix prices usage per model; a model it can't price costs $0, so budgets don't limit it.
- No flag to choose the run name; no event-log file. Live progress comes from polling the run directory.
- Version: latest `strix-agent` 1.8.x at image build time (`docker/worker.Dockerfile`, build arg `STRIX_VERSION`, empty by default; pin one with `--build-arg STRIX_VERSION=1.8.0`). Developed against 1.8.0. The output file formats are not a public API, so a new minor can break parsing: check it before widening the range. CI's `strix-contract` job (every PR, and weekly with a fresh build) has the installed Strix write a run with its own writer classes (`ReportState`, `AgentCoordinator`) and checks the worker's parsers read it (`apps/worker/contract/`; run locally with `docker run --rm --entrypoint apps/worker/contract/run.sh <worker image>`). When it fails after a Strix release, fix the parser or pin `STRIX_VERSION`.
- PDF reports come from Strix's own renderer, `generate_report_pdf` in `strix.interface.viewer.report_pdf` (behind `strix view`'s email button). It is internal, not a CLI flag, so the worker calls it through Strix's Python (`STRIX_PYTHON`, set by the worker image; empty turns PDFs off, as with the binary install of Strix, which has no Python to call).
- Strix checks for a `docker` binary on `PATH` before it starts, then talks to the daemon through the socket. The worker image installs `docker-ce-cli` for that; it has no daemon of its own.
- A local `.json`/`.yaml`/`.yml` file that is an OpenAPI 3, Swagger 2 or Postman v2.1 document is an `api_spec` target. Strix copies it to `$TMPDIR/strix_api_specs/<run_name>/` and bind-mounts that folder (only) at `/workspace/api-specs`. Bind sources are resolved by the Docker daemon on the host, not inside the worker, so the worker runs Strix with `TMPDIR=<STRIX_TMP_DIR>`, a path that is the same on the host and in the worker (a same-path host bind in `compose.yaml`; under `$HOME` in development, which Colima shares). `--resume` does not stage specs again, so the worker passes each file back with `--workspace-file <path>:api-specs/<name>` (file names can't contain `:`, which that flag splits on).

## Architecture

Bun workspaces monorepo. Bun is the runtime, package manager and test runner (web tests use Vitest).

| Path              | Owns                                                                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`        | Elysia HTTP API under `/api`. Auth, business logic, enqueueing jobs. Swagger at `/api/docs`.                                                                                  |
| `apps/web`        | Vue 3 + Vite SPA. Talks to the API only through Eden Treaty (`src/lib/api.ts`) and the Better Auth client.                                                                    |
| `apps/worker`     | BullMQ consumer. The only process that runs `strix` and touches Docker.                                                                                                       |
| `packages/db`     | Drizzle schema, migrations, DB client, the queue module (`@strix-panel/db/queue`), LISTEN/NOTIFY (`@strix-panel/db/notify`) and user budget spend (`@strix-panel/db/budget`). |
| `packages/shared` | Framework-free code used by several apps: roles, themes, env parsing, small pure helpers.                                                                                     |
| `docker/`         | Dockerfiles and the Caddyfile. Released as `ghcr.io/c0d1um/strix-panel-{api,web,worker}`.                                                                                     |

Request flow: browser → Caddy (`web` container) → `/api/*` reverse-proxied to `api`, everything else served from the SPA build. Same origin everywhere (Vite proxies `/api` in dev), so auth is a plain httpOnly session cookie — no CORS, no tokens in JS.

Job flow: `api` inserts a `scan` row (writing uploaded spec files to `<UPLOAD_DIR>/<scanId>/<name>`, the `uploads` volume, read-only in the worker) and enqueues `{ scanId }` on the `scans` queue → `worker` runs `strix -n` in `<STRIX_WORK_DIR>/<scanId>/`, with one `-t` per target in the user's order (the URL, or the file's absolute path under `UPLOAD_DIR`) → every `STRIX_POLL_INTERVAL_MS` it reads `run.json`, `.state/agents.json` and `vulnerabilities.json` and writes usage, agents, findings and feed events to Postgres, then `pg_notify('scan_updates', scanId)` → `api` holds one `LISTEN` connection and pushes changes to browsers over SSE (`GET /api/v1/scans/:id/stream`). There is no Redis: BullMQ uses its Postgres backend (schema `bullmq`).

Models: each scan stores its model (`scan.model`, the `STRIX_LLM` string; scans from before this were backfilled with `openrouter/z-ai/glm-5.3`). The catalog (built-in models from the Strix docs, and the providers with their env vars) is `packages/shared/src/models.ts`. The worker env holds one optional key per provider (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `AI_GATEWAY_API_KEY`, `DEEPSEEK_API_KEY`, `MOONSHOT_API_KEY`, the three `AZURE_*`); `STRIX_LLM` is the model used while no model is enabled, and `LLM_API_KEY` its key: it counts only for `STRIX_LLM`'s provider (never Azure), so it is never sent to another provider. At startup the worker writes which providers have keys (names and flags, never keys) to `runtime_state` (key `llm`); the API combines that with the `models` settings to offer models (`GET /api/v1/models`), to check create (400 `MODEL_UNAVAILABLE` / `NO_MODEL_AVAILABLE`) and resume (the scan's own model, even if disabled since; 400 `MODEL_UNAVAILABLE` when no key backs it), and to show key status on Admin → Settings (`GET /api/v1/admin/models`). Until a worker has reported, nothing is offered and create/resume return 503 `WORKER_NOT_READY`. A key change takes effect when the worker restarts. When a scan starts, the worker builds Strix's env with `buildLlmEnv` (`apps/worker/src/strix/llm-env.ts`): `STRIX_LLM` = the scan's model, `LLM_API_KEY` = its provider's key (else `LLM_API_KEY`, only for `STRIX_LLM`'s provider), every other provider key removed.

PDF reports are rendered on demand, for completed scans only: `POST /api/v1/scans/:id/report-pdf` enqueues `{ scanId }` on the `reports` queue (job id = scan id) → the worker's second consumer (`apps/worker/src/report.ts`) runs Strix's renderer on the run dir and writes `<REPORT_DIR>/<scanId>.pdf` → the browser polls `GET …/report-pdf` (ready = the file exists; pending/failed come from the job) and then downloads `GET …/report.pdf`. `REPORT_DIR` is a cache shared by `worker` and `api`: in production an in-memory (tmpfs) volume, never on the host disk; files older than an hour are pruned on the next render, and a missing file is simply rendered again.

Scan lifecycle: `queued` → `running` → `completed` | `failed` | `stopped`, with `stopping` after a stop request (the worker sees it on its next poll and sends SIGINT, then SIGTERM after 30 s and SIGKILL after 60 s). A worker restart mid-scan marks the scan `failed`. A `failed` or `stopped` scan can be resumed (`POST /api/v1/scans/:id/resume`, rule in `checkScanResume` in `packages/shared`): it goes back to `queued`, and the worker continues its run with `strix -n --resume <runName>`, or starts over when Strix never created a run. Resume is refused when Strix saved no agent snapshot or the budget cap is used up. Usage, findings and `startedAt` carry over. Sandbox containers: the worker sets `STRIX_RUN_ID=<scanId>` and `STRIX_RUN_TYPE=strix-panel`, which Strix turns into container labels; when a scan ends (any outcome) the worker force-removes that scan's containers, and on startup it sweeps containers of scans that are already finished (`apps/worker/src/sandbox.ts`). Status values live in `packages/shared`.

## Commands

Env files: every machine has one `.env`. A server copies `.env.example` (only what `compose.yaml` passes to the containers); a dev machine copies `.env.dev.example`. A checkout is never both, so nothing separates them at runtime.

```sh
bun install
bun run dev:infra      # Postgres (compose.dev.yaml) on DB_PORT (default 5432)
bun run db:migrate     # app (Drizzle) + queue (BullMQ) migrations
bun run db:seed        # local admin from SEED_ADMIN_* (email + password) plus one sample completed scan; refuses in production
bun run dev            # api :3000, web :5173, worker (health :3001)
bun run check          # format:check + lint + typecheck + test — run before calling work done
bun run db:generate    # after editing packages/db/src/schema/*
docker compose up -d --build   # prod-like stack on :8080, built from source (images are tagged like the GHCR ones)
```

Worktrees: each worktree gets its own dev Postgres (the Compose project is named after the folder). Give each a distinct `DB_PORT`, `API_PORT`, `WEB_PORT` and `WORKER_HEALTH_PORT` (via the shell or `.env`); `DATABASE_URL` and `BETTER_AUTH_URL` follow them automatically. Development uploads and Strix's temp files live in the worktree's `.data/` (gitignored).

Tests need Postgres. They always use separate databases (`strix_panel_test_<package>`, created and migrated automatically by each test preload); they follow `DB_PORT`, or set `TEST_DATABASE_URL` to a base URL (the package suffix is appended).

## Conventions

### API (`apps/api`)

- Routes live under `/api/v1/*`. Exceptions: `/api/health`, `/api/docs`, and `/api/auth/*` (owned by Better Auth — do not add routes there).
- One folder per feature in `src/modules/<feature>/`:
  - `index.ts`: a named Elysia plugin with the routes only.
  - `service.ts`: business logic. No HTTP types, easy to test.
  - `schema.ts`: TypeBox models (`t.*`).
- Register each module in `src/app.ts`.
- Every route declares `response` (and `body`/`query`/`params` when present) schemas and `detail: { tags, summary }`. Swagger is generated from them, so a route without schemas is undocumented.
- Errors: throw `AppError` subclasses from `src/lib/errors.ts`. Every error response is `{ error: { code, message } }` with an UPPER_SNAKE `code`. Never return ad-hoc error objects.
- Auth: use the macros from `src/plugins/auth.ts` — `{ requireAuth: true }` or `{ requireRole: 'admin' }` — which put `user` and `session` on the context. Never read cookies or call `auth.api.getSession` in a route yourself.
- Env: add variables to the TypeBox schema in `src/lib/env.ts` and, commented out, to `.env.dev.example`. If production needs to set it too, also pass it through in `compose.yaml` and add it to `.env.example`. Never read `process.env` elsewhere. Development must keep working with no `.env`: give every new variable a default, or a development default in `DEVELOPMENT_DEFAULTS` when production must set it explicitly.

### Database (`packages/db`)

- Schema in `src/schema/*.ts`. Primary keys use `id()` (UUIDv7 from Postgres 18's `uuidv7()`); timestamps use `createdAt()`/`updatedAt()` (`timestamptz`). Column names are snake_case.
- Change the schema, then `bun run db:generate`. Commit the generated SQL. Never edit a migration that has been applied anywhere — add a new one.
- `src/schema/auth.ts` must match what Better Auth (core + admin plugin) expects. Check the Better Auth docs before changing it.
- Only `src/queue.ts` imports `bullmq`. Pin BullMQ exactly: its Postgres backend is new (added in 6.3).
- Runtime settings: one `setting` row per `<section>.<field>` key (jsonb value); a missing row means the default. Keys, types and defaults live in `packages/shared/src/settings.ts`. A new setting needs an entry there, a field in `apps/api/src/modules/settings/schema.ts`, and a row on `AdminSettingsPage`. Read them with `getSettings(db)` from `@strix-panel/db/settings` (API and worker; no cache, so nothing goes stale across processes). Fields that `typeof` can't check (arrays, objects) need an entry in `VALIDATORS` there. `runtime_state` is different: what a process reports about itself (the worker's LLM providers), not editable.
- Live updates: writers call `notifyScanUpdate` after committing; the NOTIFY payload is only the scan id, listeners re-read the rows (`src/notify.ts`).

### Auth

- Better Auth, configured in `apps/api/src/lib/auth.ts`. Defaults: in development, email+password on and Google off; in production, Google on and email+password off. `compose.yaml` overrides that to email+password on and Google off, so a fresh deployment works without an OAuth client. `BETTER_AUTH_URL` defaults to `http://localhost:<WEB_PORT>` in development and is required in production.
- `ALLOWED_EMAIL_DOMAINS` is enforced at sign-up and on every new session.
- Registration, approval and the new-user budget are runtime settings on Admin → Settings (`setting` table), not env. Registration and auto-approve default to on.
  - Registration off blocks every new account, including the first one: email sign-up and first-time Google sign-in (`REGISTRATION_CLOSED`, enforced in the `user.create.before` hook, not with Better Auth's boot-time `disableSignUp`). Existing users still sign in, and `db:seed` still creates its admin: it creates users outside a request, so the hook gets no endpoint context.
  - New accounts (admins included) get the default budget from Admin → Settings: unlimited unless `budget.newUserLimitEnabled`, then `budget.newUserLimitUsd` per `budget.newUserWindow`. Set in the same hook; existing users never change.
  - Auto-approve off makes new users start pending (`user.approved_at` null): they can sign in and see the dashboard and scans, but creating or resuming a scan returns 403 `PENDING_APPROVAL` until an admin approves them on Admin → Users. Decided at sign-up; changing it never changes existing users. The first admin and the `db:seed` admin are always approved.
- Admins manage users at `/api/v1/admin/users` (`src/modules/users`). Disable = Better Auth's `banned` (sign-in refused, sessions deleted). Remove = soft delete (`user.deleted_at`; sign-in refused in the `session.create` hook, sessions deleted, scans kept). Status comes from `userStatus()` in `packages/shared`. No one can act on their own account, and at least one active admin always remains (same advisory lock as `promoteIfFirstAdmin`). The admin plugin's own `/api/auth/admin/*` endpoints are not served (404 in `src/app.ts`) because they skip those guardrails.
- The first user becomes admin (`promoteIfFirstAdmin`, serialized by an advisory lock).
- Budgets: each user has `user.budget_usd` (null = unlimited, the default; 0 = no scans) per `user.budget_window` (`week` | `month` | `year` | `forever`; calendar periods in UTC, weeks from Monday). Spend = `cost_usd` of the user's scans created in the current window, any status (`getUserBudget` in `@strix-panel/db/budget`; math in `packages/shared/src/budget.ts`). A limited user needs the minimum from Admin → Settings (`budget.minToStartUsd`, default 3), and more than $0, left to create or resume a scan (403 `BUDGET_INSUFFICIENT`; for a resume the owner's budget is checked, whoever clicks). A limited user can't resume a scan created before the current window (403 `BUDGET_WINDOW_CLOSED`): its spend would count toward a window that is over, and a scan's own cap can't exceed what is left (400 `BUDGET_EXCEEDED`). When a scan starts, the worker checks again and runs it with `--max-budget min(scan cap, cost so far + remaining)`; the effective cap is not stored, only logged in the feed. Parallel scans can overshoot (nothing is reserved), and running scans are never stopped by a budget change. Admins set budgets with `PATCH /api/v1/admin/users/:id/budget`, the one admin action allowed on their own account. Users see theirs at `GET /api/v1/me/budget`.
- Roles: `admin`, `user` (`packages/shared`).

### Web (`apps/web`)

- Vue 3 `<script setup lang="ts">`, Composition API. No state library and no data-fetching library: plain `api.*` calls inside components or composables.
- Colors: only the semantic tokens in `src/styles/main.css` (`bg-surface`, `bg-surface-raised`, `bg-surface-sunken`, `text-fg`, `text-fg-muted`, `border-line`, `bg-accent`, `text-danger`, …). Never raw Tailwind palette colors or hex values in components, and no `dark:` variants: light and dark are handled by the tokens. Need a new color? Add a token for both themes.
- App shell: signed-in pages are children of the `/` route in `src/router.ts`, rendered inside `src/layouts/AppLayout.vue` (sidebar on desktop, collapsible to icons and remembered; drawer on mobile). To add a page, add a child route and an entry in `sections` in `src/components/AppSidebar.vue` (`adminOnly: true` hides it from regular users; the Admin section holds admin-only pages). The sidebar lists only pages that exist, with no placeholders.
- The signed-in user's profile is `currentUser` from `src/lib/current-user.ts`. It is loaded once by the layout, so pages don't refetch `/me`.
- Theme: light/dark/auto via `useTheme()`. The inline script in `index.html` must stay in sync with it.
- Live data over SSE (`useScanStream`) is the one exception to "API only through Eden": Eden has no SSE client, so it uses a native `EventSource`. Everything else goes through `api.*`.
- Text written by the LLM (finding write-ups) is untrusted. Render it only through `renderMarkdown` in `src/lib/markdown.ts` (raw HTML off); it is the only source of `v-html` input.
- Icons: Iconify via Tailwind classes, Lucide set: `<span class="icon-[lucide--play] size-4" aria-hidden="true" />`. No icon component libraries.
- Charts: Chart.js through vue-chartjs. Call `registerCharts()` (`src/lib/charts.ts`) and register any new Chart.js pieces there. Canvas can't use Tailwind classes, so chart colors come from `useChartColors()`, which reads the semantic tokens and follows theme changes. Never hard-code chart colors.
- Action feedback: `useToast().toast(message, 'success' | 'error')` (`src/composables/useToast.ts`), rendered by `AppToaster` in `AppLayout`. Keep inline errors for things that block the page (a failed load).
- UI primitives live in `src/components/ui/` (`AppButton`, …). No UI kit. Add Reka UI only when a component needs accessible interaction (menus, dialogs, comboboxes).
- Copy: sentence case, plain verbs, and buttons say what they do.
- Credits: `AppCredits` (sign-in page and expanded sidebar) is one line: a GitHub icon linking this repo, then "Built on Strix" linking strix.ai, ending "by CODIUM" only when `SHOW_POWERED_BY_CODIUM=true`, exposed to the SPA as `branding.showPoweredBy` on the public `GET /api/v1/config` (`src/lib/public-config.ts`, loaded once and shared).

### General

- TypeScript strict everywhere. `import type` for type-only imports (lint enforces this). Top-level imports only.
- Pin dependency versions exactly (no `^`).
- Prettier formats, ESLint lints. Don't fight either; run `bun run lint:fix` and `bun run format`.

## Guardrails

- Only `worker` gets the Docker socket and the Strix toolchain. Never mount `/var/run/docker.sock` into `api` or `web`.
- Never log or return secrets: LLM keys, `BETTER_AUTH_SECRET`, OAuth secrets, session tokens.
- LLM keys live only in the worker's env. Strix gets only the key of the scan's model; never pass the other provider keys through.
- Scan targets and instructions are user input that ends up on a command line. Pass them as an argv array (`Bun.spawn([...])`), never through a shell string. Targets are limited to 1 to `scans.maxTargets` (Admin → Settings, default 3, at most `SCAN_TARGETS_HARD_LIMIT` = 20, which also sizes the API's request body limit; checked at create only, so a resume keeps the scan's targets), each an `http(s)` URL or an uploaded API spec file (`.json`/`.yaml`/`.yml`, ≤ 5 MB, content sniffed as a JSON/YAML object). Never accept a local path from the user (it would be mounted into the sandbox): file targets are stored by name only (`checkScanTargetFileName` in `packages/shared`) and the worker builds their path under `UPLOAD_DIR`.
- Strix runs with the worker's environment minus `DATABASE_URL`, so the agent cannot see DB credentials.
- Don't hand-edit the generated files: `packages/db/migrations/*`, `bun.lock`.

## Git

Commit messages are one short imperative sentence, capitalized, with no prefix or body. For example: `Add scan queue module`.

## Releases

- The git tag is the version (`vX.Y.Z`, or `vX.Y.Z-rc.N` for a prerelease). There is no version field to bump in `package.json`.
- Pushing a tag runs `.github/workflows/release.yml`: the CI checks (`ci.yml` via `workflow_call`), then the three images pushed to GHCR (`X.Y.Z`, `X.Y` and `latest`; prereleases get only `X.Y.Z`), then a GitHub Release with the commit list since the previous tag plus GitHub's generated notes.
- `compose.yaml` references those images through `STRIX_PANEL_VERSION` (default `latest`) and keeps its `build:` sections, so the same file serves `docker compose pull` deployments and `--build` from source. Adding a service image means adding it to the release matrix too.
- Images are built for `linux/amd64` only.

## Glossary

- **Run / scan**: one execution of the Strix CLI against one or more targets. Maps to one `strix_runs/<run_name>/` directory.
- **Target**: what Strix tests. Strix accepts URLs, repos, local paths, domains and IPs; the panel accepts `http(s)` URLs and uploaded API spec files. `scan.targets` is a typed jsonb list (`ScanTarget` in `packages/shared`).
- **Finding**: one vulnerability Strix reported (`vulnerabilities.json`), stored per scan in `scan_finding`.
- **Model**: the LLM a scan runs on (`STRIX_LLM`, `<provider>/<model>`). Admins enable models and a default on Admin → Settings → Models; the person starting a scan picks one.
- **Budget cap**: an optional per-scan USD limit (`maxBudgetUsd`), passed to Strix as `--max-budget`.
- **Admin**: a user with role `admin`. Sees every user's scans and usage (dashboard scope `all`).
