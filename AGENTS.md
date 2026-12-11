# AGENTS.md

Tooling: run this repo's CLIs via `nix-shell --run` or `direnv exec .` before concluding a tool is missing. On the org snapshot, every path under the repos directory is trusted; run commands with the worktree as the working directory or via `direnv exec .`. Use the repo's `shell.nix` first and provision any tools it does not provide separately.

HRIV is a monorepo: React/Vite frontend, FastAPI backend, backup service,
restore-validation orchestrator, Helm charts. Component detail lives in
per-directory `AGENTS.md` files that load when you work under them:
`frontend/AGENTS.md`, `backend/AGENTS.md`, `backup/AGENTS.md`,
`restore-validation/AGENTS.md`, `charts/AGENTS.md`.

## Setup Commands

- For an executable not listed in `shell.nix`, use `nix-shell -p <executable>`.
- Frontend (from `frontend/`): `npm ci`, `npm run dev`, `npm test`, `npm run build`, `npm run format:check` / `npm run format:staged`.
- Backend (from `backend/`): `poetry install --with dev`, `poetry run uvicorn app.main:app --reload`, `poetry run pytest` (80% coverage gate via `addopts` in `pyproject.toml`).
- Backup (from `backup/`): `poetry install --no-root`, `poetry run pytest`.
- Restore validation (from `restore-validation/`): `poetry install --with dev`, `poetry run python -m unittest discover tests` (needs `helm` on `PATH`).
- Helm charts (from repo root): `for chart in charts/*/; do helm lint "$chart"; done` — plus kubeconform and `bash scripts/test-helm-chart-regressions.sh` (see `charts/AGENTS.md`).
- DB schema changes: Alembic is the sole source of truth — model change in `backend/app/models.py` + generated revision committed together (see `backend/AGENTS.md`; revision IDs must be ≤32 chars).
- Runtime dependency changes → regenerate the component's `THIRD-PARTY-LICENSES.txt` (`cd frontend && npm run licenses:generate`; backend/backup/restore-validation: `poetry run python scripts/generate_third_party_licenses.py`). CI fails on drift.

## Code Style

- Frontend: TypeScript strict mode, functional components, ESLint + Prettier.
- Backend: PEP 8 and existing conventions, type annotations on signatures.
- PR titles are conventional commits (see `.github/CONTRIBUTING.md`; enforced by `pr-title-lint.yaml`).
- License: MPL-2.0.

## Testing Guidelines

- Write unit tests for new functions; aim for >80% coverage; run relevant tests before committing.
- **"I changed X → run Y":** see [`docs/agent-test-matrix.md`](docs/agent-test-matrix.md) for a decision tree mapping each change area to the targeted backend/frontend tests (and skills) to run. Run the full suite before opening a PR.

## Project Structure

- `/frontend` — React/Vite/TS app (`src/`, `tests/`, `public/`)
- `/backend` — FastAPI app (`app/`, `tests/`; Alembic migrations in `app/migrations/`)
- `/backup` — Backup service (scheduled DB and filesystem snapshots)
- `/restore-validation` — Isolated Python restore-validation orchestrator
- `/synthetic-monitoring` — Playwright synthetic-monitoring suite
- `/charts` — Helm charts (`frontend/`, `backend/`, `backup/`, `restore-validation/`)
- `/db` — Seed data (`seed.sql`, `seed-assets/`)
- `/docker` — Local observability collector configs (Prometheus, Tempo, OTel, Grafana)
- `/deploy` — Deployment notes; live manifests live in `bcit-tlu/flux-fleet`
- `/docs` — Documentation; start at [`docs/agent-feature-map.md`](docs/agent-feature-map.md)
- `/scripts` — Utility scripts (e.g. CLI upload helper)
- `/.agents/skills` — Repo skills (task-scoped guidance)
- `/.devin` — Agent config (committed `config.json` permission allowlist; `config.local.json` is gitignored)
- `/.github/workflows` — CI/CD pipelines
- `/.worktrees` — Local git worktrees (gitignored)

## Documentation & Skill Files

- **Edits to existing docs must be additive.** When updating SKILL.md, README.md, or other documentation files, append or modify specific sections — never replace the entire file contents. Read the file first, then apply targeted edits.
- **Verify line counts after doc edits.** If the original file was N lines and you added content, the result should be ≥ N lines. A dramatic reduction (e.g., 822 → 220 lines) indicates accidental replacement — unless the edit is a deliberate split that moves content into linked reference files, in which case verify the removed sections exist at the link targets.
- **Update documentation in the same PR as the feature.** Any PR that adds or changes user-facing behavior, roles/permissions, API endpoints, or env/config MUST update the relevant docs in that same PR (do not defer to a follow-up). Reviewers should treat missing doc updates as a blocking change-request. Check this list and update every file that applies:
  - `README.md` — **Role Capabilities** table and **Test Credentials** when roles, permissions, or seed accounts change.
  - `docs/TESTING.md` — the **API endpoint → minimum role** table and relevant test cases when endpoints, roles, or auth rules change.
  - `docs/<feature>.md` — add or update a dedicated page for any non-trivial feature (model, authorization rules, API surface, frontend behavior, flow); link it from `README.md`. Existing examples: `docs/drag-and-drop.md`, `docs/OIDC_SETUP.md`.
  - `docs/OIDC_SETUP.md` — when auth / OIDC / group-mapping behavior changes.
  - `.agents/skills/*/SKILL.md` — when a feature changes how it should be set up or tested locally.
  - `AGENTS.md` — when setup commands, project structure, or contributor workflow change.

## Critical Invariants

Project-specific rules that agents (and contributors) must not break. Each links
to the deeper doc that explains the behaviour.

- **Do not treat frontend filtering as security.** Student visibility MUST be enforced in backend routers (`visibility.py`, `routers/images.py`, `routers/categories.py`); the frontend filters for UX only. See [`docs/category-visibility-and-programs.md`](docs/category-visibility-and-programs.md).
- **Category card covers are the one sanctioned exception to hidden-content filtering.** `card_thumb` is resolved server-side regardless of visibility and carries a thumbnail-only tile token; never swap it for a full `tile` token and never resolve it client-side from the filtered tree. See [`docs/category-visibility-and-programs.md`](docs/category-visibility-and-programs.md).
- **Student visibility is a dual gate (programs AND groups).** A student sees a category only if it passes BOTH the program gate and the group gate, evaluated up the ancestor chain (plus the hidden-subtree rule). Empty programs/groups on a category = unrestricted on that dimension. See [`docs/category-visibility-and-programs.md`](docs/category-visibility-and-programs.md) and [`docs/groups.md`](docs/groups.md).
- **Image access follows the image's home through one shared helper (epic #2091).** An image's home is exactly one of category / collection / Browse root; student access is decided by the home — never by testing `Image.category_id` inline in routers. Use `visibility.py`'s `can_student_open_image` (loaded-row), `image_row_visible_to_student` (in-memory twin for viewer contexts), and `student_visible_images_clause` (SQL twin for list/count queries); the matrix tests in `backend/tests/test_image_home_access_db.py` keep all three in lockstep. A collection that merely links an image never widens its audience. See [`docs/category-visibility-and-programs.md`](docs/category-visibility-and-programs.md#collection-homes-epic-2091).
- **Always pass `user_group_ids` to the visibility helpers.** It is a required parameter (no default); omitting it = empty set = deny-all on the group dimension. Every student-scoped caller (`routers/categories.py`, `routers/images.py`) must pass `{g.id for g in user.groups}`.
- **Programs and groups are independent.** Group membership does not imply program membership; do not derive one from the other. See [`docs/groups.md`](docs/groups.md).
- **Collection/Board access levels are derived, not stored.** `access_levels.py` maps `visibility` + `hidden` to `access_level`; Private cannot be hidden, and private collections must be unfiled (DB CHECKs). Hidden Boards require `BoardViewerContext` filtering for non-owner students, not just the low-level authz helper. Keep migration `0051_access_levels` and legacy admin import on the shared conversion statements. See [`docs/collections.md`](docs/collections.md) and [`docs/markers-and-boards.md`](docs/markers-and-boards.md).
- **Hide authority is distinct from edit authority.** Only admins/instructors may set `hidden` to true or false (`null` is treated as unset); a hidden-only PATCH needs hide authority, not edit ownership. Hidden items lock scope for callers without hide authority. Restricted collections/Boards need a program/group target; deletion demotes emptied scope to Hidden. These validations are unflagged; `ACCESS_LEVELS_ENABLED` gates curator Private collection writes plus owners-only Private reads and the associated Marker rules. See [`docs/access-levels.md`](docs/access-levels.md).
- **Category edit authority is global; attach authority is scoped.** Any admin/instructor can edit any category, but instructors can only attach programs they belong to and groups they manage. Do not conflate edit with attach/visibility. See [`docs/groups.md`](docs/groups.md).
- **Group membership is role-enforced.** Members must be students, instructors must be instructors (422 on mismatch). A group's last instructor cannot be removed (409). A group attached to categories cannot be deleted (409). See [`docs/groups.md`](docs/groups.md).
- **Do not widen child category program/group access beyond ancestor restrictions.** `categoryUtils.ts` uses narrowing/intersection semantics — a child can never grant access an ancestor restricts. See [`docs/category-visibility-and-programs.md`](docs/category-visibility-and-programs.md).
- **Do not hand-edit the schema without an Alembic migration.** Alembic is the sole source of truth. See `backend/README.md` and [`docs/domain-model.md`](docs/domain-model.md).
- **`metadata_` (Python) is the DB column `metadata`.** Don't rename one without the other; misusing JSONB writes can silently destroy unrelated metadata fields (e.g. overwriting annotations when only updating measurement scale).
- **Do not assume image-level program restrictions exist.** Visibility is category/program/group based only (image-level program associations were deprecated in PR #385).
- **Private items are owners-only by default under `ACCESS_LEVELS_ENABLED`.** `can_view_collection` (`can_view_board` delegates to it) admits user owners or an admin explicitly using `admin_access=true` on that request. The `admin_access_opt_in` dependency rejects true with 404 while the flag is off and 403 for non-admins; false/omitted keeps default behavior. Program ownership never grants Private access. Thread the authorized boolean through shared viewer contexts, not per-endpoint Private filters. See [`docs/access-levels.md`](docs/access-levels.md).
- **Do not change drag-and-drop collision logic** without updating [`docs/drag-and-drop.md`](docs/drag-and-drop.md) and performing a human feel-test before merge.
- **Saved Marker pointers never confer access or prevent orphan deletion.** Use authoritative Board links (`is_pointer=false`) for Marker visibility, source attribution, and orphan detection. Pointer visibility must follow the original Marker so a saved reference cannot bypass exam hiding. See [`docs/markers-and-boards.md`](docs/markers-and-boards.md#per-user-favourites-and-saved-pointers-0054_marker_favourites-2065).

See the [agent feature map](docs/agent-feature-map.md) for where each feature
lives, and the [domain model](docs/domain-model.md) for schema details.

## Development Workflow

- Default PR loop (no need to be asked): after every push, wait for all applicable checks — including Devin Review and github-code-quality when configured — to finish. Fix valid findings (≤3 rounds), explain false positives, and resolve every thread. Report success or admin-merge only once all applicable checks pass and all threads are resolved. If checks still fail or threads stay open after three rounds, stop and summarize the blocker for the user instead of merging. An instruction to "admin-merge" never skips this wait.
- Create feature branches from `main`; open PRs for review; squash-merge.
- Update documentation for new features in the same PR — see the **Documentation & Skill Files** checklist above.
- Do issue/PR work in a git worktree, not the main checkout: `git fetch origin && git worktree add .worktrees/<name> -b <type>/<issue>-<slug> origin/main` (`.worktrees/` is gitignored).
- Keep the main checkout on a clean, up-to-date `main`; after the PR merges, `git worktree remove .worktrees/<name>` (`git worktree prune` clears stale registrations).
- If the session's configured workspace directory is missing or empty, locate the real checkout before running commands.
- Worktree tooling: the pre-commit hook runs the frontend `format:staged` script and fails without `frontend/node_modules` in the worktree — `npm ci` there, or `cp -al` the main checkout's `node_modules` (a symlink is enough for docs-only commits but breaks the Storybook vitest config). `poetry`/`npm` come from the nix shell (no `direnv allow` needed on the org snapshot, see Tooling above; or `nix-shell -p poetry --run "..."`). The hook also prints a non-blocking warning when staged in-app images (`frontend/public/`, `frontend/guide/images/`; 512 KiB budget) are oversized — compress rather than bypass it.
- Follow the [local-review skill](.agents/skills/local-review/SKILL.md) before handing a branch off for local review.
- Frontend unit tests: `npx vitest run --config vite.config.ts <files>` (the default vitest config is Storybook-only); `npm run build` is the type check.
- Backend formatting: the backend is not `ruff format`-ed — never run `ruff format` (it reflows unrelated lines even on single files); follow the surrounding style by hand.
- Stacked PRs: `ci.yaml` runs only for PRs targeting `main`, so a PR based on another branch gets no CI — run the suites locally, and retarget it to `main` before the base PR merges (merging the base with branch deletion auto-closes its children).
- This is a public repository: describe deployment generically ("deployment overlays") and keep flux-fleet repo paths and live configuration values out of its docs.
- Epics spanning releases ship trunk-based behind a chart-level runtime flag from their first PR (env var default off, enabled in the `latest` overlay, removed by the closing issue); the SPA reads flags from `GET /api/features`.
- Product and UI rulings that are not obvious from the code are recorded in [`docs/product-decisions.md`](docs/product-decisions.md); check it before proposing a change in those areas.

## CI/CD

- CI uses shared `bcit-tlu/.github` OCI build reusable workflow; `helm-lint` validates all four charts on every push and PR.
- `release-please` manages versioning via conventional commits (manifest mode, separate PRs per component); uses a GitHub App token (`RELEASE_PLEASE_APP_ID` / `RELEASE_PLEASE_APP_PRIVATE_KEY`) so PR pushes trigger CI — do NOT switch to `GITHUB_TOKEN` (its anti-recursion guard prevents CI from running on the PR).
- Component release types: `node` (frontend), `python` (backend, backup, restore-validation). Versions tracked in `.release-please-manifest.json` + `charts/*/Chart.yaml` annotations.
- Images → `ghcr.io/bcit-tlu/hriv/hriv-{frontend,backend,backup,restore-validation}`; charts → `oci://ghcr.io/bcit-tlu/hriv/charts`.
- `FORCE_JAVASCRIPT_ACTIONS_TO_NODE24: true` is set in all workflows.
- Trivy findings reach code scanning from the `main` oci-build and the weekly `security-rescan.yaml`; Dependabot (`.github/dependabot.yml`) opens weekly dependency PRs. See [`docs/security-scanning.md`](docs/security-scanning.md).
- Details: [`docs/RELEASE_AND_DEPLOY_FLOW.md`](docs/RELEASE_AND_DEPLOY_FLOW.md).

## Deployment

- Deployed to Kubernetes via Flux CD. See [Deployment](deploy/README.md) for the TLU target and the legacy LTC mapping.
- `latest` is staging; `stable` is production. The TLU target uses separate Talos clusters for these environments and OpenBao on Flatcar for secrets.
