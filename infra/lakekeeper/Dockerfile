# ═══════════════════════════════════════════════════════════════════
# infra/lakekeeper/Dockerfile
#
# Lakekeeper CON las políticas de Cedar dentro.
#
# ── POR QUÉ EXISTE ESTE FICHERO ────────────────────────────────────
# El authorizer Cedar de Lakekeeper carga las políticas **sólo desde ficheros
# locales o ConfigMaps de Kubernetes** — no hay variable de entorno con la
# política inline, ni fuente remota por URL. Y las nuestras viven en el repo, a
# propósito: *una política en un fichero es una decisión legible en un diff*.
#
# Entre las dos cosas queda un hueco, y este Dockerfile es el puente: la imagen
# oficial más nuestras políticas, construida desde el mismo commit que el resto.
# La alternativa —un volumen de Railway con el fichero subido a mano— deja la
# política desplegada divergiendo de la revisada, que es exactamente el fallo
# que el repo quería evitar.
#
# ⚠️ **Si un fichero de política es inválido, Lakekeeper NO ARRANCA** (es
# deliberado por su parte: mejor no servir que servir sin autorizar). Por eso el
# orden de activación importa y hay un validador: `npm run check:cedar`.
#
# ── DESPLIEGUE EN RAILWAY ──────────────────────────────────────────
# El servicio de Lakekeeper pasa de «deploy from image» a construir este
# Dockerfile, con **Root Directory = `infra/lakekeeper`**. Después, dos
# variables:
#
#   LAKEKEEPER__AUTHZ_BACKEND=cedar
#   LAKEKEEPER__CEDAR__POLICY_SOURCES__LOCAL_FILES=/policies/warehouse.cedar
#
# Rollback: `LAKEKEEPER__AUTHZ_BACKEND=allow-all`. Una variable.
#
# Doc: docs/architecture/warehouse-authorization.md · policies/README.md
# ═══════════════════════════════════════════════════════════════════

FROM quay.io/lakekeeper/catalog:v0.13.0

# Las políticas, con el commit que las trajo. Se recargan solas cada
# `LAKEKEEPER__CEDAR__REFRESH_INTERVAL_SECS` (5 s por defecto), así que un
# redespliegue las aplica sin reiniciar nada a mano.
COPY policies/ /policies/
