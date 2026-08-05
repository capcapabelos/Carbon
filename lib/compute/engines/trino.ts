// lib/compute/engines/trino.ts
//
// Adaptador del motor Trino — el motor DISTRIBUIDO del Warehouse, y hoy el ÚNICO
// que entra por nuestra propia cara.
//
// ── POR QUÉ ENTRA, Y NO ES POR ESCALA ──────────────────────────────────────────
//
// El gate que nos pusimos para abrir esta puerta era «una consulta MEDIDA que
// DuckDB no aguante» (trino-openmetadata-warehouse.md §2). Ese gate **no se
// cumple, y probablemente no se cumpla en meses**: el warehouse entero mide
// 75,5 MB en 1.680 objetos, con la tabla mayor en 13,9 MB (medido 2026-08-05).
// A esa escala DuckDB gana a cualquier motor distribuido, y fingir lo contrario
// sería justo el «capability-check por fe» que el contrato prohíbe.
//
// Lo que sí apareció, midiendo P2, son DOS límites estructurales que no se
// arreglan esperando a tener más datos:
//
//   ① **Tenencia.** `ATTACH` es de la INSTANCIA de DuckDB, no de la conexión
//      (medido en la sonda del pool de cursores). El alias `lake` no puede
//      significar dos warehouses a la vez, así que un solo duck-server NO puede
//      servir a N inquilinos con warehouse propio — que es exactamente a donde
//      va el sustrato (un catálogo = un warehouse). Trino monta N catálogos en
//      un proceso; es su modelo, no un apaño.
//
//   ② **Gobernanza.** duck-server se ata a Lakekeeper y **se salta la cara**
//      (`app/api/iceberg/v1`). Trino ya apunta a `/api/iceberg`, así que hereda
//      grants, `access_events` y políticas sin configurar nada — y se nota:
//      con los grants actuales ve 91 tablas y no 112, porque `main.test` se dejó
//      sin conceder como control negativo. **Trino es hoy el motor MÁS gobernado
//      que tenemos, no el más rápido.**
//
// Ése es el argumento de sustrato. El de rendimiento vendrá o no vendrá.
//
// ── POR QUÉ NACE INERTE ────────────────────────────────────────────────────────
//
// Trino **no publica ningún puerto**: hoy sólo le habla la ingesta de
// OpenMetadata por la red interna de Docker, y abrirlo son cuatro piezas que van
// las cuatro o ninguna (docs/runbooks/trino-acceso-externo.md). Mientras no
// exista `TRINO_URL`, este adaptador declara `available: false` — mismo criterio
// que Karma: `available` es un eje SEPARADO de `sql`/`read`, y un motor no
// desplegado no puede mentir sobre sí mismo.
//
// `runQuery` queda deliberadamente sin implementar: `isSqlEngine()` lo excluye
// mientras `sql` sea false, así que Junction nunca lo selecciona. Cuando el
// runbook se ejecute, este fichero gana el cliente HTTP y el flag — y ningún
// call-site cambia.
//
// ⚠️ **Y falta un gate que sigue vivo:** el comparador `equivalence.ts` tiene 25
// sondas y DOS brazos. Con tres motores y dos brazos, divergen en silencio. El
// tercer brazo es requisito para servir tráfico por aquí, no para registrarlo.

import type { EngineAdapter, EngineCapabilities } from '../engine-adapter';

/** La URL del coordinador. Ausente = el runbook de acceso externo no se ha
 *  ejecutado, que es el estado de hoy. */
export function trinoUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.TRINO_URL ?? '').replace(/\/$/, '');
}

export const trinoEngine: EngineAdapter = {
  engine: 'trino',

  capabilities(): EngineCapabilities {
    const cableado = Boolean(trinoUrl());
    return {
      substrate: 'iceberg',
      // Trino SÍ es un motor SQL de lectura sobre Iceberg —y de escritura, aunque
      // aquí entra en sólo lectura: el escritor del Warehouse es uno y sólo uno
      // (`warehouse-writer`), y su ACL `access-control.name=read-only` es una de
      // las tres capas que protegen esa invariante.
      sql: cableado,
      read: cableado,
      write: false,
      dialect: cableado ? 'trino' : 'none',
      available: cableado,
      unavailableReason: cableado
        ? undefined
        : 'TRINO_URL no configurada — Trino no publica puerto todavía ' +
          '(docs/runbooks/trino-acceso-externo.md)',
      // Vacías A PROPÓSITO: la lista blanca se puebla MIDIENDO con el diferencial,
      // no declarando. Hoy no hay tercer brazo en equivalence.ts.
      features: [],
    };
  },
};
