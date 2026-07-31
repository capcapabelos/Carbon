-- 20261257 · D·4 — soltar el CORTEJO DE CONTROL del seam.
--
-- Contexto: docs/architecture/legacy-plane-removal.md §D·4.
--
-- Estas tablas no guardaban dato: guardaban la DECISIÓN de qué substrato usar. Existían
-- para que la migración fuera gradual y reversible — un modo por puerto, con scope por
-- dataset > workspace > global, y una tabla de paridad para vigilar que los dos lados
-- coincidieran. Demolido el plano de datos de Postgres sólo queda un substrato: no hay
-- nada que elegir, nada que revertir y nada contra qué comparar.
--
-- El código ya no las lee. `read-router` y `write-router` resuelven por la CAPACIDAD
-- declarada del puerto (D·2 y D·4); el espejo y el canario que alimentaban `read_parity`
-- y el cursor se borraron en D·1c. Lo único que quedaba eran las CLIs de operador
-- (`lakehouse:flags`, `lakehouse:write-flags`, `lakehouse:cutover`), que gobernaban una
-- migración terminada y se han borrado con ellas.
--
-- ⚠️ LO QUE **NO** SE SUELTA, y es el hallazgo de este paso:
--
--   · `iceberg_sync_log` — **CAMBIÓ DE SIGNIFICADO.** Nació como el log del espejo
--     PG→Iceberg, pero hoy es el **ledger de operaciones** del JOP: `ratify` lo escribe
--     y lo repara para que una escritura nativa sea ATRIBUIBLE, y `reconcile`/`compensate`
--     lo leen. Eso es gobernanza — es Index, y se queda. Merece un rename, pero renombrar
--     no es demoler.
--
--   · `iceberg_freshness()` — el oráculo pierde su papel de AUTORIDAD (comparaba dos
--     tablas de Postgres para autorizar una lectura del lakehouse: el eslabón que §0
--     señala como el más grave). Pero conserva un uso legítimo y distinto: responder
--     «¿aterrizó mi escritura?» (`dataset-output-materialiser`). Se queda por ese uso.

DROP TABLE IF EXISTS public.lakehouse_read_flags;
DROP TABLE IF EXISTS public.lakehouse_write_flags;
DROP TABLE IF EXISTS public.lakehouse_read_parity;
DROP TABLE IF EXISTS public.iceberg_sync_cursor;

COMMENT ON TABLE public.iceberg_sync_log IS
  'Ledger de OPERACIONES del JOP (ratify / reconcile / compensate). Nació como el log '
  'del espejo PG→Iceberg; ese papel murió con el espejo (D·1c). Es gobernanza (Index) '
  'y NO se suelta con el plano de datos. Pendiente de rename.';
