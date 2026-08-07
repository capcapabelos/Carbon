#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
# infra/gke/f5-exchange.sh
#
# F5·a · El exchange de FTE — bucket, identidad y credencial.
# Approach: docs/architecture/f5-fte-autoescalado-approach.md
# Runbook:  docs/runbooks/trino-absorcion.md §7
#
# ── POR QUÉ ESTO EXISTE COMO SCRIPT ───────────────────────────────────────────
# Igual que `carbon-compute.sh`: porque el cluster se borra entre sesiones para
# no pagarlo (P3 del doc de coste), y rehacerlo tiene que ser un comando. El
# bucket y la SA sobreviven al cluster; el Secret de Kubernetes NO — ése hay que
# rehacerlo cada vez que se recrea el cluster.
#
# ── ⚠️ LO QUE ESTE SCRIPT ADMITE, Y HAY QUE DECIRLO EN VOZ ALTA ───────────────
# Crea **una credencial estática durable** (claves HMAC). No es un descuido: es
# la única forma que hay. Medido en el código de Trino 470 *y* 483:
#
#   FileSystemExchangeModule:
#       CompatibilityMode mode = scheme.equals("gs") ? GCP : AWS;
#
# ⇒ para `gs://`, Trino NO usa el filesystem GCS nativo (que sí cae a
# `GoogleCredentials.getApplicationDefault()` y por tanto funcionaría con
# Workload Identity). Usa el **cliente S3 contra la API de interoperabilidad de
# GCS**, y sus credenciales salen de `StaticCredentialsProvider`.
#
# El §5 del runbook dice «cero secretos durables donde haya federación». Con F5
# eso deja de ser cierto, y la mitigación es acotar, no esconder:
#
#   · SA **dedicada**, que no se usa para nada más
#   · `roles/storage.objectAdmin` **sólo sobre este bucket** — ningún rol de
#     proyecto
#   · el bucket guarda **shuffle efímero**: ni una tabla de ningún inquilino
#   · lifecycle de **1 día**: lo que se filtrase caduca solo
#
# ── USO ───────────────────────────────────────────────────────────────────────
#     bash infra/gke/f5-exchange.sh            # idempotente
# ═══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

PROJECT="${PROJECT:-trino-k8s}"
REGION="${REGION:-europe-west1}"
BUCKET="${BUCKET:-carbon-trino-exchange}"
SA="trino-exchange@${PROJECT}.iam.gserviceaccount.com"
NS="${NS:-trino}"

# ── 1 · El bucket ─────────────────────────────────────────────────────────────
#
# ⭐ `--location europe-west1` NO es un detalle: es LA razón de que el exchange
# no vaya a R2. Son datos intermedios de cada shuffle, y ahí manda la latencia.
# R2 vive en WEUR y el cluster en europe-west1 ⇒ mandarlos a R2 sería cruzar de
# nube en cada etapa de cada query, para escribir algo que se borra al terminar.
#
# ⚠️ Y NO va bajo el prefijo de ningún inquilino ni dentro del warehouse: son
# datos de todas las queries de todos. Bajo `warehouse/` quedarían al alcance de
# una credencial acuñada para una tabla.
echo "▸ bucket…"
gcloud storage buckets describe "gs://${BUCKET}" --project "$PROJECT" >/dev/null 2>&1 \
  || gcloud storage buckets create "gs://${BUCKET}" \
       --project "$PROJECT" --location "$REGION" --uniform-bucket-level-access

# ── 2 · El lifecycle ──────────────────────────────────────────────────────────
#
# Trino limpia lo suyo al terminar cada query. Lo que NO limpia es lo que deja
# una query que muere a medias — y con FTE + Spot, morir a medias es el caso
# normal, no el excepcional. Sin esta regla el bucket **crece sin techo**, que es
# el cabo suelto que el §6 de trino-gke-coste.md dejó anotado.
#
# 1 día, no «unos pocos»: el shuffle vive minutos.
echo "▸ lifecycle (1 día)…"
LC="$(mktemp)"; trap 'rm -f "$LC"' EXIT
cat > "$LC" <<'JSON'
{"lifecycle":{"rule":[
  {"action":{"type":"Delete"},"condition":{"age":1}},
  {"action":{"type":"AbortIncompleteMultipartUpload"},"condition":{"age":1}}
]}}
JSON
gcloud storage buckets update "gs://${BUCKET}" --lifecycle-file="$LC"

# ── 3 · La identidad, y su permiso ACOTADO ────────────────────────────────────
echo "▸ service account…"
gcloud iam service-accounts describe "$SA" --project "$PROJECT" >/dev/null 2>&1 \
  || gcloud iam service-accounts create trino-exchange --project "$PROJECT" \
       --display-name "Trino FTE exchange (HMAC)"

# El binding va **al bucket**, no al proyecto. Es la diferencia entre «puede
# escribir el shuffle» y «puede escribir en todo Cloud Storage».
echo "▸ IAM sobre el bucket (no sobre el proyecto)…"
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" \
  --member="serviceAccount:${SA}" --role=roles/storage.objectAdmin >/dev/null

# ── 4 · Las claves HMAC ───────────────────────────────────────────────────────
#
# ⚠️ El secreto sólo se muestra UNA VEZ, al crearlas. Si se pierde, no se
# recupera: se crean unas nuevas y se borran las viejas.
echo "▸ HMAC…"
if ! gcloud storage hmac list --project "$PROJECT" --format='value(serviceAccountEmail)' \
      2>/dev/null | grep -q "$SA"; then
  echo "  creando claves nuevas — apunta el secreto, no se vuelve a mostrar"
  gcloud storage hmac create "$SA" --project "$PROJECT"
else
  echo "  ya existen; si no tienes el secreto, bórralas y vuelve a crearlas:"
  echo "    gcloud storage hmac list --project $PROJECT"
  echo "    gcloud storage hmac update <ID> --deactivate && gcloud storage hmac delete <ID>"
fi

# ── 5 · El Secret de Kubernetes ───────────────────────────────────────────────
#
# El fichero ENTERO va en un Secret y no en un ConfigMap, porque lleva la clave
# dentro. Y llega al pod por un initContainer, no por `configOverrides`:
# Stackable 25.3 **descarta en silencio** cualquier fichero que no sea de su
# juego fijo. Ver el bloque F5·a de infra/gke/f1-trino.yaml.
#
# `exchange.s3.endpoint` es obligatorio: el cliente S3 hace `endpointOverride()`
# y sin él apuntaría a AWS.
cat <<EOF

─────────────────────────────────────────────────────────────────────────────
El Secret se crea a mano para no meter el secreto en una variable de entorno
que quede en el historial del shell:

kubectl apply -f - <<'YAML'
apiVersion: v1
kind: Secret
metadata: { name: trino-exchange-manager, namespace: ${NS} }
type: Opaque
stringData:
  exchange-manager.properties: |
    exchange-manager.name=filesystem
    exchange.base-directories=gs://${BUCKET}
    exchange.s3.endpoint=https://storage.googleapis.com
    exchange.s3.region=${REGION}
    exchange.s3.aws-access-key=<ACCESS_ID>
    exchange.s3.aws-secret-key=<SECRET>
YAML

Y después:  kubectl apply -f infra/gke/f1-trino.yaml
─────────────────────────────────────────────────────────────────────────────
EOF
