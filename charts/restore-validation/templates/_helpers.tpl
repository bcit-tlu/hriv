{{- define "hriv-restore-validation.name" -}}hriv-restore-validation{{- end -}}
{{- define "hriv-restore-validation.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/name: {{ include "hriv-restore-validation.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}
{{- define "hriv-restore-validation.digestImage" -}}
{{- if not (regexMatch "^[^[:space:]@]+@sha256:[0-9a-f]{64}$" .value) -}}{{- fail (printf "%s must be digest-pinned" .name) -}}{{- end -}}{{ .value }}
{{- end -}}
{{- define "hriv-restore-validation.taggedDigestImage" -}}
{{- if not (regexMatch "^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]+)?/([a-z0-9]+([._-][a-z0-9]+)*/)*[a-z0-9]+([._-][a-z0-9]+)*:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}@sha256:[0-9a-f]{64}$" .value) -}}{{- fail (printf "%s must use a tag plus sha256 digest" .name) -}}{{- end -}}{{ .value }}
{{- end -}}
{{- define "hriv-restore-validation.requireCompatibleImage" -}}
{{- $_ := include "hriv-restore-validation.taggedDigestImage" . -}}
{{- $tag := regexFind ":[^/:@]+@" .value | trimPrefix ":" | trimSuffix "@" -}}
{{- if not (regexMatch "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-rc\\.[0-9]{14}\\.g[0-9a-f]{7})?$" $tag) -}}
{{- fail (printf "%s must use an HRIV release or RC version tag with its digest" .name) -}}
{{- end -}}
{{- $base := regexReplaceAll "-rc[.].*$" $tag "" -}}
{{- if not (or (semverCompare (printf ">=%s" .minimum) $tag) (semverCompare (printf ">%s" .minimum) $base)) -}}
{{- fail (printf "%s must be %s or newer for the v9 restore profile and child protocol" .name .minimum) -}}
{{- end -}}
{{- end -}}
{{- define "hriv-restore-validation.validate" -}}
{{- $_ := include "hriv-restore-validation.digestImage" (dict "name" "images.orchestrator" "value" .Values.images.orchestrator) -}}
{{- $_ := include "hriv-restore-validation.digestImage" (dict "name" "images.backupChild" "value" .Values.images.backupChild) -}}
{{- $_ := include "hriv-restore-validation.taggedDigestImage" (dict "name" "images.postgresql" "value" .Values.images.postgresql) -}}
{{- if .Values.objectStore.enabled -}}{{- $_ := required "objectStore.destinationPath is required when enabled" .Values.objectStore.destinationPath -}}{{- if ne .Release.Namespace "hriv-restore-validation" -}}{{- fail "enabled ObjectStore requires namespace hriv-restore-validation" -}}{{- end -}}{{- end -}}
{{- $_ := include "hriv-restore-validation.digestImage" (dict "name" "operational.egressProxy.image" "value" .Values.operational.egressProxy.image) -}}
{{- if .Values.operational.enabled -}}
{{- if ne .Release.Namespace "hriv-restore-validation" -}}{{- fail "operational mode requires namespace hriv-restore-validation" -}}{{- end -}}
{{- if or (contains "example.invalid" .Values.images.orchestrator) (contains "example.invalid" .Values.images.backupChild) (contains "example.invalid" .Values.images.postgresql) -}}{{- fail "operational mode requires reviewed non-placeholder images" -}}{{- end -}}
{{- include "hriv-restore-validation.requireCompatibleImage" (dict "name" "images.orchestrator" "value" .Values.images.orchestrator "minimum" "0.2.1") -}}
{{- include "hriv-restore-validation.requireCompatibleImage" (dict "name" "images.backupChild" "value" .Values.images.backupChild "minimum" "0.17.2") -}}
{{- if not .Values.objectStore.enabled -}}{{- fail "operational mode requires objectStore.enabled=true" -}}{{- end -}}
{{- if ne .Values.operational.egressProxy.image "envoyproxy/envoy:v1.39.1@sha256:57e14a549d7bd43c8d3f6d03e8cfa653e037d4b38e133acd9b54f38c524401b4" -}}{{- fail "operational mode requires the reviewed Envoy v1.39.1 digest" -}}{{- end -}}
{{- end -}}
{{- end -}}
{{- define "hriv-restore-validation.childPodSecurityContext" -}}
runAsNonRoot: true
runAsUser: 65532
runAsGroup: 65532
fsGroup: 65532
fsGroupChangePolicy: OnRootMismatch
seccompProfile: {type: RuntimeDefault}
{{- end -}}
{{- define "hriv-restore-validation.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities: {drop: ["ALL"]}
{{- end -}}
