-- 20261258 · D·2 (🏛️) — el MANIFIESTO de ficheros se muda a Index.
--
-- Contexto: docs/architecture/legacy-plane-removal.md §D·2.
--
-- Los datasets file-backed (media sets, unstructured) guardaban UNA fila de
-- `dataset_rows` por fichero: `data = {media_reference, media_item_rid, timestamp, path}`.
-- Nunca fueron dato tabular. El propio registry de puertos ya lo decía del writer
-- `dataset.manifest`:
--
--     "manifests are control-plane file pointers, not tabular data"
--
-- Vivían ahí porque `dataset_rows` era el único almacén de filas a mano. Con el plano de
-- datos en demolición **no se van a Iceberg: vuelven a Index**, que es donde les toca —
-- son punteros a bytes en Storage, gobernanza, no contenido.
--
-- Hay DOS formas de manifiesto y no se fuerzan en una sola:
--   · media set   → {media_reference, media_item_rid, timestamp, path}
--   · ficheros SDK → {filename, size_bytes, mime_type, storage_path, uploaded_at}
-- Lo COMUN es lo que se tipa (la posicion, la clave del fichero, su ruta en Storage y
-- su tamano); la forma completa que cada consumidor espera se conserva en `payload`,
-- de modo que ni la galeria ni la SDK cambian de vocabulario.
CREATE TABLE IF NOT EXISTS public.dataset_file_manifest (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id    uuid NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  workspace_id  uuid,

  -- Orden dentro del manifiesto (lo que la galeria usa para paginar/numerar).
  position      integer NOT NULL CHECK (position >= 0),

  -- La IDENTIDAD del fichero dentro del manifiesto: `media_item_rid` para un media set,
  -- `filename` para la SDK. Es la razon por la que este manifiesto nunca necesito la
  -- identidad sintetica que P-2 retiro del plano de datos.
  item_key      text NOT NULL,

  storage_path  text,
  size_bytes    bigint,
  mime_type     text,

  -- La forma completa que ve el consumidor, sin traducir.
  payload       jsonb NOT NULL,

  created_at    timestamptz NOT NULL DEFAULT now(),

  UNIQUE (dataset_id, position),
  UNIQUE (dataset_id, item_key)
);

CREATE INDEX IF NOT EXISTS dataset_file_manifest_dataset_pos_idx
  ON public.dataset_file_manifest (dataset_id, position);

ALTER TABLE public.dataset_file_manifest ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.dataset_file_manifest IS
  'Manifiesto de ficheros de un dataset file-backed (media set / unstructured): un '
  'puntero por fichero a los bytes en Storage. Es INDEX (gobernanza), no plano de '
  'datos — por eso NO se fue a Iceberg cuando se demolió dataset_rows. D·2.';
