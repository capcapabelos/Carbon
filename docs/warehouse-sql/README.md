# 🗄️ Warehouse SQL — Referencia de capacidades del query

> **Documento vivo · índice maestro.** El editor SQL de Carbon opera el Warehouse
> con **paridad práctica Databricks**. Estas capacidades se organizan en **13
> bloques** de tamaño y extensión equivalentes. Este README es la jerarquía;
> cada bloque tiene su propio doc numerado.

---

## Cómo funciona (en una frase)

Escribes SQL contra tus tablas del Warehouse por su **nombre** o **coordenada
cualificada** `catalog.schema.tabla`. El endpoint `POST /api/sql-editor/execute`
clasifica la sentencia y la resuelve por el plano correcto:

```
Sentencia
  ├─ Comando de metadatos / DDL   → PLANO DE METADATOS (PG + Lakekeeper + ledger)
  │     DESCRIBE · SHOW · ALTER TABLE … RENAME
  └─ Query (SELECT / WITH)         → MOTOR DE QUERY
        · resuelve cada dataset por la facade del tridente
          (PG `dataset_rows`  ó  Iceberg-hidratado R2/Lakekeeper — canary-gated)
        · preprocesa: FQN → bare · CTEs de usuario · shim de dialecto Spark→PG
        · ejecuta read-only sobre una CTE por dataset
```

Detalle técnico del motor y su costura con **Karma**: [engine.md](engine.md).

> ⚠️ **Coordenada real.** Los ejemplos estilo Databricks usan `workspace.public`;
> tu coordenada real es normalmente `main.default`. Corre `SHOW SCHEMAS` para ver
> la tuya. En `FROM` da igual (el motor resuelve por nombre); en filtros de datos
> (`WHERE table_schema = 'public'`) **usa el nombre real** o quita el filtro.

---

## Los 13 bloques

| # | Bloque | Estado | Doc |
|---|---|---|---|
| **1** | **Exploración y Análisis de Datos** | ✅ **Implementado** | [01-exploration-analysis.md](01-exploration-analysis.md) |
| **2** | **Desarrollo de Consultas** (lenguaje del Warehouse) | 🚧 **En construcción** | [02-query-development.md](02-query-development.md) |
| 3 | Gestión de Objetos del Data Warehouse | ⏳ Planificado | `03-object-management.md` |
| 4 | Operaciones de Datos (DML) | ⏳ Planificado | `04-dml.md` |
| 5 | Consultas Parametrizadas | ⏳ Planificado | `05-parameterized-queries.md` |
| 6 | Automatización y Scheduling | ⏳ Planificado | `06-automation-scheduling.md` |
| 7 | Gobernanza y Seguridad | ⏳ Planificado | `07-governance-security.md` |
| 8 | Testing y Validación | ⏳ Planificado | `08-testing-validation.md` |
| 9 | Integración con Carbon | ⏳ Planificado | `09-carbon-integration.md` |
| 10 | Funciones Avanzadas | ⏳ Planificado | `10-advanced-functions.md` |
| 11 | Exportación y Reporting | ⏳ Planificado | `11-export-reporting.md` |
| 12 | Debugging y Troubleshooting | ⏳ Planificado | `12-debugging.md` |
| 13 | Prototipado | ⏳ Planificado | `13-prototyping.md` |

---

## Convención de los docs de bloque

Cada bloque sigue la MISMA estructura para que el pipeline sea homogéneo:

1. **Resumen** — qué cubre el bloque en 2-3 frases.
2. **Capacidades** — agrupadas por sub-área, cada una con: qué hace · sintaxis ·
   ejemplo real (dominio estorninos/flujos) · estado (✅ / ⚠️ con equivalente / ❌).
3. **Matices y límites** — gotchas, diferencias de dialecto, lo diferido.
4. **Referencia rápida** — tabla de sintaxis soportada.

Al terminar un bloque: marcar ✅ en la tabla de arriba y enlazar su doc.

---

## Principio de sostenibilidad (Karma)

El motor de query actual es un shim sobre Postgres (traducción a CTE + dialecto).
Es el **puente** hasta Karma (motor nativo sobre Iceberg). La costura es el
endpoint + la facade: cuando llegue Karma, se cambia el ejecutor detrás de la
misma frontera y **los shims de dialecto se borran, no se migran** (un motor real
habla el dialecto de forma nativa). Ver [engine.md](engine.md) §"Costura con Karma".
