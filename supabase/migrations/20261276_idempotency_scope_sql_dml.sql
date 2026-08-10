-- ═══════════════════════════════════════════════════════════════════
-- 20261276 · W3·d — el DML del SQL Editor entra en la idempotencia que YA existe
-- Spec: docs/architecture/w3-ledger-idempotencia.md §D10
--
-- ── POR QUÉ AMPLIAR Y NO CREAR ─────────────────────────────────────
--
-- `sdk_idempotency_keys` ya implementa el contrato completo —el de Stripe: `hit`
-- devuelve la respuesta cacheada sin ejecutar, `conflict` da 409 si la misma clave
-- llega con otro cuerpo, TTL de 24 h, comprobación de tenencia—. Montar un segundo
-- mecanismo para el editor sería exactamente el error que este repo tiene anotado:
-- **dos sitios donde decidir lo mismo, y el día que discrepen gana el equivocado.**
--
-- Lo único que faltaba era que el `CHECK` del scope admitiera el caso nuevo.
--
-- ⚠️ `scope_id` es `uuid NOT NULL`, así que el scope nuevo tiene que traer uno: es el
-- **workspace**. Para `append` es la transacción y para `upload` el dataset —ambos
-- objetos que ya existen cuando llega la petición—, pero un DML del editor puede
-- crear su destino (W4), así que no hay objeto anterior al que colgarse. El
-- workspace sí existe siempre, y la clave sigue siendo única por
-- `(scope, scope_id, key)`.
--
-- ── LO QUE ESTA MIGRACIÓN NO HACE ─────────────────────────────────
--
-- **No cambia el comportamiento de nadie.** Sin cabecera `Idempotency-Key` el
-- handler corre igual que hoy, sin caché — es el punto 4 del contrato, y es lo que
-- mantiene compatibles a los clientes que aún no la mandan.
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.sdk_idempotency_keys
  DROP CONSTRAINT IF EXISTS sdk_idempotency_keys_scope_check;

ALTER TABLE public.sdk_idempotency_keys
  ADD CONSTRAINT sdk_idempotency_keys_scope_check
  CHECK (scope = ANY (ARRAY['append'::text, 'upload'::text, 'batch-upload'::text, 'sql-dml'::text]));

-- ── VERIFICACIÓN AUTO-APLICADA ────────────────────────────────────
-- Un `DROP CONSTRAINT IF EXISTS` sobre un nombre que no casa no falla y no hace
-- nada; el `ADD` posterior podría dejar el CHECK viejo en pie bajo otro nombre. Se
-- comprueba el ESTADO: que el scope nuevo pasa y que uno inventado sigue sin pasar.
DO $$
BEGIN
  BEGIN
    INSERT INTO public.sdk_idempotency_keys
      (scope, scope_id, key, workspace_id, request_fingerprint, response_status, response_body, expires_at)
    VALUES
      ('sql-dml', '00000000-0000-0000-0000-000000000000', '__mig20261276__',
       '00000000-0000-0000-0000-000000000000', 'x', 200, '{}'::jsonb, now() - interval '1 day');
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION '20261276: el scope `sql-dml` sigue rechazado — el CHECK no se amplió';
  END;
  DELETE FROM public.sdk_idempotency_keys WHERE key = '__mig20261276__';

  -- Y el negativo: si el CHECK hubiera desaparecido en vez de ampliarse, esto
  -- pasaría — y entonces la tabla aceptaría cualquier scope, que es peor que antes.
  BEGIN
    INSERT INTO public.sdk_idempotency_keys
      (scope, scope_id, key, workspace_id, request_fingerprint, response_status, response_body, expires_at)
    VALUES
      ('__scope_invalido__', '00000000-0000-0000-0000-000000000000', '__mig20261276b__',
       '00000000-0000-0000-0000-000000000000', 'x', 200, '{}'::jsonb, now() - interval '1 day');
    DELETE FROM public.sdk_idempotency_keys WHERE key = '__mig20261276b__';
    RAISE EXCEPTION '20261276: un scope INVÁLIDO fue aceptado — el CHECK se perdió en vez de ampliarse';
  EXCEPTION WHEN check_violation THEN
    NULL; -- correcto: sigue rechazando lo que no está en la lista
  END;

  RAISE NOTICE '20261276 OK · scope `sql-dml` admitido, y los inválidos siguen rechazados';
END $$;
