#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════
# scripts/semantic/vendor-openmetadata.sh
#
# Trae código del frontal de OpenMetadata al stack de Carbon.
# NO es un copy-paste: está fijado a una ETIQUETA y es repetible, para que
# subir de versión sea un comando y un diff — no una arqueología.
#
#   ./scripts/semantic/vendor-openmetadata.sh [tier1|all] [version]
#
# ── Las capas, por portabilidad MEDIDA (no supuesta) ────────────────
#  tier1  generated/ enums/             TypeScript puro, CERO imports externos.
#                                        Es el modelo de entidades de OM entero
#                                        (700+ specs JSON Schema). VERIFICADO:
#                                        compila limpio bajo el tsconfig de Carbon
#  ---    rest/                          NO se trae. MEDIDO: arrastra 978 errores
#                                        (utils/, constants/, interface/, el
#                                        módulo global `Models`, lodash, qs,
#                                        fast-json-patch y 10 ficheros de test)
#                                        para aportar envoltorios de 4 líneas:
#                                        `APIClient.get<T>(url).then(r=>r.data)`.
#                                        El tipado —lo valioso— ya viene en tier1.
#                                        Cliente propio: lib/semantic/openmetadata/client.ts
#  ---    interface/                     NO se trae: PARECE puro y no lo es —
#                                        importa antd, fast-json-patch y
#                                        componentes (22 errores medidos)
#  ---    components/ pages/             NO se traen: antd 4.24 no soporta
#                                        React 19, que es lo que corre Carbon.
#                                        Se leen como especificación y se
#                                        reescriben con el design system propio
#
# LICENCIA: OpenMetadata es Apache-2.0 — copiar y modificar está permitido,
# con atribución. El script estampa la cabecera en cada fichero traído y
# escribe un NOTICE. Eso no es opcional.
# ═══════════════════════════════════════════════════════════════════
set -euo pipefail

TIER="${1:-tier1}"
OM_VERSION="${2:-1.13.3}"
TAG="${OM_VERSION}-release"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DEST="$REPO_ROOT/lib/semantic/openmetadata/vendor"
UI_SRC="openmetadata-ui/src/main/resources/ui/src"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

case "$TIER" in
  tier1) DIRS=(generated enums) ;;
  all)   DIRS=(generated enums) ;;
  *) echo "uso: $0 [tier1|all] [version]"; exit 1 ;;
esac

echo "▸ OpenMetadata $TAG — capa: $TIER"
echo "▸ destino: ${DEST#$REPO_ROOT/}"

# Clon disperso: sin blobs y sin historia. Traer el monorepo entero para
# quedarse con tres directorios sería descargar cientos de MB.
echo "▸ clonando (sparse, depth 1)…"
git clone --quiet --filter=blob:none --no-checkout --depth 1 \
  --branch "$TAG" https://github.com/open-metadata/OpenMetadata.git "$WORK/om"
cd "$WORK/om"
git sparse-checkout init --cone
git sparse-checkout set $(printf "$UI_SRC/%s " "${DIRS[@]}")
git checkout --quiet "$TAG"

# Cabecera de atribución. Apache-2.0 obliga a conservar el aviso; el fichero
# de procedencia además dice de QUÉ versión salió cada cosa, que es lo que
# permite hacer un diff limpio al subir de versión.
HEADER="// ─── VENDORED de OpenMetadata ${TAG} · Apache-2.0 ───────────────────
// Origen: https://github.com/open-metadata/OpenMetadata/blob/${TAG}/${UI_SRC}
// NO EDITAR A MANO: lo regenera scripts/semantic/vendor-openmetadata.sh.
// Para cambiar comportamiento, envuélvelo en lib/semantic/openmetadata/.
"

mkdir -p "$DEST"
for d in "${DIRS[@]}"; do
  [ -d "$UI_SRC/$d" ] || { echo "  ⚠ $d no existe en $TAG"; continue; }
  rm -rf "${DEST:?}/$d"
  mkdir -p "$DEST/$d"
  cp -r "$UI_SRC/$d/." "$DEST/$d/"
  n=$(find "$DEST/$d" -name '*.ts' -o -name '*.tsx' | wc -l)
  kb=$(du -sk "$DEST/$d" | cut -f1)
  printf "  %-12s %5s ficheros  %6s KB\n" "$d" "$n" "$kb"
done

# ── Parche del generador de OM ──────────────────────────────────────
# Su generador emite `default?: string` junto a `[property: string]: string`,
# lo que bajo el tsconfig de Carbon (más estricto que el suyo) da TS2411:
# `string | undefined` no es asignable al tipo del índice.
# Ensanchar el índice a `string | undefined` es SEMÁNTICAMENTE IDÉNTICO —
# describe lo mismo que el JSON Schema— y compila. Va aquí, en el script,
# para que subir de versión lo vuelva a aplicar solo.
patched=0
while IFS= read -r -d '' f; do
  grep -q 'default?: string;' "$f" || continue
  grep -q '\[property: string\]: string;' "$f" || continue
  sed -i 's/\[property: string\]: string;/[property: string]: string | undefined;/g' "$f"
  patched=$((patched+1))
done < <(find "$DEST" -name '*.ts' -print0)
[ "$patched" -gt 0 ] && echo "  ▸ parche TS2411 aplicado a $patched fichero(s)"

# Estampar la cabecera en todo lo traído (idempotente).
find "$DEST" \( -name '*.ts' -o -name '*.tsx' \) -print0 | while IFS= read -r -d '' f; do
  grep -q 'VENDORED de OpenMetadata' "$f" && continue
  printf '%s\n%s' "$HEADER" "$(cat "$f")" > "$f.tmp" && mv "$f.tmp" "$f"
done

cat > "$DEST/NOTICE" <<EOF
Este directorio contiene código de OpenMetadata, licenciado Apache-2.0.

  Proyecto : https://github.com/open-metadata/OpenMetadata
  Versión  : ${TAG}
  Ruta     : ${UI_SRC}
  Capas    : ${DIRS[*]}
  Licencia : https://github.com/open-metadata/OpenMetadata/blob/${TAG}/LICENSE

Regenerar:  ./scripts/semantic/vendor-openmetadata.sh ${TIER} ${OM_VERSION}

NO editar estos ficheros a mano — el script los sobreescribe. Cualquier
adaptación va en lib/semantic/openmetadata/ (fuera de vendor/), envolviéndolos.
EOF

echo "▸ NOTICE escrito. Total: $(du -sh "$DEST" | cut -f1)"
echo "▸ Siguiente: revisa el diff antes de commitear."
