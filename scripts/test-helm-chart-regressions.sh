#!/usr/bin/env bash

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

assert_contains() {
  local haystack="$1"
  local needle="$2"
  local message="$3"
  if ! grep -Fq -- "$needle" <<<"$haystack"; then
    fail "$message"
  fi
}

assert_not_contains() {
  local haystack="$1"
  local needle="$2"
  local message="$3"
  if grep -Fq -- "$needle" <<<"$haystack"; then
    fail "$message"
  fi
}

assert_occurrences() {
  local haystack="$1"
  local needle="$2"
  local expected="$3"
  local message="$4"
  local actual
  actual="$(grep -Fc -- "$needle" <<<"$haystack")"
  if [[ "$actual" -ne "$expected" ]]; then
    fail "$message (expected $expected, found $actual)"
  fi
}

extract_yaml_doc() {
  local manifest="$1"
  local kind="$2"
  local name="$3"
  awk -v kind="$kind" -v name="$name" '
    BEGIN { RS="---"; ORS="" }
    $0 ~ ("kind: " kind) && $0 ~ ("name: " name) { print; exit }
  ' <<<"$manifest"
}

extract_top_level_yaml_doc() {
  local manifest="$1"
  local kind="$2"
  local name="$3"
  awk -v kind="$kind" -v name="$name" '
    BEGIN { RS="---"; ORS="" }
    $0 ~ ("(^|\n)kind: " kind "\n") && $0 ~ ("(^|\n)  name: " name "\n") { print; exit }
  ' <<<"$manifest"
}

extract_kind_name() {
  local manifest="$1"
  local kind="$2"
  awk -v kind="$kind" '
    $0 == "kind: " kind { found=1; next }
    found && /^  name: / { print $2; exit }
  ' <<<"$manifest"
}

backend_legacy_manifest="$(helm template test charts/backend \
  --set persistence.enabled=true \
  --set persistence.accessModes[0]=ReadWriteMany \
  --set tiles.enabled=true \
  --set redis.enabled=true \
  --set redis.worker.enabled=true)"

backend_legacy_tiles_pvc="$(extract_yaml_doc "$backend_legacy_manifest" "PersistentVolumeClaim" "test-hriv-backend-tiles")"
assert_contains "$backend_legacy_tiles_pvc" "- ReadWriteMany" \
  "legacy persistence.accessModes should still apply to the backend tiles PVC when tiles.accessModes stays at its default"

backend_explicit_tiles_manifest="$(helm template test charts/backend \
  --set persistence.enabled=true \
  --set persistence.accessModes[0]=ReadWriteOnce \
  --set persistence.tiles.accessModes[0]=ReadWriteMany)"

backend_explicit_tiles_pvc="$(extract_yaml_doc "$backend_explicit_tiles_manifest" "PersistentVolumeClaim" "test-hriv-backend-tiles")"
assert_contains "$backend_explicit_tiles_pvc" "- ReadWriteMany" \
  "explicit persistence.tiles.accessModes should not be overridden by the legacy flat accessModes fallback"
assert_not_contains "$backend_explicit_tiles_pvc" "- ReadWriteOnce" \
  "backend tiles PVC should not fall back to the legacy flat accessModes when an explicit split-PVC tiles access mode is set"

backend_tiles_configmap="$(extract_yaml_doc "$backend_legacy_manifest" "ConfigMap" "test-hriv-backend-nginx-tiles")"
assert_contains "$backend_tiles_configmap" 'proxy_cache_key "$tile_auth_token:$tile_image_id:$tile_path_class"' \
  "tiles auth verdict cache key must include the thumb-vs-tiles path class so a thumbnail verdict is never replayed for tile paths (#1609)"
assert_contains "$backend_tiles_configmap" 'map $uri $tile_path_class_from_uri' \
  "tiles config should classify requests into thumb vs tiles cache classes"

backup_legacy_manifest="$(helm template test charts/backup \
  --set persistence.data.enabled=true \
  --set persistence.data.existingClaim=hriv-backend-data)"

assert_contains "$backup_legacy_manifest" "claimName: hriv-backend-data" \
  "backup chart should still mount the shared legacy data PVC during upgrade"
assert_not_contains "$backup_legacy_manifest" "mountPath: /data/tiles" \
  "backup chart should not render a separate tiles mount when only the legacy shared data claim is configured"
assert_not_contains "$backup_legacy_manifest" "claimName: test-hriv-backup-tiles" \
  "backup chart should not create a separate tiles PVC when only the legacy shared data claim is configured"

backup_explicit_tiles_manifest="$(helm template test charts/backup \
  --set persistence.data.enabled=true \
  --set persistence.data.existingClaim=hriv-backend-data \
  --set persistence.tiles.existingClaim=hriv-backend-tiles \
  --set env.BACKUP_MODE=development)"

assert_contains "$backup_explicit_tiles_manifest" "mountPath: /data/tiles" \
  "backup chart should keep the tiles mount when an explicit split-PVC tiles claim is provided"
assert_contains "$backup_explicit_tiles_manifest" "claimName: hriv-backend-tiles" \
  "backup chart should keep the explicit split-PVC tiles claim when provided alongside the legacy shared data claim"

backup_no_volumes_manifest="$(helm template test charts/backup \
  --set onDemandBackup.enabled=false \
  --set persistence.sourceImages.enabled=false \
  --set persistence.tiles.enabled=false \
  --set persistence.backups.enabled=false)"

assert_contains "$backup_no_volumes_manifest" "mountPath: /tmp" \
  "backup deployment should retain its writable /tmp mount when every data volume is disabled"
assert_contains "$backup_no_volumes_manifest" "emptyDir:" \
  "backup deployment should retain its /tmp emptyDir when every data volume is disabled"
assert_not_contains "$backup_no_volumes_manifest" "persistentVolumeClaim:" \
  "backup deployment should omit PVC volumes when every backup chart data volume is disabled"

backup_default_manifest="$(helm template test charts/backup)"
backup_deployment="$(extract_yaml_doc "$backup_default_manifest" "Deployment" "test-hriv-backup")"
backup_on_demand_cronjob="$(extract_yaml_doc "$backup_default_manifest" "CronJob" "test-hriv-backup-on-demand")"
backup_long_name_a_manifest="$(helm template test charts/backup \
  --set fullnameOverride=abcdefghijklmnopqrstuvwxyz-abcdefghijklmnopqrstuvwxyza)"
backup_long_name_b_manifest="$(helm template test charts/backup \
  --set fullnameOverride=abcdefghijklmnopqrstuvwxyz-abcdefghijklmnopqrstuvwxyzb)"
backup_long_name_a="$(extract_kind_name "$backup_long_name_a_manifest" "CronJob")"
backup_long_name_b="$(extract_kind_name "$backup_long_name_b_manifest" "CronJob")"
[[ ${#backup_long_name_a} -le 52 && "$backup_long_name_a" == *-on-demand ]] || \
  fail "on-demand CronJob A should retain its suffix within the 52-character limit"
[[ ${#backup_long_name_b} -le 52 && "$backup_long_name_b" == *-on-demand ]] || \
  fail "on-demand CronJob B should retain its suffix within the 52-character limit"
[[ "$backup_long_name_a" != "$backup_long_name_b" ]] || \
  fail "distinct long fullnames with a shared prefix should produce distinct on-demand CronJob names"

backup_vault_manifest="$(helm template test charts/backup \
  --set vault.enabled=true \
  --set env.AZURE_STORAGE_CONTAINER=hrivbackup)"
backup_existing_secret_manifest="$(helm template test charts/backup \
  --set azureSecretName=hriv-backup-azure-existing \
  --set env.AZURE_STORAGE_CONTAINER=hrivbackup)"
backup_existing_secret_deployment="$(extract_yaml_doc \
  "$backup_existing_secret_manifest" "Deployment" "test-hriv-backup")"
backup_vault_deployment="$(extract_yaml_doc \
  "$backup_vault_manifest" "Deployment" "test-hriv-backup")"
backup_existing_secret_on_demand="$(extract_yaml_doc \
  "$backup_existing_secret_manifest" "CronJob" "test-hriv-backup-on-demand")"
backup_vault_on_demand="$(extract_yaml_doc \
  "$backup_vault_manifest" "CronJob" "test-hriv-backup-on-demand")"

assert_contains "$backup_on_demand_cronjob" "schedule: \"0 0 31 2 *\"" \
  "on-demand CronJob should use the inert default schedule"
assert_contains "$backup_on_demand_cronjob" "suspend: true" \
  "on-demand CronJob must remain suspended"
assert_contains "$backup_on_demand_cronjob" "concurrencyPolicy: Forbid" \
  "on-demand CronJob should reject controller-level overlap"
assert_contains "$backup_on_demand_cronjob" 'args: ["backup"]' \
  "on-demand CronJob should invoke the one-shot backup command"
assert_contains "$backup_on_demand_cronjob" "restartPolicy: Never" \
  "on-demand Job pods must not restart"
assert_contains "$backup_on_demand_cronjob" "backoffLimit: 0" \
  "on-demand Jobs must not retry overlap rejection"
assert_contains "$backup_on_demand_cronjob" "activeDeadlineSeconds: 21600" \
  "on-demand Jobs should default to a six-hour deadline"
assert_not_contains "$backup_on_demand_cronjob" "ttlSecondsAfterFinished" \
  "on-demand Jobs should remain inspectable until manually deleted"
assert_contains "$backup_on_demand_cronjob" "claimName: test-hriv-backup-source-images" \
  "on-demand Jobs should mount the same source-images PVC as the Deployment"
assert_contains "$backup_on_demand_cronjob" "claimName: test-hriv-backup-backups" \
  "on-demand Jobs should mount the shared lock and state PVC"
assert_contains "$backup_on_demand_cronjob" "mountPath: /tmp" \
  "on-demand Jobs should retain the writable tmp mount"
assert_contains "$backup_on_demand_cronjob" "emptyDir:" \
  "on-demand Jobs should use the same tmp emptyDir"
assert_contains "$backup_on_demand_cronjob" "ephemeral-storage:" \
  "on-demand Jobs should use the same resource requests and limits"
assert_contains "$backup_on_demand_cronjob" "app.kubernetes.io/name: hriv-backup-on-demand" \
  "on-demand Job pods should not match the backup Deployment selector"
assert_contains "$backup_on_demand_cronjob" "automountServiceAccountToken: false" \
  "on-demand Jobs should use the Deployment automount setting"
assert_contains "$backup_on_demand_cronjob" "runAsUser: 10001" \
  "on-demand Jobs should use the Deployment pod security context"
assert_contains "$backup_on_demand_cronjob" "readOnlyRootFilesystem: true" \
  "on-demand Jobs should use the Deployment container security context"
assert_contains "$backup_on_demand_cronjob" "name: DATABASE_URL" \
  "on-demand Jobs should use the production PostgreSQL Secret reference"
assert_contains "$backup_on_demand_cronjob" 'value: "0 10 * * *"' \
  "on-demand Jobs should inherit the unchanged internal scheduler environment"
assert_contains "$backup_deployment" 'args: ["cron"]' \
  "long-running backup Deployment should remain the internal cron scheduler"
assert_contains "$backup_deployment" 'value: "0 10 * * *"' \
  "long-running backup Deployment should retain the 10:00 UTC schedule"

backup_disabled_on_demand_manifest="$(helm template test charts/backup \
  --set onDemandBackup.enabled=false)"
assert_not_contains "$backup_disabled_on_demand_manifest" "test-hriv-backup-on-demand" \
  "disabled on-demand backup should omit the CronJob"

if backup_missing_shared_pvc_output="$(helm template test charts/backup \
  --set persistence.backups.enabled=false 2>&1)"; then
  fail "expected enabled on-demand backup without the shared backup PVC to be rejected"
fi
assert_contains "$backup_missing_shared_pvc_output" "onDemandBackup.enabled=true requires persistence.backups.enabled=true" \
  "backup chart should explain the shared lock and state PVC requirement"

assert_not_contains "$backup_on_demand_cronjob" "AZURE_STORAGE_CONNECTION_STRING" \
  "local-PVC-only on-demand Jobs should not reference an Azure Secret"
assert_contains "$backup_existing_secret_on_demand" "name: hriv-backup-azure-existing" \
  "Azure on-demand Jobs should reference the explicitly selected external Secret"
assert_contains "$backup_existing_secret_on_demand" "key: AZURE_STORAGE_CONNECTION_STRING" \
  "Azure on-demand Jobs should use the production Secret key"
assert_contains "$backup_vault_on_demand" "name: azure-storage-credentials" \
  "Vault-backed on-demand Jobs should reference the externally managed target Secret"
assert_not_contains "$backup_on_demand_cronjob$backup_existing_secret_on_demand$backup_vault_on_demand" \
  "azureConnectionString" \
  "on-demand Job templates must never contain a credential value"

backup_on_demand_scheduling_manifest="$(helm template test charts/backup \
  --set image.repository=registry.example/hriv-backup \
  --set image.tag=issue-1241 \
  --set postgresSecretName=production-postgres \
  --set tmp.sizeLimit=2Gi \
  --set resources.requests.cpu=250m \
  --set nodeSelector.disktype=longhorn \
  --set tolerations[0].key=storage \
  --set tolerations[0].operator=Equal \
  --set tolerations[0].value=backup \
  --set tolerations[0].effect=NoSchedule \
  --set-json 'affinity={"nodeAffinity":{"preferredDuringSchedulingIgnoredDuringExecution":[{"weight":1,"preference":{"matchExpressions":[{"key":"storage","operator":"In","values":["longhorn"]}]}}]},"podAntiAffinity":{"preferredDuringSchedulingIgnoredDuringExecution":[{"weight":2,"podAffinityTerm":{"labelSelector":{"matchLabels":{"avoid":"busy"}},"topologyKey":"topology.kubernetes.io/zone"}}]},"podAffinity":{"preferredDuringSchedulingIgnoredDuringExecution":[{"weight":3,"podAffinityTerm":{"labelSelector":{"matchLabels":{"prefer":"source"}},"topologyKey":"kubernetes.io/hostname"}}],"requiredDuringSchedulingIgnoredDuringExecution":[{"labelSelector":{"matchLabels":{"custom-required":"true"}},"topologyKey":"topology.kubernetes.io/zone"}]}}')"
backup_scheduling_deployment="$(extract_yaml_doc \
  "$backup_on_demand_scheduling_manifest" "Deployment" "test-hriv-backup")"
backup_scheduling_on_demand="$(extract_yaml_doc \
  "$backup_on_demand_scheduling_manifest" "CronJob" "test-hriv-backup-on-demand")"
for workload in "$backup_scheduling_deployment" "$backup_scheduling_on_demand"; do
  assert_contains "$workload" 'image: "registry.example/hriv-backup:issue-1241"' \
    "Deployment and on-demand Job should use the configured production image"
  assert_contains "$workload" "name: production-postgres" \
    "Deployment and on-demand Job should use the configured PostgreSQL Secret"
  assert_contains "$workload" "sizeLimit: 2Gi" \
    "Deployment and on-demand Job should use the configured tmp emptyDir"
  assert_contains "$workload" "cpu: 250m" \
    "Deployment and on-demand Job should use the configured resources"
  assert_contains "$workload" "disktype: longhorn" \
    "Deployment and on-demand Job should use the configured node selector"
  assert_contains "$workload" "key: storage" \
    "Deployment and on-demand Job should use the configured tolerations"
done
assert_occurrences "$backup_scheduling_deployment" "podAffinity:" 1 \
  "Deployment affinity should render one merged podAffinity key"
assert_occurrences "$backup_scheduling_deployment" "requiredDuringSchedulingIgnoredDuringExecution:" 1 \
  "Deployment affinity should render one merged required pod-affinity list"
assert_contains "$backup_scheduling_deployment" "custom-required: \"true\"" \
  "Deployment affinity should preserve required custom pod affinity"
assert_occurrences "$backup_scheduling_on_demand" "podAffinity:" 1 \
  "on-demand affinity should render one merged podAffinity key"
assert_occurrences "$backup_scheduling_on_demand" "requiredDuringSchedulingIgnoredDuringExecution:" 1 \
  "on-demand affinity should render one merged required pod-affinity list"
assert_contains "$backup_scheduling_on_demand" "nodeAffinity:" \
  "on-demand affinity should preserve custom node affinity"
assert_contains "$backup_scheduling_on_demand" "podAntiAffinity:" \
  "on-demand affinity should preserve custom pod anti-affinity"
assert_contains "$backup_scheduling_on_demand" "prefer: source" \
  "on-demand affinity should preserve preferred pod affinity"
assert_contains "$backup_scheduling_on_demand" "custom-required: \"true\"" \
  "on-demand affinity should preserve required custom pod affinity"
assert_contains "$backup_scheduling_on_demand" "app.kubernetes.io/name: hriv-backup" \
  "on-demand affinity should select the backup Deployment app name"
assert_contains "$backup_scheduling_on_demand" "app.kubernetes.io/instance: test" \
  "on-demand affinity should select the backup Deployment release instance"
assert_contains "$backup_scheduling_on_demand" "topologyKey: kubernetes.io/hostname" \
  "on-demand affinity should require the Deployment node for the RWO backup PVC"

backup_shared_source_on_demand="$(extract_yaml_doc \
  "$(helm template test charts/backup \
    --set persistence.sourceImages.existingClaim=hriv-backend-source-images)" \
  "CronJob" "test-hriv-backup-on-demand")"
assert_not_contains "$backup_shared_source_on_demand" "app.kubernetes.io/name: hriv-backend" \
  "on-demand affinity should inherit source-PVC colocation through the Deployment rather than adding a redundant required term"
assert_contains "$backup_shared_source_on_demand" "app.kubernetes.io/instance: test" \
  "on-demand affinity should require the backup Deployment instance"

assert_not_contains "$backup_default_manifest" "kind: Secret" \
  "backup chart must not render a Secret for a default standalone install"
assert_not_contains "$backup_vault_manifest" "kind: Secret" \
  "backup chart must not render a Secret when Vault integration is enabled"
assert_not_contains "$backup_existing_secret_manifest" "kind: Secret" \
  "backup chart must not render a Secret when an explicit pre-existing Azure Secret is selected"
assert_contains "$backup_existing_secret_deployment" "name: hriv-backup-azure-existing" \
  "backup deployment should reference an explicitly selected pre-existing Azure Secret"
assert_contains "$backup_existing_secret_deployment" "key: AZURE_STORAGE_CONNECTION_STRING" \
  "backup deployment should read the connection string from the required Secret key"
assert_contains "$backup_vault_deployment" "name: azure-storage-credentials" \
  "Vault-enabled Azure mode should reference the externally managed target Secret"
assert_not_contains "$backup_deployment" "AZURE_STORAGE_CONNECTION_STRING" \
  "local-PVC-only mode should not require or reference an Azure Secret"
assert_not_contains "$backup_default_manifest$backup_vault_manifest$backup_existing_secret_manifest" \
  "azureConnectionString" \
  "backup chart output must never contain the former placeholder Azure credential"
backup_secret_template="$(cat charts/backup/templates/secrets.yaml)"
assert_contains "$backup_secret_template" 'lookup "v1" "Secret"' \
  "backup chart should detect a legacy Helm-owned Secret during a live upgrade"
assert_contains "$backup_secret_template" 'meta.helm.sh/release-name' \
  "backup chart should preserve only a Secret owned by the same Helm release"
assert_contains "$backup_secret_template" 'helm.sh/resource-policy: keep' \
  "backup chart should protect a retained legacy Secret from later pruning"
assert_not_contains "$backup_secret_template" "azureConnectionString" \
  "backup Secret migration template must not embed the former placeholder"

for vault_enabled in false true; do
  if backup_missing_azure_secret_output="$(helm template test charts/backup \
    --set vault.enabled="$vault_enabled" \
    --set env.AZURE_STORAGE_CONTAINER=hrivbackup \
    --set-string azureSecretName= 2>&1)"; then
    fail "expected empty azureSecretName to be rejected when vault.enabled=$vault_enabled"
  fi
  assert_contains "$backup_missing_azure_secret_output" "this chart does not create Azure credentials" \
    "backup chart should explain its credential ownership when azureSecretName is empty and vault.enabled=$vault_enabled"
  assert_contains "$backup_missing_azure_secret_output" "pre-existing Secret (or Vault Secrets Operator target)" \
    "backup chart should tell operators how to provide Azure credentials when vault.enabled=$vault_enabled"
done

backup_local_only_manifest="$(helm template test charts/backup \
  --set-string azureSecretName=)"
backup_local_only_deployment="$(extract_yaml_doc \
  "$backup_local_only_manifest" "Deployment" "test-hriv-backup")"
assert_not_contains "$backup_local_only_manifest" "kind: Secret" \
  "local-PVC-only mode should render without a credential Secret"
assert_not_contains "$backup_local_only_deployment" "AZURE_STORAGE_CONNECTION_STRING" \
  "local-PVC-only mode should render without an Azure credential reference"

assert_contains "$backup_deployment" "automountServiceAccountToken: false" \
  "backup pod should not automount a service account token"
assert_contains "$backup_deployment" "runAsNonRoot: true" \
  "backup pod should require a non-root UID"
assert_contains "$backup_deployment" "runAsUser: 10001" \
  "backup pod should default to UID 10001"
assert_contains "$backup_deployment" "runAsGroup: 10001" \
  "backup pod should default to GID 10001"
assert_contains "$backup_deployment" "fsGroup: 10001" \
  "backup pod should use fsGroup 10001 for writable PVC ownership"
assert_contains "$backup_deployment" "fsGroupChangePolicy: OnRootMismatch" \
  "backup pod should avoid unnecessary recursive PVC ownership changes"
assert_contains "$backup_deployment" "type: RuntimeDefault" \
  "backup pod should use the runtime-default seccomp profile"
assert_contains "$backup_deployment" "allowPrivilegeEscalation: false" \
  "backup container should disallow privilege escalation"
assert_contains "$backup_deployment" "readOnlyRootFilesystem: true" \
  "backup container should use a read-only root filesystem"
assert_contains "$backup_deployment" "drop:" \
  "backup container should render a dropped-capabilities list"
assert_contains "$backup_deployment" "- ALL" \
  "backup container should drop all Linux capabilities"
assert_contains "$backup_deployment" "name: HOME" \
  "backup container should set HOME to its deterministic writable path"
assert_contains "$backup_deployment" "name: TMPDIR" \
  "backup container should set TMPDIR to its deterministic writable path"
assert_contains "$backup_deployment" "name: PYTHONDONTWRITEBYTECODE" \
  "backup container should disable Python bytecode writes on the root filesystem"
assert_contains "$backup_deployment" "mountPath: /tmp" \
  "backup container should mount a writable /tmp"
assert_contains "$backup_deployment" "emptyDir:" \
  "backup pod should back /tmp with an emptyDir"
assert_contains "$backup_deployment" "sizeLimit: 1Gi" \
  "backup pod should bound the /tmp emptyDir to 1Gi"

backup_security_override_deployment="$(extract_yaml_doc \
  "$(helm template test charts/backup \
    --set podSecurityContext.runAsUser=20002 \
    --set podSecurityContext.runAsGroup=20003 \
    --set podSecurityContext.fsGroup=20004 \
    --set podSecurityContext.fsGroupChangePolicy=Always \
    --set podSecurityContext.seccompProfile.type=Unconfined \
    --set containerSecurityContext.readOnlyRootFilesystem=false \
    --set containerSecurityContext.allowPrivilegeEscalation=true)" \
  "Deployment" "test-hriv-backup")"
assert_contains "$backup_security_override_deployment" "runAsUser: 20002" \
  "backup deployment should render a platform-required UID override"
assert_contains "$backup_security_override_deployment" "runAsGroup: 20003" \
  "backup deployment should render a platform-required GID override"
assert_contains "$backup_security_override_deployment" "fsGroup: 20004" \
  "backup deployment should render a platform-required fsGroup override"
assert_contains "$backup_security_override_deployment" "fsGroupChangePolicy: Always" \
  "backup deployment should render an fsGroup policy override"
assert_contains "$backup_security_override_deployment" "type: Unconfined" \
  "backup deployment should render a seccomp profile override"
assert_contains "$backup_security_override_deployment" "readOnlyRootFilesystem: false" \
  "backup deployment should render a root-filesystem override"
assert_contains "$backup_security_override_deployment" "allowPrivilegeEscalation: true" \
  "backup deployment should render a privilege-escalation override"

assert_contains "$backup_deployment" "ephemeral-storage:" \
  "backup deployment should set explicit ephemeral-storage requests and limits so an archive staging fallback to pod-local /tmp fails as a limit error"
assert_not_contains "$backup_deployment" "BACKUP_STAGING_DIR" \
  "backup deployment should omit BACKUP_STAGING_DIR so the service keeps its <backups volume>/.staging default"
assert_contains "$backup_deployment" 'value: "0 10 * * *"' \
  "backup deployment should schedule heavy work at the non-peak 10:00 UTC window"
assert_contains "$backup_deployment" "name: BACKUP_INVENTORY_TIMEOUT_SECONDS" \
  "backup deployment should render the bounded inventory timeout"
assert_contains "$backup_deployment" 'value: "120"' \
  "backup deployment should default the bounded inventory timeout to 120 seconds"

backup_inventory_timeout_deployment="$(extract_yaml_doc \
  "$(helm template test charts/backup --set env.BACKUP_INVENTORY_TIMEOUT_SECONDS=45)" \
  "Deployment" "test-hriv-backup")"
assert_contains "$backup_inventory_timeout_deployment" 'value: "45"' \
  "backup deployment should render an explicit inventory timeout override"

backup_rwx_deployment="$(extract_yaml_doc \
  "$(helm template test charts/backup \
    --set persistence.sourceImages.existingClaim=hriv-backend-source-images \
    --set colocateWithSourcePod=false)" \
  "Deployment" "test-hriv-backup")"
assert_not_contains "$backup_rwx_deployment" "podAffinity:" \
  "backup deployment should allow heavy RWX reads to schedule away from backend pods"

backup_staging_deployment="$(extract_yaml_doc \
  "$(helm template test charts/backup --set env.BACKUP_STAGING_DIR=/mnt/staging)" \
  "Deployment" "test-hriv-backup")"
assert_contains "$backup_staging_deployment" 'value: "/mnt/staging"' \
  "backup deployment should render an explicit env.BACKUP_STAGING_DIR override"

backup_restore_target_deployment="$(extract_yaml_doc \
  "$(helm template test charts/backup --set restoreTarget.existingClaim=hriv-restore-source-images)" \
  "Deployment" "test-hriv-backup")"
assert_contains "$backup_restore_target_deployment" "claimName: hriv-restore-source-images" \
  "backup deployment should mount an explicitly selected restore target claim"
assert_contains "$backup_restore_target_deployment" "mountPath: /restore-target" \
  "backup deployment should mount the restore target at its configured path"

backend_zone_aa_manifest="$(helm template test charts/backend \
  --set scheduling.zoneAntiAffinity.enabled=true \
  --set replicaCount=2 \
  --set persistence.enabled=true \
  --set persistence.sourceImages.accessModes[0]=ReadWriteMany \
  --set persistence.tiles.accessModes[0]=ReadWriteMany)"

backend_zone_aa_deployment="$(extract_top_level_yaml_doc "$backend_zone_aa_manifest" "Deployment" "test-hriv-backend")"
assert_contains "$backend_zone_aa_deployment" "type: RollingUpdate" \
  "backend deployment should use RollingUpdate when hard zone anti-affinity is enabled with multiple replicas"
assert_contains "$backend_zone_aa_deployment" "maxSurge: 0" \
  "backend deployment should set maxSurge: 0 for the zone anti-affinity rollout strategy"
assert_contains "$backend_zone_aa_deployment" "maxUnavailable: 1" \
  "backend deployment should set maxUnavailable: 1 for the zone anti-affinity rollout strategy"

backend_rwo_manifest="$(helm template test charts/backend \
  --set persistence.enabled=true \
  --set persistence.sourceImages.accessModes[0]=ReadWriteOnce \
  --set persistence.tiles.accessModes[0]=ReadWriteOnce)"

backend_rwo_deployment="$(extract_top_level_yaml_doc "$backend_rwo_manifest" "Deployment" "test-hriv-backend")"
assert_contains "$backend_rwo_deployment" "type: Recreate" \
  "backend deployment should force Recreate when ReadWriteOnce persistence is enabled"

backend_default_manifest="$(helm template test charts/backend \
  --set replicaCount=1)"

backend_default_deployment="$(extract_top_level_yaml_doc "$backend_default_manifest" "Deployment" "test-hriv-backend")"
assert_not_contains "$backend_default_deployment" "strategy:" \
  "backend deployment should omit strategy when no rollout override is needed"

backend_default_readiness="$(grep -F -A2 "readinessProbe:" <<<"$backend_default_deployment")"
assert_contains "$backend_default_readiness" 'path: "/api/_probe"' \
  "backend readiness probe should target the routed /api/_probe canary (#1473)"

backend_override_manifest="$(helm template test charts/backend \
  --set scheduling.zoneAntiAffinity.enabled=true \
  --set replicaCount=2 \
  --set persistence.enabled=true \
  --set persistence.sourceImages.accessModes[0]=ReadWriteMany \
  --set persistence.tiles.accessModes[0]=ReadWriteMany \
  --set-json 'updateStrategy={"type":"Recreate"}')"

backend_override_deployment="$(extract_top_level_yaml_doc "$backend_override_manifest" "Deployment" "test-hriv-backend")"
assert_contains "$backend_override_deployment" "type: Recreate" \
  "backend deployment should honour an explicit Recreate override"
assert_not_contains "$backend_override_deployment" "type: RollingUpdate" \
  "backend deployment should not render RollingUpdate when updateStrategy explicitly requests Recreate"
assert_not_contains "$backend_override_deployment" "maxSurge:" \
  "backend deployment should not render rollingUpdate settings when updateStrategy explicitly requests Recreate"

if backend_guard_output="$(helm template test charts/backend \
  --set persistence.enabled=true \
  --set persistence.sourceImages.accessModes[0]=ReadWriteOnce \
  --set persistence.tiles.accessModes[0]=ReadWriteOnce \
  --set-json 'updateStrategy={"type":"RollingUpdate"}' 2>&1)"; then
  fail "expected ReadWriteOnce persistence with updateStrategy.type=RollingUpdate to be rejected"
fi
assert_contains "$backend_guard_output" "Recreate" \
  "backend deployment should explain that ReadWriteOnce persistence requires Recreate"

backend_worker_otel_manifest="$(helm template test charts/backend \
  --set redis.enabled=true \
  --set redis.worker.enabled=true \
  --set observability.openTelemetry.enabled=true)"

backend_worker_deployment="$(extract_yaml_doc "$backend_worker_otel_manifest" "Deployment" "test-hriv-backend-worker")"
assert_contains "$backend_worker_deployment" 'name: OTEL_SERVICE_NAME' \
  "backend worker deployment should set OTEL_SERVICE_NAME when OpenTelemetry is enabled"
assert_contains "$backend_worker_deployment" 'value: "hriv-backend-worker"' \
  "backend worker deployment should identify itself as hriv-backend-worker"
backend_worker_logging_auto_instrumentation="$(grep -F -A1 'name: OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED' <<<"$backend_worker_deployment")"
assert_contains "$backend_worker_logging_auto_instrumentation" 'value: "true"' \
  "backend worker deployment should bridge stdlib logs to OTLP when OpenTelemetry is enabled"
assert_contains "$backend_worker_deployment" 'name: WORKER_IMAGE_TAG' \
  "backend worker deployment should surface the worker image tag for build-info metrics"

backend_mode_default_manifest="$(helm template test charts/backend)"
backend_mode_default_deployment="$(extract_top_level_yaml_doc "$backend_mode_default_manifest" "Deployment" "test-hriv-backend")"
assert_contains "$backend_mode_default_deployment" 'name: TASK_EXECUTION_MODE' \
  "backend deployment should always render TASK_EXECUTION_MODE"
assert_contains "$backend_mode_default_deployment" 'value: "local"' \
  "backend deployment should default TASK_EXECUTION_MODE to local"
assert_contains "$backend_mode_default_deployment" 'name: REBUILD_PARALLEL_ENABLED' \
  "backend deployment should render the durable rebuild feature flag"
backend_default_rebuild_enabled="$(grep -F -A1 'name: REBUILD_PARALLEL_ENABLED' <<<"$backend_mode_default_deployment")"
assert_contains "$backend_default_rebuild_enabled" 'value: "false"' \
  "backend deployment should default durable parallel rebuilding to disabled"
assert_contains "$backend_mode_default_deployment" 'name: COLLECTIONS_ENABLED' \
  "backend deployment should render the collections dark-launch flag"
backend_default_markers_enabled="$(grep -F -A1 'name: MARKERS_ENABLED' <<<"$backend_mode_default_deployment")"
assert_contains "$backend_default_markers_enabled" 'value: "false"' \
  "backend deployment should default markers to disabled"
backend_default_access_levels_enabled="$(grep -F -A1 'name: ACCESS_LEVELS_ENABLED' <<<"$backend_mode_default_deployment")"
assert_contains "$backend_default_access_levels_enabled" 'value: "false"' \
  "backend deployment should default access levels to disabled"
backend_default_collection_homes_enabled="$(grep -F -A1 'name: COLLECTION_HOMES_ENABLED' <<<"$backend_mode_default_deployment")"
assert_contains "$backend_default_collection_homes_enabled" 'value: "false"' \
  "backend deployment should default collection homes to disabled"
backend_default_collections_enabled="$(grep -F -A1 'name: COLLECTIONS_ENABLED' <<<"$backend_mode_default_deployment")"
assert_contains "$backend_default_collections_enabled" 'value: "false"' \
  "backend deployment should default collections to disabled"
backend_default_home_shelf="$(grep -F -A1 'name: COLLECTIONS_HOME_SHELF' <<<"$backend_mode_default_deployment")"
backend_default_student_access="$(grep -F -A1 'name: COLLECTIONS_STUDENT_ACCESS' <<<"$backend_mode_default_deployment")"
assert_contains "$backend_default_student_access" 'value: "true"' \
  "backend deployment should default student collections access to enabled"
assert_contains "$backend_default_home_shelf" 'value: "false"' \
  "backend deployment should default COLLECTIONS_HOME_SHELF to false"
assert_contains "$backend_mode_default_deployment" 'name: WORKER_MAX_JOBS' \
  "backend deployment should render WORKER_MAX_JOBS for the in-process fallback concurrency"
assert_not_contains "$backend_mode_default_deployment" 'name: WORKER_TOTAL_SLOTS' \
  "backend deployment should omit WORKER_TOTAL_SLOTS when redis.worker.totalSlots is unset"
assert_not_contains "$backend_mode_default_deployment" 'name: FEEDBACK_EMAIL_SMTP_SECURITY' \
  "backend deployment should omit FEEDBACK_EMAIL_SMTP_SECURITY when feedback.email.smtpSecurity is unset"
assert_not_contains "$backend_mode_default_deployment" 'name: FEEDBACK_EMAIL_TO' \
  "backend deployment should omit FEEDBACK_EMAIL_TO when no email secret or chart value is set"
assert_not_contains "$backend_mode_default_deployment" 'name: FEEDBACK_EMAIL_FROM' \
  "backend deployment should omit FEEDBACK_EMAIL_FROM when no email secret or chart value is set"

backend_feedback_security_manifest="$(helm template test charts/backend \
  --set feedback.provider=email \
  --set feedback.email.existingSecret=hriv-feedback-smtp-relay \
  --set feedback.email.smtpSecurity=none)"
backend_feedback_security_deployment="$(extract_top_level_yaml_doc "$backend_feedback_security_manifest" "Deployment" "test-hriv-backend")"
assert_contains "$backend_feedback_security_deployment" 'name: FEEDBACK_EMAIL_SMTP_SECURITY' \
  "backend deployment should render FEEDBACK_EMAIL_SMTP_SECURITY when feedback.email.smtpSecurity is set"
assert_contains "$backend_feedback_security_deployment" 'value: "none"' \
  "backend deployment should pass the configured SMTP security mode"

backend_feedback_secret_to_from_manifest="$(helm template test charts/backend \
  --set feedback.provider=email \
  --set feedback.email.existingSecret=hriv-feedback-smtp-relay)"
backend_feedback_secret_to_from_deployment="$(extract_top_level_yaml_doc "$backend_feedback_secret_to_from_manifest" "Deployment" "test-hriv-backend")"
assert_contains "$backend_feedback_secret_to_from_deployment" 'name: FEEDBACK_EMAIL_TO' \
  "backend deployment should render FEEDBACK_EMAIL_TO when an existingSecret is set"
assert_contains "$backend_feedback_secret_to_from_deployment" 'key: to' \
  "backend deployment should source FEEDBACK_EMAIL_TO from the existingSecret"
assert_contains "$backend_feedback_secret_to_from_deployment" 'name: FEEDBACK_EMAIL_FROM' \
  "backend deployment should render FEEDBACK_EMAIL_FROM when an existingSecret is set"
assert_contains "$backend_feedback_secret_to_from_deployment" 'key: from' \
  "backend deployment should source FEEDBACK_EMAIL_FROM from the existingSecret"
assert_contains "$backend_feedback_secret_to_from_deployment" 'optional: true' \
  "backend deployment should mark optional secret to/from keys as optional"

backend_feedback_values_to_from_manifest="$(helm template test charts/backend \
  --set feedback.provider=email \
  --set feedback.email.existingSecret=hriv-feedback-smtp-relay \
  --set feedback.email.to=override@example.com \
  --set feedback.email.from=sender@example.com)"
backend_feedback_values_to_from_deployment="$(extract_top_level_yaml_doc "$backend_feedback_values_to_from_manifest" "Deployment" "test-hriv-backend")"
assert_contains "$backend_feedback_values_to_from_deployment" 'value: "override@example.com"' \
  "backend deployment should use chart value for FEEDBACK_EMAIL_TO"
assert_contains "$backend_feedback_values_to_from_deployment" 'value: "sender@example.com"' \
  "backend deployment should use chart value for FEEDBACK_EMAIL_FROM"
assert_not_contains "$backend_feedback_values_to_from_deployment" 'key: to' \
  "backend deployment should not use secretKeyRef for FEEDBACK_EMAIL_TO when chart value is set"
assert_not_contains "$backend_feedback_values_to_from_deployment" 'key: from' \
  "backend deployment should not use secretKeyRef for FEEDBACK_EMAIL_FROM when chart value is set"

backend_required_manifest="$(helm template test charts/backend \
  --set tasks.executionMode=required \
  --set tasks.rebuild.parallelEnabled=true \
  --set tasks.rebuild.parallelism=3 \
  --set tasks.rebuild.pumpCadenceSeconds=120 \
  --set collections.enabled=true \
  --set markers.enabled=true \
  --set accessLevels.enabled=true \
  --set collectionHomes.enabled=true \
  --set collections.studentAccess=false \
  --set collections.homeShelf=true \
  --set redis.enabled=true \
  --set redis.worker.enabled=true \
  --set redis.worker.totalSlots=8 \
  --set corsOrigins=https://hriv.example.ca)"

# extract_top_level_yaml_doc anchors `  name:` exactly — the loose variant
# would substring-match test-hriv-backend-worker (rendered first) instead.
backend_required_api="$(extract_top_level_yaml_doc "$backend_required_manifest" "Deployment" "test-hriv-backend")"
assert_contains "$backend_required_api" 'value: "required"' \
  "backend deployment should render TASK_EXECUTION_MODE=required"
assert_contains "$backend_required_api" 'name: REBUILD_PARALLEL_ENABLED' \
  "backend deployment should render the durable rebuild feature flag"
backend_required_rebuild_enabled="$(grep -F -A1 'name: REBUILD_PARALLEL_ENABLED' <<<"$backend_required_api")"
assert_contains "$backend_required_rebuild_enabled" 'value: "true"' \
  "backend deployment should permit durable rebuilding in required mode"
backend_required_collections_enabled="$(grep -F -A1 'name: COLLECTIONS_ENABLED' <<<"$backend_required_api")"
backend_required_markers_enabled="$(grep -F -A1 'name: MARKERS_ENABLED' <<<"$backend_required_api")"
assert_contains "$backend_required_markers_enabled" 'value: "true"' \
  "backend deployment should render MARKERS_ENABLED=true when markers.enabled is set"
backend_required_access_levels_enabled="$(grep -F -A1 'name: ACCESS_LEVELS_ENABLED' <<<"$backend_required_api")"
assert_contains "$backend_required_access_levels_enabled" 'value: "true"' \
  "backend deployment should render ACCESS_LEVELS_ENABLED=true when accessLevels.enabled is set"
backend_required_collection_homes_enabled="$(grep -F -A1 'name: COLLECTION_HOMES_ENABLED' <<<"$backend_required_api")"
assert_contains "$backend_required_collection_homes_enabled" 'value: "true"' \
  "backend deployment should render COLLECTION_HOMES_ENABLED=true when collectionHomes.enabled is set"
assert_contains "$backend_required_collections_enabled" 'value: "true"' \
  "backend deployment should render COLLECTIONS_ENABLED=true when collections.enabled is set"
backend_required_home_shelf="$(grep -F -A1 'name: COLLECTIONS_HOME_SHELF' <<<"$backend_required_api")"
backend_required_student_access="$(grep -F -A1 'name: COLLECTIONS_STUDENT_ACCESS' <<<"$backend_required_api")"
assert_contains "$backend_required_student_access" 'value: "false"' \
  "backend deployment should permit disabling student collections access"
assert_contains "$backend_required_home_shelf" 'value: "true"' \
  "backend deployment should render COLLECTIONS_HOME_SHELF=true when collections.homeShelf is set"
assert_contains "$backend_required_api" 'name: REBUILD_PARALLELISM' \
  "backend deployment should render the durable rebuild execution window"
backend_required_rebuild_parallelism="$(grep -F -A1 'name: REBUILD_PARALLELISM' <<<"$backend_required_api")"
assert_contains "$backend_required_rebuild_parallelism" 'value: "3"' \
  "backend deployment should render the configured rebuild parallelism"
assert_contains "$backend_required_api" 'name: REBUILD_PUMP_CADENCE_SECONDS' \
  "backend deployment should render the rebuild pump cadence"
backend_required_rebuild_cadence="$(grep -F -A1 'name: REBUILD_PUMP_CADENCE_SECONDS' <<<"$backend_required_api")"
assert_contains "$backend_required_rebuild_cadence" 'value: "120"' \
  "backend deployment should render the configured pump cadence"
assert_not_contains "$backend_required_api" 'name: WORKER_TOTAL_SLOTS' \
  "backend deployment should not render deprecated WORKER_TOTAL_SLOTS"
assert_contains "$backend_required_api" 'name: CORS_ORIGINS' \
  "backend deployment should render CORS_ORIGINS"
backend_required_cors="$(grep -F -A1 'name: CORS_ORIGINS' <<<"$backend_required_api")"
assert_contains "$backend_required_cors" 'value: "https://hriv.example.ca"' \
  "backend deployment should render the configured corsOrigins value"

backend_required_worker="$(extract_top_level_yaml_doc "$backend_required_manifest" "Deployment" "test-hriv-backend-worker")"
assert_contains "$backend_required_worker" 'name: TASK_EXECUTION_MODE' \
  "worker deployment should render TASK_EXECUTION_MODE"
assert_contains "$backend_required_worker" 'value: "required"' \
  "worker deployment should render TASK_EXECUTION_MODE=required"
assert_contains "$backend_required_worker" 'name: REBUILD_PARALLEL_ENABLED' \
  "worker deployment should render the durable rebuild feature flag"
backend_required_worker_collection_homes="$(grep -F -A1 'name: COLLECTION_HOMES_ENABLED' <<<"$backend_required_worker")"
assert_contains "$backend_required_worker_collection_homes" 'value: "true"' \
  "worker deployment should render COLLECTION_HOMES_ENABLED=true when collectionHomes.enabled is set"
assert_contains "$backend_required_worker" 'name: REBUILD_CHILD_TIMEOUT_SECONDS' \
  "worker deployment should render the durable rebuild child timeout"
assert_contains "$backend_required_worker" 'name: REBUILD_LEASE_SECONDS' \
  "worker deployment should render the durable rebuild lease"
assert_contains "$backend_required_worker" 'name: REBUILD_HEARTBEAT_SECONDS' \
  "worker deployment should render the durable rebuild heartbeat cadence"
assert_contains "$backend_required_worker" 'name: WORKER_MAX_JOBS' \
  "worker deployment should render WORKER_MAX_JOBS"
assert_not_contains "$backend_required_worker" 'name: WORKER_TOTAL_SLOTS' \
  "worker deployment should not render deprecated WORKER_TOTAL_SLOTS"
assert_contains "$backend_required_worker" 'name: DB_POOL_SIZE' \
  "worker deployment should render the worker-specific DB_POOL_SIZE"
assert_contains "$backend_required_worker" 'name: DB_MAX_OVERFLOW' \
  "worker deployment should render the worker-specific DB_MAX_OVERFLOW"
assert_contains "$backend_required_worker" 'terminationGracePeriodSeconds: 300' \
  "worker deployment should default terminationGracePeriodSeconds to 300"
assert_contains "$backend_required_worker" '"arq", "--check", "app.worker.WorkerSettings"' \
  "worker deployment should render the arq --check liveness probe by default"

backend_worker_no_probe_manifest="$(helm template test charts/backend \
  --set redis.enabled=true \
  --set redis.worker.enabled=true \
  --set redis.worker.probes.liveness.enabled=false)"
backend_worker_no_probe="$(extract_yaml_doc "$backend_worker_no_probe_manifest" "Deployment" "test-hriv-backend-worker")"
assert_not_contains "$backend_worker_no_probe" 'livenessProbe:' \
  "worker deployment should omit the liveness probe when redis.worker.probes.liveness.enabled=false"

# ── API component profile (#1072) ───────────────────────────
# The API Deployment carries its own DB pool / libvips / resource profile
# via api.* values, independent of the worker-only redis.worker.* profile.
backend_api_profile_manifest="$(helm template test charts/backend)"
backend_api_profile_deployment="$(extract_top_level_yaml_doc \
  "$backend_api_profile_manifest" "Deployment" "test-hriv-backend")"
backend_api_pool_size="$(grep -F -A1 'name: DB_POOL_SIZE' <<<"$backend_api_profile_deployment")"
assert_contains "$backend_api_pool_size" 'value: "10"' \
  "backend deployment should render the api.db.poolSize default matching the backend code default"
backend_api_max_overflow="$(grep -F -A1 'name: DB_MAX_OVERFLOW' <<<"$backend_api_profile_deployment")"
assert_contains "$backend_api_max_overflow" 'value: "20"' \
  "backend deployment should render the api.db.maxOverflow default matching the backend code default"
backend_api_vips="$(grep -F -A1 'name: VIPS_CONCURRENCY' <<<"$backend_api_profile_deployment")"
assert_contains "$backend_api_vips" 'value: "1"' \
  "backend deployment should render the api.vipsConcurrency default for local-mode in-process fallback"
assert_contains "$backend_api_profile_deployment" "resources:" \
  "backend deployment should render an explicit resources block by default"
assert_contains "$backend_api_profile_deployment" "memory: 1Gi" \
  "backend deployment should render the 1Gi memory limit matching the prior namespace LimitRange ceiling"

# api.* overrides must only affect the API Deployment, never the worker.
backend_api_tuned_manifest="$(helm template test charts/backend \
  --set redis.enabled=true \
  --set redis.worker.enabled=true \
  --set api.db.poolSize=3)"
backend_api_tuned_api="$(extract_top_level_yaml_doc "$backend_api_tuned_manifest" "Deployment" "test-hriv-backend")"
backend_api_tuned_worker="$(extract_top_level_yaml_doc "$backend_api_tuned_manifest" "Deployment" "test-hriv-backend-worker")"
assert_contains "$(grep -F -A1 'name: DB_POOL_SIZE' <<<"$backend_api_tuned_api")" 'value: "3"' \
  "api.db.poolSize should tune the backend deployment DB_POOL_SIZE"
assert_contains "$(grep -F -A1 'name: DB_POOL_SIZE' <<<"$backend_api_tuned_worker")" 'value: "5"' \
  "api.db.poolSize must not change the worker deployment DB_POOL_SIZE"

# redis.worker.db.* overrides must only affect the worker Deployment.
backend_worker_tuned_manifest="$(helm template test charts/backend \
  --set redis.enabled=true \
  --set redis.worker.enabled=true \
  --set redis.worker.db.poolSize=7)"
backend_worker_tuned_api="$(extract_top_level_yaml_doc "$backend_worker_tuned_manifest" "Deployment" "test-hriv-backend")"
backend_worker_tuned_worker="$(extract_top_level_yaml_doc "$backend_worker_tuned_manifest" "Deployment" "test-hriv-backend-worker")"
assert_contains "$(grep -F -A1 'name: DB_POOL_SIZE' <<<"$backend_worker_tuned_worker")" 'value: "7"' \
  "redis.worker.db.poolSize should tune the worker deployment DB_POOL_SIZE"
assert_contains "$(grep -F -A1 'name: DB_POOL_SIZE' <<<"$backend_worker_tuned_api")" 'value: "10"' \
  "redis.worker.db.poolSize must not change the backend deployment DB_POOL_SIZE"

# Explicitly nulling resources must still render cleanly — the
# `with .Values.resources` guard preserves the pre-#1072 opt-out path
# for overlays that prefer LimitRange-inherited sizing.
backend_api_null_resources_deployment="$(extract_top_level_yaml_doc \
  "$(helm template test charts/backend --set-json 'resources=null')" \
  "Deployment" "test-hriv-backend")"
assert_not_contains "$backend_api_null_resources_deployment" "resources:" \
  "backend deployment should omit the resources block when resources=null"

# An explicit empty map is a merge no-op over the chart defaults (not an
# override), so it must still render cleanly with the default profile.
backend_api_empty_resources_deployment="$(extract_top_level_yaml_doc \
  "$(helm template test charts/backend --set-json 'resources={}')" \
  "Deployment" "test-hriv-backend")"
assert_contains "$backend_api_empty_resources_deployment" "memory: 1Gi" \
  "backend deployment should keep the default resources when resources={} merges over the defaults"

if backend_required_no_redis_output="$(helm template test charts/backend \
  --set tasks.executionMode=required 2>&1)"; then
  fail "expected tasks.executionMode=required without redis.enabled to be rejected"
fi
assert_contains "$backend_required_no_redis_output" "requires redis.enabled" \
  "backend chart should explain that required execution mode needs Redis"

if backend_required_no_worker_output="$(helm template test charts/backend \
  --set tasks.executionMode=required \
  --set redis.enabled=true 2>&1)"; then
  fail "expected tasks.executionMode=required without redis.worker.enabled to be rejected"
fi
assert_contains "$backend_required_no_worker_output" "requires redis.worker.enabled" \
  "backend chart should explain that required execution mode needs the worker Deployment"

if backend_required_no_cors_output="$(helm template test charts/backend \
  --set tasks.executionMode=required \
  --set redis.enabled=true \
  --set redis.worker.enabled=true 2>&1)"; then
  fail "expected tasks.executionMode=required without corsOrigins to be rejected"
fi
assert_contains "$backend_required_no_cors_output" "requires a concrete corsOrigins" \
  "backend chart should explain that required execution mode needs corsOrigins"

if backend_required_wildcard_cors_output="$(helm template test charts/backend \
  --set tasks.executionMode=required \
  --set redis.enabled=true \
  --set redis.worker.enabled=true \
  --set 'corsOrigins=*' 2>&1)"; then
  fail "expected tasks.executionMode=required with wildcard corsOrigins to be rejected"
fi
assert_contains "$backend_required_wildcard_cors_output" "requires a concrete corsOrigins" \
  "backend chart should explain that wildcard corsOrigins is rejected in required mode"

backend_local_manifest="$(helm template test charts/backend)"
backend_local_api="$(extract_top_level_yaml_doc "$backend_local_manifest" "Deployment" "test-hriv-backend")"
assert_contains "$backend_local_api" 'name: CORS_ORIGINS' \
  "backend deployment should render CORS_ORIGINS even in local mode"
backend_local_cors="$(grep -F -A1 'name: CORS_ORIGINS' <<<"$backend_local_api")"
assert_contains "$backend_local_cors" 'value: ""' \
  "backend deployment should render empty CORS_ORIGINS by default in local mode"

backend_oidc_cors_manifest="$(helm template test charts/backend \
  --set auth.openidConnect.enabled=true \
  --set auth.openidConnect.corsOrigins=https://legacy-oidc-value.example.ca)"
backend_oidc_cors_api="$(extract_top_level_yaml_doc "$backend_oidc_cors_manifest" "Deployment" "test-hriv-backend")"
backend_oidc_cors_env="$(grep -F -A1 'name: CORS_ORIGINS' <<<"$backend_oidc_cors_api")"
assert_contains "$backend_oidc_cors_env" 'value: "https://legacy-oidc-value.example.ca"' \
  "backend deployment should fall back to auth.openidConnect.corsOrigins when corsOrigins is unset"

# ── Synthetic result ingest token (#1495) ───────────────────
# Disabled by default (JWT-only ingestion); enabled by naming a secret.
assert_not_contains "$backend_local_api" 'name: SYNTHETIC_INGEST_TOKEN' \
  "backend deployment should not render SYNTHETIC_INGEST_TOKEN without syntheticMonitoring.ingestTokenSecret.name"

backend_ingest_manifest="$(helm template test charts/backend \
  --set syntheticMonitoring.ingestTokenSecret.name=hriv-synthetic-ingest)"
backend_ingest_api="$(extract_top_level_yaml_doc "$backend_ingest_manifest" "Deployment" "test-hriv-backend")"
assert_contains "$backend_ingest_api" 'name: SYNTHETIC_INGEST_TOKEN' \
  "backend deployment should render SYNTHETIC_INGEST_TOKEN when ingestTokenSecret.name is set"
backend_ingest_env="$(grep -F -A6 'name: SYNTHETIC_INGEST_TOKEN' <<<"$backend_ingest_api")"
assert_contains "$backend_ingest_env" 'name: "hriv-synthetic-ingest"' \
  "backend deployment should reference the configured ingest-token secret"
assert_contains "$backend_ingest_env" 'key: "token"' \
  "backend deployment should reference the default ingest-token key"
assert_contains "$backend_ingest_env" 'optional: true' \
  "ingest-token secretKeyRef must be optional so a missing key cannot block backend rollout"

if backend_rebuild_local_output="$(helm template test charts/backend \
  --set tasks.rebuild.parallelEnabled=true 2>&1)"; then
  fail "expected durable rebuilding in local execution mode to be rejected"
fi
assert_contains "$backend_rebuild_local_output" "requires tasks.executionMode=required" \
  "backend chart should require durable rebuilding to use the dedicated worker"

if backend_rebuild_timeout_output="$(helm template test charts/backend \
  --set tasks.rebuild.childTimeoutSeconds=86401 2>&1)"; then
  fail "expected a rebuild child timeout above the safety ceiling to be rejected"
fi
assert_contains "$backend_rebuild_timeout_output" "must not exceed 86400 seconds" \
  "backend chart should explain the rebuild child-timeout ceiling"

if backend_low_max_jobs_output="$(helm template test charts/backend \
  --set redis.worker.maxJobs=1 2>&1)"; then
  fail "expected redis.worker.maxJobs below 2 to be rejected"
fi
assert_contains "$backend_low_max_jobs_output" "must be at least 2" \
  "backend chart should explain the redis.worker.maxJobs floor"

if backend_bad_mode_output="$(helm template test charts/backend \
  --set tasks.executionMode=worker 2>&1)"; then
  fail "expected an unknown tasks.executionMode value to be rejected"
fi
assert_contains "$backend_bad_mode_output" "must be 'local' or 'required'" \
  "backend chart should explain the valid tasks.executionMode values"

backend_frontend_version_manifest="$(helm template test charts/backend \
  --set frontendVersionConfigMap.enabled=true)"
assert_contains "$backend_frontend_version_manifest" 'name: frontend-version' \
  "backend deployment should mount the frontend version ConfigMap for build-info metrics"
assert_contains "$backend_frontend_version_manifest" 'name: FRONTEND_VERSION_FILE' \
  "backend deployment should expose FRONTEND_VERSION_FILE when the frontend version ConfigMap is enabled"

backend_frontend_version_url_manifest="$(helm template test charts/backend \
  --set env.FRONTEND_VERSION_URL=http://hriv-frontend:8080/version)"
assert_contains "$backend_frontend_version_url_manifest" 'name: FRONTEND_VERSION_URL' \
  "backend deployment should expose FRONTEND_VERSION_URL when configured"
assert_contains "$backend_frontend_version_url_manifest" 'value: "http://hriv-frontend:8080/version"' \
  "backend deployment should point build-info metrics to the configured frontend URL"

if backend_colliding_version_mounts_output="$(helm template test charts/backend \
  --set backupVersionConfigMap.enabled=true \
  --set frontendVersionConfigMap.enabled=true \
  --set frontendVersionConfigMap.mountPath=/etc/hriv-versions 2>&1)"; then
  fail "expected colliding backend version ConfigMap mount paths to be rejected"
fi
assert_contains "$backend_colliding_version_mounts_output" "must differ" \
  "backend deployment should explain that backup and frontend version ConfigMap mount paths must differ"

frontend_zone_aa_manifest="$(helm template test charts/frontend \
  --set scheduling.zoneAntiAffinity.enabled=true \
  --set replicaCount=2)"

frontend_zone_aa_deployment="$(extract_yaml_doc "$frontend_zone_aa_manifest" "Deployment" "test-hriv-frontend")"
assert_contains "$frontend_zone_aa_deployment" "type: RollingUpdate" \
  "frontend deployment should use RollingUpdate when hard zone anti-affinity is enabled with multiple replicas"
assert_contains "$frontend_zone_aa_deployment" "maxSurge: 0" \
  "frontend deployment should set maxSurge: 0 for the zone anti-affinity rollout strategy"
assert_contains "$frontend_zone_aa_deployment" "maxUnavailable: 1" \
  "frontend deployment should set maxUnavailable: 1 for the zone anti-affinity rollout strategy"

frontend_default_manifest="$(helm template test charts/frontend)"

frontend_default_deployment="$(extract_yaml_doc "$frontend_default_manifest" "Deployment" "test-hriv-frontend")"
assert_not_contains "$frontend_default_deployment" "strategy:" \
  "frontend deployment should omit strategy when no rollout override is needed"
assert_contains "$frontend_default_manifest" "kind: ConfigMap" \
  "frontend chart should publish a version ConfigMap for backend build-info metrics"
assert_contains "$frontend_default_manifest" "name: hriv-frontend-version" \
  "frontend chart should render the default frontend version ConfigMap"
assert_contains "$frontend_default_manifest" "location = /api/metrics {" \
  "frontend nginx should intercept the backend-only Prometheus metrics endpoint"
assert_contains "$frontend_default_manifest" "return 404;" \
  "frontend nginx should not expose Prometheus metrics through the public ingress"
assert_contains "$frontend_default_manifest" "location = /api/health/ready {" \
  "frontend nginx should intercept the backend readiness probe endpoint"
frontend_health_ready_location="$(grep -F -A2 "location = /api/health/ready {" <<<"$frontend_default_manifest")"
assert_contains "$frontend_health_ready_location" "return 404;" \
  "frontend nginx should block the backend readiness probe endpoint"
assert_contains "$frontend_default_manifest" "location = /api/health/storage {" \
  "frontend nginx should intercept the backend storage probe endpoint"
frontend_health_storage_location="$(grep -F -A2 "location = /api/health/storage {" <<<"$frontend_default_manifest")"
assert_contains "$frontend_health_storage_location" "return 404;" \
  "frontend nginx should block the backend storage probe endpoint"
assert_contains "$frontend_default_manifest" "location = /api/_probe {" \
  "frontend nginx should intercept the routed readiness canary endpoint"
frontend_probe_location="$(grep -F -A2 "location = /api/_probe {" <<<"$frontend_default_manifest")"
assert_contains "$frontend_probe_location" "return 404;" \
  "frontend nginx should block the routed readiness canary endpoint"
assert_contains "$frontend_default_manifest" "location = /runtime-config.js {" \
  "frontend nginx should serve the runtime configuration script"
assert_contains "$frontend_default_manifest" 'otelEndpointBase64:"${OTEL_BROWSER_TRACE_ENDPOINT_B64}"' \
  "frontend nginx runtime config should substitute the base64 trace endpoint env var"
frontend_default_otel_env="$(grep -F -A1 'name: OTEL_BROWSER_TRACE_ENDPOINT_B64' <<<"$frontend_default_deployment")"
assert_contains "$frontend_default_otel_env" 'value: ""' \
  "frontend deployment should leave browser trace export disabled by default"

frontend_otel_manifest="$(helm template test charts/frontend \
  --set observability.browserTraceEndpoint=https://telemetry.example.test)"
frontend_otel_deployment="$(extract_yaml_doc "$frontend_otel_manifest" "Deployment" "test-hriv-frontend")"
frontend_otel_env="$(grep -F -A1 'name: OTEL_BROWSER_TRACE_ENDPOINT_B64' <<<"$frontend_otel_deployment")"
assert_contains "$frontend_otel_env" 'value: "aHR0cHM6Ly90ZWxlbWV0cnkuZXhhbXBsZS50ZXN0"' \
  "frontend deployment should base64-encode observability.browserTraceEndpoint into OTEL_BROWSER_TRACE_ENDPOINT_B64"

frontend_override_manifest="$(helm template test charts/frontend \
  --set scheduling.zoneAntiAffinity.enabled=true \
  --set replicaCount=2 \
  --set-json 'updateStrategy={"type":"Recreate"}')"

frontend_override_deployment="$(extract_yaml_doc "$frontend_override_manifest" "Deployment" "test-hriv-frontend")"
assert_contains "$frontend_override_deployment" "type: Recreate" \
  "frontend deployment should honour an explicit Recreate override"
assert_not_contains "$frontend_override_deployment" "type: RollingUpdate" \
  "frontend deployment should not render RollingUpdate when updateStrategy explicitly requests Recreate"
assert_not_contains "$frontend_override_deployment" "maxSurge:" \
  "frontend deployment should not render rollingUpdate settings when updateStrategy explicitly requests Recreate"

backend_seed_admin_job="$(extract_yaml_doc \
  "$(helm template test charts/backend)" "Job" "test-hriv-backend-seed-admin")"
assert_contains "$backend_seed_admin_job" "image: postgres:16-alpine" \
  "seed-admin job should default to the dedicated bootstrapAdmin.image psql client"
assert_not_contains "$backend_seed_admin_job" "cloudnative-pg" \
  "seed-admin job should not use the CNPG cluster image by default"

backend_seed_admin_override_job="$(extract_yaml_doc \
  "$(helm template test charts/backend \
    --set bootstrapAdmin.image=registry.example/psql:17 \
    --set postgres.cluster.image=registry.example/cnpg:17)" \
  "Job" "test-hriv-backend-seed-admin")"
assert_contains "$backend_seed_admin_override_job" "image: registry.example/psql:17" \
  "seed-admin job should honour the bootstrapAdmin.image override"
assert_not_contains "$backend_seed_admin_override_job" "registry.example/cnpg:17" \
  "seed-admin job should stay decoupled from postgres.cluster.image"

# #1251 core plus simplified #1253 operational scheduling and fixed egress.
# These are schema-valid representative reviewed values; operational mode is tested separately.
restore_validation_helm_args=(
  --namespace hriv-restore-validation
  --set-string images.orchestrator=registry.example/hriv-restore-validation:0.2.1@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
  --set-string images.backupChild=registry.example/hriv-backup:0.17.2@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
  --set-string images.postgresql=registry.example/postgresql:17@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc
  --set-string sourceArchive.container=hriv-backup
  --set-string sourceArchive.prefix=published/
  --set-string sourceProfile.expectedSystemIdentifier=1234567890
  --set-json 'sourceProfile.requiredDatabaseInventory=[{"name":"app","owner":"app","allow_connections":true},{"name":"hriv","owner":"app","allow_connections":true}]'
  --set-json 'sourceProfile.requiredStaticRoleInventory=[{"name":"app","attributes":{"superuser":false,"inherit":true,"createrole":false,"createdb":false,"canlogin":true,"replication":false,"bypassrls":false},"memberships":[]}]'
  --set-string sourceProfile.expectedMigrationVersion=head
  --set-json 'sourceProfile.minimumRowCounts={"categories":1,"images":1,"source_images":1,"users":1}'
  --set-json 'sourceProfile.syntheticRow={"id":"1","email_sha256":"faa296d58b7dcae9eec26d1991a5e3cc322ea91f0e668c0a720642817d7b0469"}'
  --set sourceStatePolicy.missingCount=39
  --set sourceStatePolicy.orphanCount=3
  --set-string sourceStatePolicy.sha256=958b1dc2dca298c56fd96dd80b6c694144905e22c00c4b3ca9d2c59c3b666083
  --set objectStore.enabled=true
  --set-string objectStore.destinationPath=https://restoretest.blob.core.windows.net/hriv-backup
)

# Lint with both defaults and a complete schema-valid reviewed profile.
helm lint charts/restore-validation >/dev/null
helm lint charts/restore-validation "${restore_validation_helm_args[@]}" >/dev/null
restore_validation_manifest="$(helm template test charts/restore-validation \
  "${restore_validation_helm_args[@]}")"
restore_validation_state="$(extract_top_level_yaml_doc \
  "$restore_validation_manifest" "ConfigMap" "hriv-restore-validation-state")"
restore_validation_lease="$(extract_top_level_yaml_doc \
  "$restore_validation_manifest" "Lease" "hriv-restore-validation")"
restore_validation_children="$(extract_top_level_yaml_doc \
  "$restore_validation_manifest" "ConfigMap" "hriv-restore-validation-child-templates-v9")"
restore_validation_profile="$(extract_top_level_yaml_doc \
  "$restore_validation_manifest" "ConfigMap" "hriv-restore-validation-source-profile-v9")"
restore_validation_policy="$(extract_top_level_yaml_doc \
  "$restore_validation_manifest" "ConfigMap" "hriv-restore-validation-source-state-policy-v9")"
restore_validation_role="$(extract_top_level_yaml_doc \
  "$restore_validation_manifest" "Role" "hriv-restore-validation-orchestrator")"
restore_validation_default_deny="$(extract_top_level_yaml_doc \
  "$restore_validation_manifest" "NetworkPolicy" "hriv-restore-validation-default-deny")"
restore_validation_quota="$(extract_top_level_yaml_doc \
  "$restore_validation_manifest" "ResourceQuota" "hriv-restore-validation")"
restore_validation_limits="$(extract_top_level_yaml_doc \
  "$restore_validation_manifest" "LimitRange" "hriv-restore-validation")"
for version in v1 v2 v3 v4 v5 v6 v7; do
  assert_not_contains "$restore_validation_manifest" "hriv-restore-validation-controller-${version}" \
    "${version} controller ConfigMap must be unreferenced after the atomic v8 upgrade"
  assert_not_contains "$restore_validation_manifest" "hriv-restore-validation-source-profile-${version}" \
    "${version} profile ConfigMap must be unreferenced after the atomic v8 upgrade"
  assert_not_contains "$restore_validation_manifest" "hriv-restore-validation-source-state-policy-${version}" \
    "${version} policy ConfigMap must be unreferenced after the atomic v8 upgrade"
  assert_not_contains "$restore_validation_manifest" "hriv-restore-validation-child-templates-${version}" \
    "${version} templates ConfigMap must be unreferenced after the atomic v8 upgrade"
done

# Parse the outer manifests and all embedded profile/policy/template documents with
# real YAML/JSON parsers rather than treating indentation or quoting as sufficient.
ruby -ryaml -rjson -e '
  docs = YAML.load_stream(STDIN.read).compact
  by_name = docs.to_h { |doc| [[doc["kind"], doc.dig("metadata", "name")], doc] }
  profile = JSON.parse(by_name.fetch(["ConfigMap", "hriv-restore-validation-source-profile-v9"]).fetch("data").fetch("profile.json"))
  policy = JSON.parse(by_name.fetch(["ConfigMap", "hriv-restore-validation-source-state-policy-v9"]).fetch("data").fetch("policy.json"))
  templates = YAML.safe_load(by_name.fetch(["ConfigMap", "hriv-restore-validation-child-templates-v9"]).fetch("data").fetch("templates.yaml"), aliases: true)
  raise "profile identity drift" unless profile.values_at("source_cluster", "external_cluster", "database", "owner", "server_name", "object_store") == ["pg-core", "pg-core-source", "app", "app", "pg-core", "hriv-restore-validation-pg-core"]
  raise "policy structure drift" unless policy == {"missing_count" => 39, "orphan_count" => 3, "policy_version" => 1, "source_state_sha256" => "958b1dc2dca298c56fd96dd80b6c694144905e22c00c4b3ca9d2c59c3b666083"}
  target = templates.dig("cnpg_cluster", "spec", "bootstrap", "recovery", "recoveryTarget")
  raise "CNPG target drift" unless target == {"backupID" => "CONTROLLER_BOUND_BACKUP_ID", "targetLSN" => "CONTROLLER_BOUND_TARGET_LSN", "targetTLI" => "CONTROLLER_BOUND_TARGET_TLI"}
  selection_env = templates.dig("selection_job", "spec", "template", "spec", "containers", 0, "env").to_h { |e| [e["name"], e] }
  raise "selection barman env drift" unless selection_env["BARMAN_DESTINATION_PATH"] == {"name" => "BARMAN_DESTINATION_PATH", "value" => "https://restoretest.blob.core.windows.net/hriv-backup"} && selection_env["BARMAN_SERVER_NAME"] == {"name" => "BARMAN_SERVER_NAME", "value" => "pg-core"} && selection_env.dig("BARMAN_ACCOUNT_NAME", "valueFrom", "secretKeyRef") == {"name" => "hriv-restore-validation-barman-read", "key" => "storage_account_name"} && selection_env.dig("BARMAN_SAS_TOKEN", "valueFrom", "secretKeyRef") == {"name" => "hriv-restore-validation-barman-read", "key" => "storage_sas_token"}
  restore_env = templates.dig("source_restore_job", "spec", "template", "spec", "containers", 0, "env").map { |e| e["name"] }
  raise "restore child must not mount barman credentials" if (restore_env & ["BARMAN_DESTINATION_PATH", "BARMAN_SERVER_NAME", "BARMAN_ACCOUNT_NAME", "BARMAN_SAS_TOKEN"]).any?
  inherited = templates.dig("cnpg_cluster", "spec", "inheritedMetadata", "labels")
  raise "CNPG inherited labels drift" unless inherited == {"app.kubernetes.io/managed-by" => "hriv-restore-validation", "hriv.bcit.ca/restore-validation-role" => "cnpg"}
' <<<"$restore_validation_manifest"

# When the restore-validation environment is installed, additionally run the
# component's own strict parsers over exactly the rendered documents.
if [[ -x restore-validation/.venv/bin/python ]] && \
    restore-validation/.venv/bin/python -c 'import yaml' >/dev/null 2>&1; then
  PYTHONPATH=restore-validation restore-validation/.venv/bin/python -c '
import sys, yaml
from hriv_restore_validation.models import SourcePolicy, SourceProfile, Templates
docs = [item for item in yaml.safe_load_all(sys.stdin.read()) if item]
config_maps = {item["metadata"]["name"]: item.get("data", {}) for item in docs if item.get("kind") == "ConfigMap"}
profile = SourceProfile.parse(config_maps["hriv-restore-validation-source-profile-v9"]["profile.json"])
SourcePolicy.parse(config_maps["hriv-restore-validation-source-state-policy-v9"]["policy.json"])
Templates.parse(config_maps["hriv-restore-validation-child-templates-v9"]["templates.yaml"], profile)
' <<<"$restore_validation_manifest"
fi

if grep -Eq '^data:' <<<"$restore_validation_state"; then
  fail "restore-validation state ConfigMap must start without runtime data"
fi
assert_contains "$restore_validation_state" "helm.sh/resource-policy: keep" \
  "restore-validation state ConfigMap must survive Helm pruning"
assert_contains "$restore_validation_state" "kustomize.toolkit.fluxcd.io/prune: disabled" \
  "restore-validation state ConfigMap must survive Flux pruning"
assert_contains "$restore_validation_lease" "spec: {}" \
  "restore-validation Lease must start without coordination fields"
assert_contains "$restore_validation_lease" "helm.sh/resource-policy: keep" \
  "restore-validation Lease must survive Helm pruning"
assert_contains "$restore_validation_lease" "kustomize.toolkit.fluxcd.io/prune: disabled" \
  "restore-validation Lease must survive Flux pruning"
assert_contains "$restore_validation_quota" 'count/jobs.batch: "32"' \
  "restore-validation must enforce the bounded Job quota"
assert_contains "$restore_validation_quota" 'count/configmaps: "32"' \
  "restore-validation must retain bounded immutable ConfigMap generations"
assert_contains "$restore_validation_quota" 'count/persistentvolumeclaims: "8"' \
  "restore-validation must enforce the bounded PVC quota"
assert_contains "$restore_validation_quota" 'requests.storage: 320Gi' \
  "restore-validation must reserve bounded recovery storage"
assert_contains "$restore_validation_quota" 'requests.memory: 6Gi' \
  "restore-validation requests must fit the namespace memory guardrail"
assert_contains "$restore_validation_quota" 'limits.memory: 8Gi' \
  "restore-validation must align with the namespace memory ceiling"
assert_contains "$restore_validation_limits" 'type: PersistentVolumeClaim' \
  "restore-validation must bound individual recovery PVCs"
assert_contains "$restore_validation_limits" 'storage: 200Gi' \
  "restore-validation must permit the reviewed 160Gi stable source PVC while retaining a bounded cap"
if grep -Eq '^kind: Secret$' <<<"$restore_validation_manifest"; then
  fail "restore-validation chart must never create a Secret"
fi
if grep -Eq '^kind: CronJob$' <<<"$restore_validation_manifest"; then
  fail "#1251 restore-validation chart must not render scheduling CronJobs"
fi
assert_not_contains "$restore_validation_manifest" "status-exporter" \
  "#1251 restore-validation chart must not render the later status exporter"
assert_not_contains "$restore_validation_manifest" "reaper" \
  "#1251 restore-validation chart must not render later cleanup/reaper workloads"
assert_not_contains "$restore_validation_manifest" "name: hriv-restore-validation-invoke" \
  "restore-validation invocation Job must remain disabled by default"
assert_contains "$restore_validation_default_deny" "podSelector: {}" \
  "restore-validation must render namespace-wide default deny"
assert_contains "$restore_validation_default_deny" "policyTypes: [Ingress, Egress]" \
  "restore-validation default deny must cover ingress and egress"
assert_not_contains "$restore_validation_manifest" "approved-egress" \
  "#1251 must not render an arbitrary generic egress escape"
assert_not_contains "$restore_validation_manifest" "0.0.0.0/0" \
  "restore-validation must never render global IPv4 egress"
assert_not_contains "$restore_validation_manifest" "::/0" \
  "disabled restore-validation defaults must never render global IPv6 egress"

restore_validation_operational_manifest="$(helm template test charts/restore-validation \
  "${restore_validation_helm_args[@]}" \
  --set operational.enabled=true \
  --set-string operational.egressProxy.allowedConnectHosts[0]=reviewedaccount.blob.core.windows.net:443)"
restore_validation_weekly="$(extract_top_level_yaml_doc \
  "$restore_validation_operational_manifest" "CronJob" "hriv-restore-validation-weekly")"
restore_validation_on_demand="$(extract_top_level_yaml_doc \
  "$restore_validation_operational_manifest" "CronJob" "hriv-restore-validation-on-demand")"
restore_validation_cleanup="$(extract_top_level_yaml_doc \
  "$restore_validation_operational_manifest" "CronJob" "hriv-restore-validation-cleanup")"
assert_contains "$restore_validation_weekly" 'schedule: "0 11 * * 0"' \
  "weekly restore validation must use the reviewed UTC schedule"
assert_contains "$restore_validation_weekly" 'suspend: true' \
  "weekly restore validation must begin suspended for latest-first acceptance"
assert_contains "$restore_validation_weekly" 'concurrencyPolicy: Forbid' \
  "weekly restore validation must forbid concurrency"
assert_contains "$restore_validation_operational_manifest" 'image: "envoyproxy/envoy:v1.39.1@sha256:57e14a549d7bd43c8d3f6d03e8cfa653e037d4b38e133acd9b54f38c524401b4"' \
  "operational restore validation must pin the reviewed Envoy digest"
assert_contains "$restore_validation_operational_manifest" 'reviewedaccount.blob.core.windows.net:443' \
  "Envoy must contain the exact reviewed Azure CONNECT authority"
assert_not_contains "$restore_validation_operational_manifest" 'domains: ["*"]' \
  "Envoy must not contain a wildcard virtual host"
assert_not_contains "$restore_validation_operational_manifest" 'name: HTTP_PROXY' \
  "Azure readers and CNPG must use HTTPS_PROXY only"
assert_contains "$restore_validation_operational_manifest" 'cidr: 10.43.0.1/32' \
  "orchestrator and cleanup API egress must use the fixed service IP"
assert_contains "$restore_validation_operational_manifest" 'cidr: 0.0.0.0/0' \
  "only the selected Envoy proxy policy may receive broad TCP/443 egress"
assert_contains "$restore_validation_on_demand" 'suspend: true' \
  "on-demand restore validation must remain suspended"
assert_contains "$restore_validation_cleanup" 'args: [cleanup-retained]' \
  "manual cleanup must expose only the fixed retained-state command"
assert_not_contains "$restore_validation_weekly" 'ttlSecondsAfterFinished' \
  "weekly evidence must use CronJob history rather than TTL deletion"
assert_contains "$restore_validation_on_demand" 'ttlSecondsAfterFinished: 604800' \
  "standalone on-demand Jobs must keep a seven-day native evidence TTL"
assert_contains "$restore_validation_cleanup" 'ttlSecondsAfterFinished: 604800' \
  "standalone cleanup Jobs must keep a seven-day native evidence TTL"
assert_contains "$restore_validation_operational_manifest" 'kind: PrometheusRule' \
  "operational restore validation must render its one native alert rule"
assert_occurrences "$restore_validation_operational_manifest" 'alert: HRIVCoreRestoreValidationUnhealthy' 1 \
  "operational restore validation must render exactly one fixed alert"
assert_contains "$restore_validation_operational_manifest" 'for: 15m' \
  "restore-validation alert must wait fifteen minutes"
assert_contains "$restore_validation_operational_manifest" 'kube_cronjob_created' \
  "restore-validation never-successful alert must use CronJob age"
assert_contains "$restore_validation_operational_manifest" 'kube_cronjob_status_last_successful_time' \
  "restore-validation overdue alert must use weekly native success"
assert_contains "$restore_validation_operational_manifest" 'kube_job_status_failed' \
  "restore-validation alert must cover failed validation and cleanup Jobs"
assert_contains "$restore_validation_operational_manifest" 'kube_job_status_succeeded' \
  "restore-validation alert must let a newer same-trigger success clear a retained failure"
assert_contains "$restore_validation_operational_manifest" 'kube_job_status_start_time' \
  "restore-validation alert must compare retained Job chronology"
assert_contains "$restore_validation_operational_manifest" 'max by (namespace, trigger)' \
  "restore-validation alert must compare failures within each trigger family"
assert_not_contains "$restore_validation_operational_manifest" 'max(kube_job_status_failed' \
  "restore-validation alert must not fire forever on any retained failed Job"
ruby -ryaml -e '
  docs = YAML.load_stream(STDIN.read).compact
  policies = docs.select { |doc| doc["kind"] == "NetworkPolicy" }.to_h { |doc| [doc.dig("metadata", "name"), doc.fetch("spec")] }
  roles = ->(name, direction) { policies.fetch(name).fetch(direction).flat_map { |rule| rule.fetch(direction == "egress" ? "to" : "from", []) }.map { |peer| peer.dig("podSelector", "matchExpressions", 0, "values") }.compact.flatten.sort }
  raise "database clients widened" unless roles.call("hriv-restore-validation-database-clients", "egress") == [] && policies.fetch("hriv-restore-validation-database-clients").dig("podSelector", "matchExpressions", 0, "values").sort == %w[consistency db-validation]
  raise "Azure reader proxy access widened" unless policies.fetch("hriv-restore-validation-azure-readers").dig("podSelector", "matchExpressions", 0, "values").sort == %w[cnpg selection source-restore]
  raise "proxy ingress widened" unless roles.call("hriv-restore-validation-proxy-ingress", "ingress") == %w[cnpg selection source-restore]
  raise "CNPG database ingress widened" unless roles.call("hriv-restore-validation-database-ingress", "ingress") == %w[consistency db-validation]
  status = policies.fetch("hriv-restore-validation-cnpg-operator-status")
  status_peer = status.dig("ingress", 0, "from", 0)
  raise "CNPG operator status ingress widened" unless status.dig("podSelector", "matchLabels") == {"hriv.bcit.ca/restore-validation-role" => "cnpg"} && status_peer.dig("namespaceSelector", "matchLabels") == {"kubernetes.io/metadata.name" => "cnpg-system"} && status_peer.dig("podSelector", "matchLabels") == {"app.kubernetes.io/instance" => "cnpg-operator", "app.kubernetes.io/name" => "cloudnative-pg"} && status.dig("ingress", 0, "ports") == [{"protocol" => "TCP", "port" => 8000}]
  api_values = policies.fetch("hriv-restore-validation-api").dig("podSelector", "matchExpressions", 0, "values").sort
  raise "orchestrator API selector drift" unless api_values == %w[cleanup orchestrator]
  broad = policies.select { |_name, spec| spec.fetch("egress", []).any? { |rule| rule.fetch("to", []).any? { |peer| peer.dig("ipBlock", "cidr") == "0.0.0.0/0" } } }.keys
  raise "blanket namespace egress" unless broad == ["hriv-restore-validation-proxy-egress"]
' <<<"$restore_validation_operational_manifest"
ruby -ryaml -e '
  outer = YAML.safe_load(STDIN.read)
  templates = YAML.safe_load(outer.fetch("data").fetch("templates.yaml"), aliases: true)
  %w[db_validation_job consistency_job].each do |name|
    env = templates.dig(name, "spec", "template", "spec", "containers", 0, "env") || []
    raise "#{name} must not use proxy" if env.any? { |item| %w[HTTP_PROXY HTTPS_PROXY].include?(item["name"]) }
  end
' <<<"$restore_validation_children"

for image_value in images.orchestrator images.backupChild images.postgresql; do
  if restore_validation_bad_image_output="$(helm template test charts/restore-validation \
    "${restore_validation_helm_args[@]}" \
    --set-string "${image_value}=registry.example/unpinned:latest" 2>&1)"; then
    fail "expected ${image_value} without a sha256 digest to be rejected"
  fi
  if ! grep -Eiq 'must be digest-pinned|tag plus sha256 digest|does not match (the )?pattern|doesn.t match (the )?pattern' <<<"$restore_validation_bad_image_output"; then
    fail "restore-validation chart should explain the digest requirement for ${image_value}"
  fi
done

restore_validation_long_tag="$(printf 'a%.0s' {1..129})"
restore_validation_bad_postgres_images=(
  "registry.example/postgresql@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
  "registry.example/postgresql::@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
  "registry.example/postgresql:17:latest@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
  "registry.example/postgresql:-17@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
  "registry.example/postgresql:${restore_validation_long_tag}@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
  "registry.example/PostgreSQL:17@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
)
for bad_postgres_image in "${restore_validation_bad_postgres_images[@]}"; do
  if restore_validation_bad_postgres_output="$(helm template test charts/restore-validation \
    "${restore_validation_helm_args[@]}" \
    --set-string "images.postgresql=${bad_postgres_image}" 2>&1)"; then
    fail "expected invalid images.postgresql to be rejected: ${bad_postgres_image}"
  fi
  if ! grep -Eiq 'tag plus sha256 digest|does not match (the )?pattern|doesn.t match (the )?pattern' <<<"$restore_validation_bad_postgres_output"; then
    fail "restore-validation chart should explain the PostgreSQL tag requirement"
  fi
done

restore_validation_strict_schema_cases=(
  'sourceProfile.requiredDatabaseInventory=[{"name":"app","owner":"app","allow_connections":true,"unexpected":true}]'
  'sourceProfile.requiredStaticRoleInventory=[{"name":"app","attributes":{"superuser":false,"inherit":true,"createrole":false,"createdb":false,"canlogin":true,"replication":false,"bypassrls":false,"unexpected":true},"memberships":[]}]'
  'sourceStatePolicy={"missingCount":39,"orphanCount":3,"sha256":"958b1dc2dca298c56fd96dd80b6c694144905e22c00c4b3ca9d2c59c3b666083","unexpected":true}'
  'sourceProfile.syntheticRow={"id":"1","email_sha256":"faa296d58b7dcae9eec26d1991a5e3cc322ea91f0e668c0a720642817d7b0469","unexpected":true}'
)
for override in "${restore_validation_strict_schema_cases[@]}"; do
  if helm template test charts/restore-validation \
    "${restore_validation_helm_args[@]}" --set-json "$override" >/dev/null 2>&1; then
    fail "restore-validation schema must reject unknown nested inventory/policy/profile keys: $override"
  fi
done

restore_validation_child_job_count="$(grep -Fc -- "kind: Job" <<<"$restore_validation_children")"
restore_validation_child_no_token_count="$(grep -Fc -- "automountServiceAccountToken: false" <<<"$restore_validation_children")"
restore_validation_child_backoff_count="$(grep -Fc -- "backoffLimit: 0" <<<"$restore_validation_children")"
[[ "$restore_validation_child_job_count" -gt 0 ]] || \
  fail "#1251 fixed child ConfigMap must contain at least one Job template"
[[ "$restore_validation_child_no_token_count" -eq "$restore_validation_child_job_count" ]] || \
  fail "every #1251 fixed child Job template must disable service-account token automount"
assert_not_contains "$restore_validation_children" "automountServiceAccountToken: true" \
  "no fixed restore-validation child template may mount a Kubernetes API token"
assert_not_contains "$restore_validation_children" "ttlSecondsAfterFinished" \
  "restore-validation child Jobs must retain evidence instead of using TTL cleanup"
[[ "$restore_validation_child_backoff_count" -eq "$restore_validation_child_job_count" ]] || \
  fail "every #1251 fixed child Job template must set backoffLimit: 0"
assert_contains "$restore_validation_children" "targetLSN: CONTROLLER_BOUND_TARGET_LSN" \
  "CNPG child template must reserve the controller-bound exact target LSN"
assert_contains "$restore_validation_children" "targetTLI: CONTROLLER_BOUND_TARGET_TLI" \
  "CNPG child template must reserve the controller-bound derived decimal timeline"
assert_not_contains "$restore_validation_children" "targetTimeline" \
  "CNPG CRD uses recoveryTarget.targetTLI, never targetTimeline"
assert_contains "$restore_validation_children" "source: pg-core-source" \
  "CNPG recovery must use the exact external source name"
assert_contains "$restore_validation_children" "name: pg-core-source" \
  "CNPG externalClusters must use the exact source name"
assert_contains "$restore_validation_children" "barmanObjectName: hriv-restore-validation-pg-core" \
  "CNPG external source must use the exact ObjectStore name"
assert_contains "$restore_validation_children" "serverName: pg-core" \
  "CNPG external source must use the exact Barman server name"
assert_contains "$restore_validation_children" 'storageClassName: "longhorn"' \
  "source restore PVC must bind the approved Longhorn storage class"
assert_contains "$restore_validation_children" 'storageClass: "longhorn"' \
  "recovered CNPG storage must bind the approved Longhorn storage class"
assert_contains "$restore_validation_children" 'bcit.ca/longhorn-storage: "true"' \
  "recovered CNPG must schedule only on approved storage-labelled nodes"
assert_occurrences "$restore_validation_children" "name: AZURE_READ_SAS_URL" 2 \
  "selection and restore children must receive the fixed read-SAS environment variable"
assert_occurrences "$restore_validation_children" "key: azureReadSasUrl" 2 \
  "selection and restore children must use the exact external Secret key"
assert_contains "$restore_validation_profile" '"database": "app"' \
  "restore-validation source profile must fix the CNPG bootstrap database to app"
assert_contains "$restore_validation_profile" '"owner": "app"' \
  "restore-validation source profile must fix the CNPG bootstrap owner to app"
assert_not_contains "$restore_validation_profile" "expectedFenceGeneration" \
  "dynamic fence generation must not be static profile evidence"
assert_not_contains "$restore_validation_manifest" "db.sql" \
  "restore-validation must use physical CNPG recovery and never db.sql"

restore_validation_controller_source="$(< restore-validation/hriv_restore_validation/controller.py)"
assert_contains "$restore_validation_controller_source" '["restore-filesystem-stateless", selected["snapshot_name"], "--data-dir", "/restore/data", "--expected-recovery-set-id", selected["recovery_set_id"], "--expected-manifest-sha256", selected["manifest_sha256"]]' \
  "controller must bind the exact snapshot, recovery-set, manifest digest, and /restore/data target"

if grep -Eq '^kind: ClusterRole$' <<<"$restore_validation_manifest"; then
  fail "restore-validation chart must use namespace-scoped Roles only"
fi
if grep -Eq '^kind: ClusterRoleBinding$' <<<"$restore_validation_manifest"; then
  fail "restore-validation chart must not create cluster-scoped bindings"
fi
assert_not_contains "$restore_validation_role" '"*"' \
  "restore-validation RBAC must not use wildcard API groups, resources, or verbs"
if grep -Eqi 'secrets|nodes|namespaces|longhorn|namespace: (hriv|postgres)$' <<<"$restore_validation_role"; then
  fail "restore-validation RBAC must not grant Secret, cluster inventory, Longhorn, or production access"
fi
assert_contains "$restore_validation_role" "resources: [services]" \
  "controller must be able to track CNPG-generated Services"
assert_contains "$restore_validation_role" "verbs: [get, list, delete]" \
  "dynamic CNPG Service tracking must be limited to get/list/delete"

if restore_validation_missing_object_store="$(helm template test charts/restore-validation \
  "${restore_validation_helm_args[@]}" \
  --set objectStore.enabled=false \
  --set operational.enabled=true \
  --set-string operational.egressProxy.allowedConnectHosts[0]=reviewedaccount.blob.core.windows.net:443 2>&1)"; then
  fail "operational mode without objectStore.enabled must be rejected"
fi
assert_contains "$restore_validation_missing_object_store" "requires objectStore.enabled=true" \
  "operational mode must explicitly require the Barman ObjectStore"
if helm template test charts/restore-validation \
  "${restore_validation_helm_args[@]}" \
  --set operational.enabled=true >/dev/null 2>&1; then
  fail "operational mode without an exact Azure CONNECT host must be rejected"
fi
if helm template test charts/restore-validation \
  "${restore_validation_helm_args[@]}" \
  --set controller.maxRetainedRuns=2 \
  --set operational.enabled=true \
  --set-string operational.egressProxy.allowedConnectHosts[0]=reviewedaccount.blob.core.windows.net:443 >/dev/null 2>&1; then
  fail "operational mode must require maxRetainedRuns exactly one"
fi

# ── Counting worker (#1666) ─────────────────────────────────────

# Default off: nothing counting-related renders.
backend_counting_default_manifest="$(helm template test charts/backend)"
assert_not_contains "$backend_counting_default_manifest" "counting-worker" \
  "counting worker must render nothing when countingWorker.enabled is false"
assert_not_contains "$backend_counting_default_manifest" "name: COUNTING_ENABLED" \
  "COUNTING_ENABLED is retired — nothing renders the flag (#1859)"
assert_contains "$backend_counting_default_manifest" "name: COUNTING_MAX_PIXELS" \
  "API deployment must render the counting budget env vars"
assert_contains "$backend_counting_default_manifest" "name: COUNTING_CLASSICAL_MAX_PIXELS" \
  "API deployment must render COUNTING_CLASSICAL_MAX_PIXELS"
assert_contains "$backend_counting_default_manifest" "name: COUNTING_NUCLEI_OUTLINER" \
  "API deployment must render COUNTING_NUCLEI_OUTLINER (pre-flight budget follows the worker outliner)"
assert_contains "$backend_counting_default_manifest" 'value: "2000000"' \
  "COUNTING_CLASSICAL_MAX_PIXELS must default to 2000000 on the API"
assert_contains "$backend_counting_default_manifest" "name: COUNTING_MAX_OBJECTS" \
  "API deployment must render COUNTING_MAX_OBJECTS"

# Enabled: Deployment with the counting image, env, readOnly tiles mount,
# no DB secret.
backend_counting_manifest="$(helm template test charts/backend \
  --set redis.enabled=true \
  --set persistence.enabled=true \
  --set persistence.tiles.accessModes[0]=ReadWriteMany \
  --set countingWorker.enabled=true)"
backend_counting_deployment="$(extract_yaml_doc "$backend_counting_manifest" "Deployment" "test-hriv-backend-counting-worker")"
assert_contains "$backend_counting_deployment" "ghcr.io/bcit-tlu/hriv/hriv-counting-worker:" \
  "counting worker must use the hriv-counting-worker image"
assert_contains "$backend_counting_deployment" 'command: ["opentelemetry-instrument", "arq", "app.counting.worker.CountingWorkerSettings"]' \
  "counting worker must run the counting arq queue"
assert_contains "$backend_counting_deployment" "readOnly: true" \
  "counting worker tiles mount must be read-only"
assert_contains "$backend_counting_deployment" "name: COUNTING_TORCH_THREADS" \
  "counting worker must render COUNTING_TORCH_THREADS"
assert_contains "$backend_counting_deployment" "name: COUNTING_NUCLEI_OUTLINER" \
  "counting worker must render COUNTING_NUCLEI_OUTLINER"
assert_contains "$backend_counting_deployment" "name: COUNTING_CLASSICAL_MAX_PIXELS" \
  "counting worker must render COUNTING_CLASSICAL_MAX_PIXELS"
assert_contains "$backend_counting_deployment" 'value: "2000000"' \
  "COUNTING_CLASSICAL_MAX_PIXELS must be 2000000 on the counting worker"
assert_contains "$backend_counting_deployment" "name: REDIS_URL" \
  "counting worker needs the arq Redis URL"
assert_not_contains "$backend_counting_deployment" "postgres-db-credentials" \
  "counting worker must not receive database credentials"
assert_not_contains "$backend_counting_deployment" "source-images" \
  "counting worker must not mount the source-images volume"
assert_contains "$backend_counting_deployment" "runAsUser: 10001" \
  "counting worker must run as the image's non-root uid"
assert_contains "$backend_counting_deployment" 'command: ["arq", "--check", "app.counting.worker.CountingWorkerSettings"]' \
  "counting worker liveness must check the counting health key"

# Guard rails.
if counting_no_redis_output="$(helm template test charts/backend \
  --set persistence.enabled=true \
  --set persistence.tiles.accessModes[0]=ReadWriteMany \
  --set countingWorker.enabled=true 2>&1)"; then
  fail "countingWorker.enabled without redis.enabled must be rejected"
fi
assert_contains "$counting_no_redis_output" "requires redis.enabled" \
  "counting worker without Redis must be rejected with a clear message"
if counting_no_pvc_output="$(helm template test charts/backend \
  --set redis.enabled=true \
  --set countingWorker.enabled=true 2>&1)"; then
  fail "countingWorker.enabled without persistence must be rejected"
fi
assert_contains "$counting_no_pvc_output" "requires persistence.enabled" \
  "counting worker without persistence must be rejected with a clear message"
if counting_rwo_output="$(helm template test charts/backend \
  --set redis.enabled=true \
  --set persistence.enabled=true \
  --set persistence.tiles.accessModes[0]=ReadWriteOnce \
  --set countingWorker.enabled=true 2>&1)"; then
  fail "countingWorker.enabled with an RWO tiles PVC must be rejected"
fi
assert_contains "$counting_rwo_output" "ReadWriteMany" \
  "counting worker with an RWO tiles PVC must be rejected with a clear message"

# HPA on/off.
backend_counting_hpa_manifest="$(helm template test charts/backend \
  --set redis.enabled=true \
  --set persistence.enabled=true \
  --set persistence.tiles.accessModes[0]=ReadWriteMany \
  --set countingWorker.enabled=true \
  --set countingWorker.autoscaling.enabled=true)"
assert_contains "$backend_counting_hpa_manifest" "kind: HorizontalPodAutoscaler" \
  "counting worker autoscaling must render an HPA"
assert_contains "$backend_counting_hpa_manifest" "averageUtilization: 70" \
  "counting worker HPA must target 70% CPU"
assert_not_contains "$backend_counting_manifest" "HorizontalPodAutoscaler" \
  "counting worker HPA must not render when autoscaling is off"

# NetworkPolicy on.
backend_counting_netpol="$(extract_yaml_doc \
  "$(helm template test charts/backend \
    --set redis.enabled=true \
    --set persistence.enabled=true \
    --set persistence.tiles.accessModes[0]=ReadWriteMany \
    --set countingWorker.enabled=true \
    --set countingWorker.networkPolicy.enabled=true)" \
  "NetworkPolicy" "test-hriv-backend-counting-worker")"
assert_contains "$backend_counting_netpol" "policyTypes:" \
  "counting worker NetworkPolicy must exist"
assert_contains "$backend_counting_netpol" "- Egress" \
  "counting worker NetworkPolicy must restrict egress"
assert_contains "$backend_counting_netpol" "port: 6379" \
  "counting worker egress must allow Redis"
assert_contains "$backend_counting_netpol" "protocol: UDP" \
  "counting worker egress must allow DNS"

slot_tiles_config="$(helm template test charts/backend --set tiles.enabled=true --set persistence.enabled=true)"
assert_contains "$slot_tiles_config" '~^/api/tiles/[0-9]+/collection_slots/[0-9]+\.jpg$ $uri;' \
  "slot thumbnail auth must be isolated by exact URI, not shared tile class"

echo "Helm chart regression checks passed."
