#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
# infra/gke/carbon-compute.sh
#
# T1 · El cluster de Kubernetes que hospeda Trino, como CÓDIGO.
# Runbook: docs/runbooks/trino-absorcion.md §2
#
# ── POR QUÉ EXISTE ────────────────────────────────────────────────────────────
# El primer intento se hizo por el formulario de la consola: una hora larga de
# decisiones, y al darle a Create GCP contestó
#
#     «Google Compute Engine does not have enough resources available
#      to fulfill request: europe-west1»
#
# Un *stockout* — falta de inventario en la zona, no un error de configuración.
# La respuesta correcta a eso es cambiar de zona y reintentar; con el formulario,
# eso significa rehacerlo todo a mano. Con esto, es cambiar `ZONA` y volver a
# ejecutar.
#
# Y hay un segundo motivo, más importante: **este cluster no tiene estado**. Su
# forma barata de existir es borrarlo cuando no se usa y recrearlo en cinco
# minutos — lo que sólo es viable si crearlo es un comando y no una tarde.
#
#     Cluster encendido 24/7 ......... ~$137/mes  ($73 fijos + ~$64 el nodo)
#     Cluster borrado entre sesiones .. $0
#
# ── USO ───────────────────────────────────────────────────────────────────────
#     bash infra/gke/carbon-compute.sh            # crea todo
#     ZONA=europe-west1-c bash infra/gke/carbon-compute.sh   # reintento tras stockout
#     MAQUINA=n2d-standard-2 bash …                          # otra familia si falta stock
#     BORRAR=trino-compute bash infra/gke/carbon-compute.sh  # borra el fallido antes
#
#   Y para apagar la factura entre sesiones de trabajo (el cluster NO tiene
#   estado; lo que importa vive en R2, Lakekeeper y Supabase):
#
#     gcloud container clusters delete carbon-compute --region europe-west1
#
#   La clave KMS, la cuenta de servicio y el NAT sobreviven, así que la
#   siguiente creación es sólo el paso 4.
#
# ⚠️ Lo marcado [confirmar] son flags que cambian entre versiones de gcloud.
#    Verifícalos con `gcloud container clusters create --help` si algo falla.
# ═══════════════════════════════════════════════════════════════════════════════
set -euo pipefail

# ── Parámetros ────────────────────────────────────────────────────────────────
PROYECTO="${PROYECTO:-trino-k8s}"
CLUSTER="${CLUSTER:-carbon-compute}"
REGION="${REGION:-europe-west1}"        # ⛔ NO se puede cambiar tras crear
# La ZONA de los NODOS sí se cambia. Es la palanca del stockout: -b, -c, -d.
ZONA="${ZONA:-europe-west1-b}"
# n2 (Intel) suele tener más inventario que n2d (AMD) — por eso es el default
# aquí, aunque en la consola habíamos elegido n2d.
MAQUINA="${MAQUINA:-n2-standard-2}"
CANAL="${CANAL:-regular}"
SA_NODOS="gke-node-carbon"
LLAVE_KMS="projects/${PROYECTO}/locations/${REGION}/keyRings/carbon-gke/cryptoKeys/gke-secrets"
RED_AUTORIZADA="${RED_AUTORIZADA:-87.219.91.53/32}"   # tu IP pública /32

gcloud config set project "$PROYECTO" >/dev/null
NUM_PROYECTO="$(gcloud projects describe "$PROYECTO" --format='value(projectNumber)')"

echo "═══ carbon-compute · ${CLUSTER} · ${REGION} (nodos en ${ZONA}) · ${MAQUINA} ═══"

# ── 0 · Borrar un intento fallido, si se pide ─────────────────────────────────
if [[ -n "${BORRAR:-}" ]]; then
  echo "▸ borrando el cluster fallido ${BORRAR}…"
  gcloud container clusters delete "$BORRAR" --region "$REGION" --quiet || true
fi

# ── 1 · APIs ──────────────────────────────────────────────────────────────────
echo "▸ habilitando APIs…"
gcloud services enable container.googleapis.com compute.googleapis.com \
  cloudkms.googleapis.com iam.googleapis.com

# ── 2 · La cuenta de servicio MÍNIMA de los nodos ─────────────────────────────
#
# La consola propone la «Compute Engine default service account», que trae rol
# **Editor sobre todo el proyecto**. La propia pantalla recomienda no usarla, y
# no se puede cambiar después sin recrear el node pool. Aquí se crea bien desde
# el principio: los cuatro roles mínimos documentados y nada más.
#
# El scope va a `cloud-platform` A PROPÓSITO: los *access scopes* son el
# mecanismo ANTERIOR a IAM, y con una SA mínima quien limita es IAM. Mezclar
# SA-mínima con scopes estrechos produce fallos confusos; lo peligroso de verdad
# es lo contrario (SA por defecto + scope amplio), que aquí no ocurre.
echo "▸ cuenta de servicio de los nodos…"
if ! gcloud iam service-accounts describe \
      "${SA_NODOS}@${PROYECTO}.iam.gserviceaccount.com" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NODOS" \
    --display-name "GKE nodes - ${CLUSTER} (mínima)"
fi
for ROL in roles/logging.logWriter roles/monitoring.metricWriter \
           roles/monitoring.viewer roles/stackdriver.resourceMetadata.writer; do
  gcloud projects add-iam-policy-binding "$PROYECTO" \
    --member "serviceAccount:${SA_NODOS}@${PROYECTO}.iam.gserviceaccount.com" \
    --role "$ROL" --condition=None >/dev/null
done

# ── 3 · La clave KMS de los Secrets ───────────────────────────────────────────
#
# Cifra los Secrets de Kubernetes en etcd. NO son nuestros secretos de
# aplicación: es la llave con la que GKE cifra el sobre.
# ⚠️ Se vuelve una DEPENDENCIA DURA: si se deshabilita, los Secrets del cluster
#    dejan de poder leerse.
echo "▸ clave KMS…"
gcloud kms keyrings describe carbon-gke --location "$REGION" >/dev/null 2>&1 \
  || gcloud kms keyrings create carbon-gke --location "$REGION"
gcloud kms keys describe gke-secrets --location "$REGION" --keyring carbon-gke >/dev/null 2>&1 \
  || gcloud kms keys create gke-secrets --location "$REGION" --keyring carbon-gke --purpose encryption
# El agente de servicio de GKE tiene que poder usarla. Este paso es el que se
# olvida, y su ausencia falla al CREAR el cluster con un error que no la nombra.
gcloud kms keys add-iam-policy-binding gke-secrets \
  --location "$REGION" --keyring carbon-gke \
  --member "serviceAccount:service-${NUM_PROYECTO}@container-engine-robot.iam.gserviceaccount.com" \
  --role roles/cloudkms.cryptoKeyEncrypterDecrypter --condition=None >/dev/null

# ── 4 · El cluster ────────────────────────────────────────────────────────────
#
# Regional (plano de control replicado, NO se puede cambiar después) pero con los
# nodos en UNA sola zona: se acierta lo irreversible y se deja barato lo
# reversible — añadir zonas de nodos sí se puede en caliente.
echo "▸ creando el cluster (tarda varios minutos)…"
gcloud container clusters create "$CLUSTER" \
  --region "$REGION" \
  --node-locations "$ZONA" \
  --release-channel "$CANAL" \
  \
  `# ── identidad y cifrado ──` \
  --workload-pool "${PROYECTO}.svc.id.goog" \
  --database-encryption-key "$LLAVE_KMS" \
  --enable-shielded-nodes \
  --service-account "${SA_NODOS}@${PROYECTO}.iam.gserviceaccount.com" \
  --scopes https://www.googleapis.com/auth/cloud-platform \
  \
  `# ── red: nodos SIN IP pública ──` \
  --network default --subnetwork default \
  --enable-ip-alias \
  --enable-private-nodes \
  --enable-dataplane-v2 \
  --gateway-api standard \
  `# endpoint DNS (gobernado por IAM) + IPv4 acotado por IP. [confirmar] nombres` \
  --enable-dns-access \
  --enable-ip-access \
  --enable-master-authorized-networks \
  --master-authorized-networks "$RED_AUTORIZADA" \
  \
  `# ── nodos ──` \
  --machine-type "$MAQUINA" \
  --image-type COS_CONTAINERD \
  --disk-type pd-balanced `# ⚠️ el default de la consola es pd-standard = HDD` \
  --disk-size 100 \
  --num-nodes 1 \
  --enable-autoscaling --min-nodes 1 --max-nodes 3 \
  `# min 1 y no 0: los pods de sistema necesitan dónde vivir para que el` \
  `# autoscaler pueda siquiera arrancar` \
  --shielded-secure-boot \
  --shielded-integrity-monitoring \
  --enable-autoupgrade --enable-autorepair \
  \
  `# ── operación ──` \
  --enable-cost-allocation \
  --enable-managed-prometheus \
  `# ventana de mantenimiento nocturna: 23:00 UTC = 01:00 local (UTC+2), 6h` \
  --maintenance-window-start "2026-08-06T23:00:00Z" \
  --maintenance-window-end "2026-08-07T05:00:00Z" \
  --maintenance-window-recurrence "FREQ=DAILY"

# ── 5 · ⭐ Cloud NAT — sin esto NADA descarga su imagen ───────────────────────
#
# Los nodos son privados: no tienen IP pública, luego no tienen salida a
# internet. Y los pods necesitan salir a quay.io y docker.io (imágenes), a
# Keycloak, a la cara /api/iceberg y a R2.
#
# Sin NAT el cluster arranca sano y el primer pod se queda en ImagePullBackOff
# — un error que no menciona la palabra NAT por ningún lado. Es EL fallo clásico
# del cluster privado.
echo "▸ Cloud NAT…"
gcloud compute routers describe carbon-nat-router --region "$REGION" >/dev/null 2>&1 \
  || gcloud compute routers create carbon-nat-router --network default --region "$REGION"
gcloud compute routers nats describe carbon-nat --router carbon-nat-router --region "$REGION" >/dev/null 2>&1 \
  || gcloud compute routers nats create carbon-nat \
       --router carbon-nat-router --region "$REGION" \
       --auto-allocate-nat-external-ips --nat-all-subnet-ip-ranges

# ── 6 · Credenciales y GATE ───────────────────────────────────────────────────
echo "▸ credenciales…"
gcloud container clusters get-credentials "$CLUSTER" --region "$REGION"

echo
echo "═══ GATE ═══"
kubectl get nodes -o wide
echo
# El gate de verdad no es que los nodos aparezcan: es que un pod pueda SALIR a
# internet. Si esto no da un 200, falta el NAT (o tarda en propagarse).
echo "▸ probando la salida a internet desde un pod…"
kubectl run salida-test --rm -i --restart=Never --image=curlimages/curl:8.10.1 -- \
  curl -s -o /dev/null -w 'quay.io -> %{http_code}\n' https://quay.io/ || {
    echo "❌ el pod no sale a internet — revisa Cloud NAT"; exit 1; }

echo
echo "✅ cluster listo. Siguiente: el operador de Stackable (runbook §2.2)."
