# Deployment

## Flux GitOps

Flux deployment manifests for HRIV live in the downstream deployment overlays,
which are the source of truth for running configuration and rollout status.

**2026 TLU target:** The main TLU domain routes through Flatcar HAProxy
gateways to separate Talos clusters for `latest` (staging) and `stable`
(production). The target secrets service is OpenBao on Flatcar.

The LTC cluster03 (`latest`) and cluster04 (`stable`) mappings and the LTC
Vault service belong to the legacy deployment, not the TLU target. Check the
deployment overlays to confirm which environment is active before operating it.

Rollout is triggered by this repo's GitHub webhook (`package` event on chart
publish) reaching the Flux receivers — see
[`docs/RELEASE_AND_DEPLOY_FLOW.md`](../docs/RELEASE_AND_DEPLOY_FLOW.md).

## Helm Charts

Helm charts for hriv's components remain in this repository under `charts/`:

- `charts/frontend/` — Frontend (React SPA + nginx)
- `charts/backend/` — Backend (FastAPI + tile sidecar)
- `charts/backup/` — Backup service

Charts are automatically packaged and published as OCI artifacts to `oci://ghcr.io/bcit-tlu/hriv/charts` by the CI pipeline on every push to `main` and on release tags.

## Production backup and disaster recovery

See [`docs/backup-and-disaster-recovery.md`](../docs/backup-and-disaster-recovery.md)
for the full production backup and DR strategy, including:

- Data classification (authoritative vs derived)
- Longhorn volume layout and snapshot policies
- Restore order and decision points (DB → source images → tiles)
- Tile rebuild vs Longhorn restore guidance
- Full disaster recovery runbook
- RTO/RPO expectations and known risks

## Production observability operations

See [`docs/observability-operations.md`](../docs/observability-operations.md)
for the alert catalogue, notification-routing expectations, validation drills,
load-test evidence format, and operational readiness checklist.

See [`docs/observability-runbooks.md`](../docs/observability-runbooks.md) for
the alert-target runbooks that Flux-side alert annotations should link to.

## Production Storage Split

For Kubernetes deployments that need different backup/retention behavior for
authoritative uploads versus generated tiles, the backend and backup charts can
mount separate PVCs for:

- source images and shared `/data` state
- generated tiles at `/data/tiles`

The backend chart keeps the source-images PVC mounted at `/data` so existing
contracts continue to work:

- `SOURCE_IMAGES_DIR=/data/source_images`
- `TILES_DIR=/data/tiles`
- maintenance flag at `/data/.maintenance`
- admin task artifacts under `/data/admin_tasks`

This means the source-images PVC also carries a small amount of shared
operational state at the volume root. The tiles PVC remains isolated and can be
backed up independently.

For Longhorn-backed clusters, see
[`docs/longhorn-storage-classes.md`](../docs/longhorn-storage-classes.md) for
the recommended StorageClass per volume and ready-to-apply example manifests in
[`deploy/longhorn-storageclasses.yaml`](longhorn-storageclasses.yaml). The bcit-tlu
fleet already manages `longhorn-source-images-rwx` and `longhorn-tiles-rwx`
through Flux; the examples cover clusters without equivalent classes.

For an already-running pre-production system, the intended cutover is:

1. Scale the backend/worker/backup pods down.
2. Provision a new tiles PVC and a source-images PVC.
3. Copy `/data/source_images` into the source-images PVC and `/data/tiles` into
   the tiles PVC using a temporary migration pod.
4. Update Helm values to point at the new claims.
5. Start the workloads and verify upload/viewer flows before removing the old
   volume.

## Upgrade Notes

This chart change is not an in-place PVC rename. Existing deployments that used
the old single-PVC layout should plan a manual migration:

- backend chart overrides using `persistence.storageClass`, `persistence.size`,
  or `persistence.accessModes` must be moved to `persistence.sourceImages.*`
- backup chart overrides using `persistence.data.*` must be moved to
  `persistence.sourceImages.*` plus `persistence.tiles.*`
- the old backend PVC named `{fullname}-data` is not deleted or migrated
  automatically by Helm

Until the Flux overlays are updated, old flat-key overrides may not express the
intended split-PVC configuration.

## Counting worker (#1661/#1666)

To enable object counting in `latest`: set
`countingWorker.enabled: true` in the hriv-backend overlay, and point
`countingWorker.networkPolicy.{redis,otel}` peers at the in-cluster
Redis and OTel collector. KEDA on `arq:counting` is the preferred
autoscaler when available.
