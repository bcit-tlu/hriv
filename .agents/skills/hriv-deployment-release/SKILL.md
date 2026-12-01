---
name: hriv-deployment-release
description: Work on HRIV Dockerfiles, docker-compose, Helm charts, Kubernetes deployment values, Flux/Vault/CNPG configuration, backup service deployment, observability, CI workflows, release-please, changelogs, and deployment documentation. Use when changing charts, deploy docs, .github workflows, Docker images, backup infrastructure, release flow, or operational configuration.
---

# HRIV Deployment And Release

Use this skill for infrastructure, deployment, release, backup, CI, and
operational documentation changes.

## Start Here

1. Read `references/deployment-release-map.md`.
2. Read `../../../docs/RELEASE_AND_DEPLOY_FLOW.md` for release and deployment
   behavior.
3. Read `../../../docs/observability-conventions.md` for tracing/logging/metrics
   conventions.
4. Read `../../../docs/observability-operations.md` when the change affects
   alerting, runbooks, or operator validation.
5. Read `../../../docs/restore-validation.md` before changing restore-validation charts,
   Flux/Vault/CNPG wiring, RBAC, fixed proxy NetworkPolicies, weekly/manual scheduling, sole-retained cleanup, or
   the one native alert. The simplified contract excludes exporter metrics, dashboards, autonomous reapers, and #1252. Keep it a separate component and namespace; never grant Kubernetes API access to the
   hardened backup Deployment.
6. Use `$testing-backup-service` for backup service verification.
7. Use `$hriv-admin-operations` when deployment changes affect admin import,
   export, or background task operations.

## Operational Rules

- Release Please uses manifest mode with separate frontend, backend, backup,
  restore-validation, and synthetic-monitoring components; do not switch it to
  `GITHUB_TOKEN`.
- The restore-validation seed remains `0.0.0`; with
  `bump-minor-pre-major: true`, its first conventional `feat:` release is
  `0.1.0`.
- Keep `.release-please-manifest.json`, component changelogs, and chart
  `# x-release-please-version` annotations consistent when release tooling
  changes.
- CI uses shared `bcit-tlu/.github` OCI build reusable workflow and Node 24
  JavaScript actions.
- Helm changes must preserve Vault Secrets Operator, CNPG, image repository, and
  chart publishing assumptions documented in AGENTS and deploy docs.
- Backup and DB tooling must keep PostgreSQL client/server major versions
  compatible.
- Restore-validation runtime ConfigMaps are immutable payload identities. Bump the controller,
  profile, policy, and child-template names and every mount/reference atomically; never rename the
  fixed state ConfigMap or Lease, and leave superseded immutable objects for operator cleanup.
- The weekly restore-validation Job keeps native CronJob history and no TTL. Standalone on-demand
  and manual-cleanup Jobs use the seven-day native TTL evidence window; preserve/download evidence
  before expiry or explicitly delete only after review. This TTL is not an application reaper.
- Keep restore-validation observability to the single kube-state-metrics-only
  `HRIVCoreRestoreValidationUnhealthy` PrometheusRule alert. Compare retained failure and success
  chronology within each weekly/on-demand/cleanup trigger family so recovery clears stale failures.
  Weekly Job success requires full core validation and confirmed cleanup; on-demand success must not
  affect weekly failure or overdue detection.

## Validation

For chart changes:

```bash
for chart in charts/*/; do helm lint "$chart"; done
for chart in charts/*/; do helm template test "$chart" | kubeconform -strict -summary -schema-location default -ignore-missing-schemas; done
bash scripts/test-helm-chart-regressions.sh
# Tiles sidecar nginx auth boundary — needs docker; run when touching
# charts/backend/templates/configmap-nginx-tiles.yaml:
bash scripts/test-tiles-nginx-runtime.sh
```

For backup changes, use `$testing-backup-service`.

## Image build identity (#2035)

For build identity (#2035), preserve `BUILD_COMMIT_SHA` in frontend and
synthetic images and the `X-HRIV-Commit-SHA` transport: response header on
frontend `/version`, request header on synthetic result ingestion. Configure
backend `env.FRONTEND_VERSION_URL` only with the intended internal frontend
endpoint; unavailable/invalid metadata must retain fallback build information.
Check `hriv_build_info` frontend/synthetic commit labels against their image
builds, not a runtime version tag. Main-only `alias-synthetic-monitoring` promotes
a changed synthetic build's SHA manifest to `main`; it does not publish a chart.

## Counting worker (#1666)

`hriv-counting-worker` is a separate backend-derived image (Dockerfile
target `counting-worker`, CPU torch + baked InstanSeg model). It shares
the backend release tag; CI job `alias-counting-worker` creates the
`<backend-rc>` tag on main so `charts/backend`'s default image.tag works.
Chart values live under `counting.*` / `countingWorker.*`.
