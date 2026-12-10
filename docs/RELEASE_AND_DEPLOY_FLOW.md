# Release & Deploy Flow

How code gets from a merged PR on `main` to a running pod, for the three
deployable components (`frontend`, `backend`, `backup`). This is the contract
between this repo and your downstream FluxCD repository (for example, `bcit-tlu/flux-fleet`).

A fourth Release Please component, `synthetic-monitoring`, follows the same
image-release contract (RC images on `main`, `<component>-v<ver>` tags, digest
retag to `<ver>`/`latest`) but is **image-only — it has no Helm chart**, so its
`helm-publish.yaml` dispatch is skipped in `release-please.yaml` and it is
absent from the `helm-publish.yaml` and `ci.yaml` chart-publish loops.
Flux-fleet still deploys it, as a raw CronJob manifest rather than a chart:
`apps/base/hriv/synthetic-monitoring/`, with the stable overlay pinned to a
released semver (`synthetic-monitoring-pin.yaml`) that must be bumped when a
`synthetic-monitoring-vX.Y.Z` release ships. See
[synthetic-monitoring.md](synthetic-monitoring.md).

## At a glance

```
         PR title (Conventional Commits)
                    │
                    ▼
 ┌──────────── main push ────────────┐
 │                                   │
 │  ci.yaml  ──►  GHCR: image        │   helm-publish.yaml  (runs ONLY on release)
 │                  sha-<full>       │                │
 │                  <ver>-rc.<ts>.g<short>            │
 │             ──►  GHCR: chart      │                │
 │                  hriv-<component>-│                ▼
 │                  <ver>-rc.<ts>.   │       GHCR: hriv-<component>-<ver>.tgz
 │                  g<short>.tgz     │       (one release chart artifact
 │                                   │        per release)
 │  release-please.yaml ──► chore    │
 │    release PR (if feat:/fix:)     │
 │                                   │
 └───────────────────────────────────┘
                    │
          merge chore PR ──► GitHub Release ─► dispatches:
                    │                            - helm-publish.yaml
                    │                            - release-retag.yaml
                    ▼
          release-retag.yaml ──► image aliases:
                                   <ver>, latest
                                   (same OCI digest, no rebuild)
```

## Inputs, artifacts, triggers

| When                              | Inputs                           | Workflow                                                                                                                                                                | GHCR artifacts                                             |
| --------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| PR opened / synced against `main` | PR title                         | `pr-title-lint.yaml` (every author except `bcit-tlu-release-please[bot]`)                                                                                               | —                                                          |
| PR opened / synced against `main` | component path change            | `ci.yaml` builds but does **not** push                                                                                                                                  | —                                                          |
| Push to `main`                    | commits since last component tag | `ci.yaml` computes next `<ver>` from `git log` conventional-commit analysis (`feat:` → minor, `!:`/`BREAKING CHANGE:` → major, else patch), builds per-component images | image: `sha-<fullsha>` + `<ver>-rc.<ts>.g<short>`          |
| Push to `main`                    | component path change            | `ci.yaml` `helm-publish` job packages `charts/<component>` and pushes to OCI (cosign-signed)                                                                            | chart: `hriv-<component>:<ver>-rc.<ts>.g<short>`           |
| Push to `main`                    | commits since last component tag | `release-please.yaml` opens/updates one chore release PR per component whose path has a release-triggering commit                                                       | —                                                          |
| Merge of a release PR             |                                  | `release-please.yaml` cuts a GitHub Release with tag `<component>-v<ver>`, then `dispatch-publish` job workflow-dispatches the two release workflows below              | release created                                            |
| Release published (via dispatch)  | release tag                      | `release-retag.yaml` waits for the `sha-<fullsha>` image of the release commit, then aliases it                                                                         | image: `<ver>`, `latest` (retag — same digest, no rebuild) |
| Release published (via dispatch)  | release tag                      | `helm-publish.yaml` waits for the `<ver>` image alias(es) the chart pulls (backend: API + counting worker), then packages `charts/<component>/` and pushes to OCI       | chart: `hriv-<component>:<ver>.tgz`                        |

**Charts are published on every main push _and_ on release.** Main pushes
produce rc charts (`<ver>-rc.<ts>.g<short>`, cosign-signed); releases produce
the clean `<ver>` chart. Which one an environment follows is decided by the
OCIRepository semver filter on the flux-fleet side, described below.

`ci.yaml` uses path filters to run each component's quality gate only when its
source or directly coupled build configuration changes. Workflow changes run
all component gates; `helm-lint` remains a required, unconditional check.
GitHub does **not** treat a path-filter-skipped job as a satisfied required
check, so the `main-protection` ruleset requires the always-running `ci`
aggregate job (success when every component gate is `success` or `skipped`)
rather than the per-component jobs. A skipped component gate also skips the
corresponding reusable OCI build.

### Initial restore-validation release

`restore-validation` intentionally remains at `0.0.0` until its first release; there is no version bump in feature PRs. Manifest mode plus `bump-minor-pre-major: true` means a conventional `feat:` commit affecting that component produces the intended first release proposal `0.1.0` (and tag `restore-validation-v0.1.0`). A repository test locks the manifest seed, Python release type, and pre-major minor-bump setting together.

## Tag and version formats

| Thing                      | Format                                                 | Example                                              | Notes                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Image rc tag               | `<ver>-rc.<14-digit UTC ts>.g<7-char sha>`             | `1.1.18-rc.20260414194220.gb286051`                  | Valid SemVer prerelease. Timestamp gives chronological ordering; `g<sha>` marks the build commit.                                                                                                                                                                                                                                                            |
| Image release tag          | `<ver>`, `latest`                                      | `1.1.18`, `latest`                                   | Produced by digest-retag, not rebuild.                                                                                                                                                                                                                                                                                                                       |
| Image immutable pointer    | `sha-<40-char sha>`                                    | `sha-b286051...`                                     | Always published; survives across every retag.                                                                                                                                                                                                                                                                                                               |
| PR preview image (fe/be)   | `sha-<PR head sha>`, `pr-<number>`                     | `sha-9f1c2e3...`, `pr-1702`                          | Same-repo PRs only (`push_pr_images` on the shared oci-build). Built from the PR **head** commit, unsigned, never rc-tagged. `sha-<head>` is what a flux-fleet-v2 preview (`preview` label → `hriv-pr<N>.latest.tlu.bcit.ca`) pins; `pr-<N>` is a moving alias. Deleted by `pr-image-cleanup.yaml` when the PR closes (never retained as release artifacts). |
| Git release tag            | `<component>-v<ver>`                                   | `frontend-v1.1.18`                                   | Cut by release-please.                                                                                                                                                                                                                                                                                                                                       |
| Chart artifact (rc)        | `...charts/hriv-<component>:<ver>-rc.<ts>.g<short>`    | `...hriv-frontend:1.1.18-rc.20260414194220.gb286051` | OCI chart pushed by `ci.yaml` on each main push that changed the component (cosign-signed).                                                                                                                                                                                                                                                                  |
| Chart artifact (release)   | `ghcr.io/<owner>/<repo>/charts/hriv-<component>:<ver>` | `...charts/hriv-frontend:1.1.18`                     | OCI chart pushed by `helm-publish.yaml` on release.                                                                                                                                                                                                                                                                                                          |
| Display version (rendered) | `<ver>-rc.<short>` _or_ `<ver>`                        | `1.1.18-rc.gb286051` / `1.1.18`                      | Helm chart's `displayVersion` helper strips the timestamp from the image tag at deploy time. See `charts/<component>/templates/_helpers.tpl`.                                                                                                                                                                                                                |

## Title → release-please

Release-please reads PR titles on `main` and uses them as the sole input
for whether to open a release PR and what version bump to apply. A title
that doesn't parse as a Conventional Commit is silently dropped (workflow
still exits 0, no release PR opens). `pr-title-lint` enforces the format
at the merge boundary for human PRs.

Full title rules and rationale: [.github/CONTRIBUTING.md](../.github/CONTRIBUTING.md#pr-titles-must-be-conventional-commits).

## Downstream deployment overlays

See [Deployment](../deploy/README.md#flux-gitops) for the 2026 TLU target and
the legacy LTC mapping. The artifact contract uses shared base objects for
both environment overlays: one `OCIRepository` per component
pointing at `oci://ghcr.io/bcit-tlu/hriv/charts/hriv-<component>`, and a
`HelmRelease` whose `chartRef` points at that OCIRepository. For the three
chart-deployed components the templates use `.Values.image.tag | default
.Chart.AppVersion`, and the overlays set no `image.tag`, so chart and image
move together — there is no `ImagePolicy`, `ImageUpdateAutomation`, or
`image.tag` patch. (`restore-validation` is the exception: its chart runs
digest-pinned images from its own overlay values, so its chart can advance
without its images changing.)

### `latest` (staging)

```
GitHub webhook (push + package) ──► Flux Receiver
                                          │  package/published fires seconds
                                          ▼  after `helm push`
OCIRepository            semver ">= 0.0.x-0", semverFilter "^.*-rc.*$"
  url ghcr.io/…/charts/hriv-frontend      (patched by the latest overlay)
                │
                ▼  source-controller pulls the new rc chart
HelmRelease
  chartRef → OCIRepository
  appVersion = image tag ⇒ rc chart + rc image roll out together
```

**Net effect:** every main push ⇒ a new rc chart rolls out to `latest`
seconds after the CI `helm-publish` job finishes — chart and image together.

### `stable` (production)

Same objects, but the base `semver: ">= 0.0.x"` admits only clean release
versions, so `stable` tracks the most recently released chart (and its
matching image) and moves only on release.

### Triggering: webhook vs polling

A GitHub webhook on this repo targets the Flux receiver for each environment.
Check the downstream configuration for the receiver endpoints. The Flux
`Receiver` authorises `push` and `package` events.
The `package`/`published` event for the chart package arrives
seconds after `helm push` and makes source-controller pull the new chart
immediately. The `push` event also reaches the receiver but lands several
minutes before the chart exists, so it is effectively a no-op for chart
rollout. `OCIRepository.spec.interval: 48h` remains as a catch-all for
missed deliveries — it is not the rollout path.

## Consequences worth knowing

- **Chart edits on `main` reach `latest` via the rc chart — when a chart is
  published.** `ci.yaml` only runs a component's build (and therefore
  `helm-publish`) when its path filter matches: `frontend` watches
  `frontend/**` and `charts/frontend/files/**`, `backend` watches
  `backend/**` only, while `backup` and `restore-validation` watch their
  whole `charts/<component>/**`. So a PR touching only
  `charts/frontend/templates/` or `charts/backend/**` publishes no rc chart
  on its own; the template change ships with the next source change to that
  component (or a release). `stable`'s semver filter only admits clean
  `<ver>` charts, so every chart change reaches production when the
  component is next released.
- **Long-running features ship dark behind a chart flag, not on a branch.**
  Markers and Boards similarly use `markers.enabled` →
  `MARKERS_ENABLED` (default false); see
  [Markers and Boards](markers-and-boards.md).
  Unified access levels use `accessLevels.enabled` → `ACCESS_LEVELS_ENABLED`
  (backend/Helm default false; Compose default true), exposed as `access_levels`
  by `/api/features` and mapped to SPA `accessLevels`. It gates curator Private
  collection writes, owners-only Private collection/Board reads (admins
  included), Private user-owner guards and the associated Marker read/drawer
  rules. Flag-off keeps legacy non-student reads; hide/scope/level validation
  remains unflagged. It also enables the per-request admin opt-in
  `admin_access=true` for Private access (true: 403 non-admin, 404 flag-off;
  false/omitted: no elevation), not a global bypass or separate chart value.
  See [Access levels](access-levels.md) before changing rollout values.
  The image recycle-bin scaffold uses `recycleBin.enabled` →
  `RECYCLE_BIN_ENABLED` on the API and worker (backend/Helm default false;
  the local Compose API defaults to true). It reports `recycle_bin` via
  `/api/features`. Since #2106, ordinary reads and writes treat binned
  images as missing even with the flag off. Since #2107 the flag enables
  image soft deletion and the [admin bin API](recycle-bin.md).
  Work that spans more than one release (e.g. the collections epic,
  `collections.enabled` → `COLLECTIONS_ENABLED`, see
  [collections.md](collections.md)) merges to `main` in small PRs behind a
  chart value that defaults off, is switched on in the `latest` overlay,
  and is removed by the epic's closing issue. This keeps `fix:`/`feat:`
  bumps and `stable` re-pins flowing for unrelated work; release branches
  are reserved for genuine emergencies.
- **Retag promotion preserves image identity.** `release-retag.yaml`
  does not rebuild on release; it creates a new OCI tag pointing at the
  _same manifest_ as the `sha-<fullsha>` built on `main`. So the binary
  a `stable` pod runs is bit-identical to the rc built on `main` for
  that commit — only the displayed version string differs, because
  `APP_VERSION`/`VITE_APP_VERSION` are runtime-injected by Helm, not
  baked into the image (see `charts/<component>/templates/_helpers.tpl`
  `displayVersion` helper).
- **`images.backupChild` in flux-fleet is a manual pin.** The
  restore-validation select/restore child Jobs run a digest-pinned
  `hriv-backup` image from the env overlay values
  (`apps/overlays/*/hriv-restore-validation/values-*.yaml`), not the tag
  the backup Deployment runs. When a `backup` release changes the
  published marker/state/manifest documents, bump `images.backupChild`
  in both overlays to a reviewed released digest in the same rollout —
  otherwise `validation-select` rejects new backups with
  `COMPONENT_INCOHERENT`. Newer readers accept older documents, so
  bumping forward is safe.
- **`sourceProfile.expectedMigrationVersion` is a fallback, not a per-release
  pin.** `validate-database` compares the restored Alembic head against
  `database_recovery.migration_version` from the selected recovery-set
  manifest (recorded by `backup` >= the release that shipped #1637) and
  only falls back to the overlay value for manifests captured before that
  field existed. A backend release that ships a migration therefore needs
  no restore-validation overlay change; the value can stay as last
  reviewed. Bump `images.backupChild` and `images.orchestrator` together
  when adopting this behaviour, because the orchestrator rejects a
  `validation-select` payload with fields it does not know.
- **`pr-title-lint` skips only release-please's PRs.** Its `lint` job is a
  required check. release-please's PRs (author
  `bcit-tlu-release-please[bot]`) skip it, which dates from when the
  workflow used `pull_request_target` and their runs were held under "1
  workflow awaiting approval". Every other author — including app-authored
  PRs such as Devin's — is linted; skipping all `Bot` authors left their
  required `lint` check permanently unsatisfied.
- **`pr-title-lint` runs on `pull_request` with a read-only token.** GitHub
  blocks `pull_request_target` on public repositories by default
  ([policy](https://gh.io/securely-using-pull_request_target)), so the
  workflow must not move back to it. Because the token cannot comment, a
  failing title or a scope/changed-files mismatch is reported in the run's
  job summary and as an annotation, not as a PR comment. On
  `pull_request` the workflow file comes from the PR branch, so changes to
  it are reviewed like any other code.
- **rc versions and release PRs can disagree before 1.0.** `ci.yaml`'s
  version step (from the shared `oci-build` workflow) always treats
  `!:`/`BREAKING CHANGE:` as a major bump, while release-please applies
  `bump-minor-pre-major: true` and makes it a minor bump for a `0.x`
  component. A breaking change to a component still below 1.0 (today
  `backup` and `restore-validation`) therefore stamps rc images with a
  higher version than its release PR proposes. Example: the `refactor!:`
  inuksuk → marker rename (#1941) deployed `1.0.0-rc.*` frontend and
  backend images to `latest` while release-please proposed 0.70.0 and
  0.71.0. Releasing those lower versions would leave the `1.0.0-rc.*`
  builds as the highest semver, so `latest` would stop picking up new rc
  charts. The upstream fix is tracked in
  [bcit-tlu/.github#33](https://github.com/bcit-tlu/.github/issues/33);
  until it lands, align the release with `release-as` (next bullet).
- **`release-as` is a one-shot override, not a pinning mechanism.** If
  you use it to unstick release-please, remove it once the manifest
  catches up — the staleness guard in `release-please.yaml` will fail
  the next main-push workflow until you do. The full sequence, as used
  for the 1.0.0 release:
  1. Add `"release-as": "<X.Y.Z>"` to the component's entry in
     `release-please-config.json`, using the rc's base version without
     `-rc.*` (e.g. `1.0.0` for `1.0.0-rc.<ts>.g<short>`; the release
     workflows only accept `X.Y.Z` tags), and merge it (#1947);
     release-please retitles the open release PR to that version.
  2. Merge the release PR (#1902 backend, #1907 frontend), so
     `.release-please-manifest.json` reaches that version.
  3. Remove the `release-as` entry in a follow-up PR (#1954) and check
     that the next main-push `release-please` run passes.

## Where to look when something breaks

| Symptom                                                                 | First place to look                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| No release PR opened after merging a `feat:`/`fix:`                     | release-please logs on the main-push workflow; check that the component path was touched                                                                                                                                                                                             |
| `release-please` workflow failing with "Stale `release-as`"             | `release-please-config.json` — remove the `release-as` field for the named package                                                                                                                                                                                                   |
| Release PR proposes a version below the rc already on `latest`          | pre-1.0 breaking change; see "rc versions and release PRs can disagree before 1.0" above and pin the release with `release-as`                                                                                                                                                       |
| `latest` env not picking up a new main push                             | GitHub repo Settings → Webhooks → Recent Deliveries (`package`/`published` for `hriv/charts/hriv-<component>` should be HTTP 200); `kubectl -n hriv get ocirepository` revision vs GHCR; notification-controller logs; fallback `flux reconcile source oci hriv-<component> -n hriv` |
| `stable` env running stale chart logic                                  | no release has been cut since the chart edit; cut one                                                                                                                                                                                                                                |
| Image retag didn't happen after release                                 | `release-retag.yaml` run for the release; it waits up to 30 min for the rc image, then times out                                                                                                                                                                                     |
| Chart artifact missing for a release                                    | `helm-publish.yaml` run for the release tag; parse step rejects malformed tags                                                                                                                                                                                                       |
| `validation-select` fails `COMPONENT_INCOHERENT` after a backup release | flux-fleet `images.backupChild` pin — likely older than the deployed backup writer; bump both overlays                                                                                                                                                                               |

## Image build commits and synthetic staging alias (#2035)

CI passes `BUILD_COMMIT_SHA` into frontend and synthetic-monitoring images.
Frontend uses the same-repository PR head SHA for PR builds and `github.sha`
otherwise; synthetic uses `github.sha`. The frontend nginx `/version` response
exposes it as `X-HRIV-Commit-SHA`; the synthetic recorder sends that header with
result ingestion. These identify image builds independently of runtime versions.
Backend `env.FRONTEND_VERSION_URL` can use the internal frontend `/version`
endpoint to populate frontend build metrics; see
[observability conventions](observability-conventions.md#component-build-identity-2035).

On main pushes, `alias-synthetic-monitoring` runs after
`build-synthetic-monitoring` only when that build reports a change. It promotes
the existing `sha-<fullsha>` manifest to `main` in the synthetic-monitoring image
repository, without rebuilding. This staging alias is separate from semver
release retagging; synthetic-monitoring still has no Helm chart.

## Counting worker image (#1666)

`hriv-counting-worker` is built by the same `oci-build` reusable
workflow from the `counting-worker` Dockerfile target, tagged with the
**backend** release train (`tag_prefix: backend-v`). Because each
oci-build stamps its own RC timestamp, CI's `alias-counting-worker` job
(main pushes only) re-tags the built `sha-<sha>` image as the backend
`rc_version` so the chart's default `image.tag` reference always
resolves. `release-retag.yaml` includes a `backend → hriv-counting-worker`
matrix entry so semver releases alias it the same way as the API image.
