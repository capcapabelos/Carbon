package trino

# ═══════════════════════════════════════════════════════════════════════════════
# LOS DOS ENDPOINTS QUE TRINO 481 PREGUNTA Y EL BRIDGE NO IMPLEMENTA
# ═══════════════════════════════════════════════════════════════════════════════
#
# 🔴 Descubierto el 2026-08-08 al subir 470 → 481: **TODAS las queries fallaban**,
# incluidas las que no tienen nada que ver con enmascarado:
#
#     TrinoQueryError: Failed to deserialize OPA policy response
#     OpaHttpClient: OPA response for .../v1/data/trino/batchColumnMasks with
#     status code = 200 could not be deserialized
#     Unable to create [OpaBatchColumnMaskQueryResult] from JSON response: [{}]
#
# ── LA CADENA, porque ninguna pieza es obvia ──────────────────────────────────
#
# 1. El operador de Stackable 26.7 genera SOLO el `access-control.properties`, y
#    ahí mete cuatro URIs derivadas del `package: trino` del CRD — entre ellas
#    `opa.policy.batch-column-masking-uri` y `opa.policy.row-filters-uri`.
# 2. El bridge OPA de Lakekeeper implementa `allow` y `batch`, **pero no**
#    `rowFilters` ni `batchColumnMasks`.
# 3. Al no estar definidas, OPA contesta **200** con un cuerpo que Trino no sabe
#    convertir a su tipo. Y Trino **no degrada**: si no puede leer la respuesta de
#    política, **falla la query entera**.
#
# ⇒ El resultado es el peor de los mundos: un 200 que rompe todo, y un mensaje que
# habla de enmascarado de columnas cuando lo que falla es un `SELECT count(*)`.
#
# ── POR QUÉ AQUÍ Y NO EN LA CONFIGURACIÓN ────────────────────────────────────
#
# Porque no se puede: F4·3 ya midió que `access-control` **NO admite
# `configOverrides`** — Stackable lo genera como fichero aparte a partir del campo
# del CRD, y `config.properties` sólo se copia con sus claves fijas. Las URIs
# están puestas y no se pueden quitar; lo único que queda bajo nuestro control es
# **que el bridge sepa responderlas**.
#
# ── QUÉ SIGNIFICA UNA LISTA VACÍA, Y QUE NO SE MALINTERPRETE ─────────────────
#
# `[]` significa **«ninguna fila filtrada, ninguna columna enmascarada»** — que es
# exactamente lo que el bridge hace hoy: la autorización vive en `allow`/`batch`
# contra OpenFGA, y el enmascarado no está implementado en ninguna parte.
#
# ⚠️ **Esto NO añade permisos ni los quita.** Lo que hace es decir en el formato
# correcto lo que ya era cierto. Antes de este fichero el bridge también dejaba
# ver todas las columnas — sólo que además tumbaba la query.
#
# ⚠️ Y **no confundir con haber ganado row-level security**: el día que se quiera
# filtrar por filas o enmascarar columnas hay que IMPLEMENTAR estas reglas de
# verdad contra OpenFGA, no cambiar el `default`. Este fichero es el suelo
# honesto, no una capacidad.

# Sin filtros de fila: todas las filas visibles para quien ya pasó `allow`.
default rowFilters := []

# Sin máscaras de columna. Trino espera una LISTA (una entrada por columna
# enmascarada); `[{}]` — un objeto vacío dentro de la lista — es lo que no
# deserializa, porque le faltan los campos obligatorios del tipo.
default batchColumnMasks := []

# El endpoint NO batch, por si una versión futura lo pregunta en singular.
default columnMask := {}
