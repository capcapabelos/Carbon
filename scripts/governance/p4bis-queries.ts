// ═══════════════════════════════════════════════════════════════════
// Las queries que cierran ③ — una por EJE de Carbon Flows
//
// La diversidad no está inventada: cada una corresponde a una familia de
// `lib/pipelines/compilers/`. Un operador que el producto ofrece es una forma que un
// usuario va a escribir, así que es exactamente la diversidad que ③ quiere ver.
//
// ⚠️ Escritas contra las tablas REALES del owner, con sus columnas reales — no contra
// un esquema imaginado. Y son de SÓLO LECTURA: ninguna toca un dato.
// ═══════════════════════════════════════════════════════════════════

export interface QueryDeEje { eje: string; sql: string }

export const QUERIES: QueryDeEje[] = [
  { eje: 'identity',
    sql: 'SELECT * FROM caretakers' },

  { eje: 'string',
    sql: "SELECT UPPER(full_name) AS nombre, LENGTH(specialty) AS n FROM caretakers WHERE specialty IS NOT NULL" },

  { eje: 'numeric',
    sql: 'SELECT producto_id, ROUND(precio_unitario * cantidad, 2) AS total FROM main.default.detalles_pedido ' },

  { eje: 'cast',
    sql: 'SELECT id, CAST(calories_per_day AS DOUBLE) / 1000 AS miles_kcal FROM main.default.diets' },

  { eje: 'boolean',
    sql: 'SELECT food_type, is_carnivore FROM main.default.diets WHERE is_carnivore = true' },

  { eje: 'date-time',
    sql: 'SELECT full_name, hire_date, DATEDIFF(CURRENT_DATE(), hire_date) AS dias_aqui FROM caretakers' },

  { eje: 'aggregate',
    sql: 'SELECT pais_region, SUM(poblacion_estimada) AS total FROM main.default.censo_poblacional GROUP BY pais_region ' },

  { eje: 'join',
    sql: 'SELECT e.event_type, d.food_type FROM main.default.animal_events e JOIN main.default.diets d ON e.animal_id = d.animal_id' },

  // ⭐ Ventana: de las formas que más estresan al lector del plan.
  { eje: 'series/window',
    sql: 'SELECT producto_id, subtotal, RANK() OVER (ORDER BY subtotal DESC NULLS LAST) AS puesto FROM main.default.detalles_pedido' },

  { eje: 'split',
    sql: "SELECT full_name, SPLIT(full_name, ' ')[0] AS pila FROM caretakers" },

  { eje: 'data-preparation',
    sql: "SELECT event_type, COALESCE(observations, '(sin nota)') AS nota FROM main.default.animal_events" },

  // ⭐⭐ CTE + subconsulta: antepone un nodo `CTE` al plan y es la que más trabajo le
  // da a la reescritura de la puerta.
  { eje: 'cte+subconsulta',
    sql: 'WITH altos AS (SELECT * FROM main.default.censo_poblacional WHERE poblacion_estimada > 0) SELECT pais_region, COUNT(*) AS n FROM (SELECT pais_region FROM altos) x GROUP BY pais_region' },

  // ⭐⭐⭐ LA DE ESCALA: 112.650 filas. La única que pone a Spark a computar de verdad;
  // las demás caben en memoria y miden latencia de sesión, no de cómputo.
  { eje: 'escala/112k',
    sql: 'SELECT COUNT(*) AS filas, COUNT(DISTINCT order_id) AS pedidos FROM karma.test.order_items' },

  // ⭐ Agregación PESADA sobre las 112k: GROUP BY + HAVING + ORDER, que es donde Spark
  // deja de ser un intermediario y empieza a ser el motor.
  { eje: 'escala/group-by',
    sql: 'SELECT order_id, COUNT(*) AS n FROM karma.test.order_items GROUP BY order_id HAVING COUNT(*) > 1 LIMIT 20' },

  // ⭐ La coordenada COMPLETA sobre un nombre con homónimo: `diets` existe en
  // `main.default` y en `main.test`.
  // ⭐ Las dos que estaban ROTAS antes de los arreglos de hoy: `animals` la robaba un
  // homónimo fantasma, y el ORDER BY lo bloqueaba un guardián de la época de DuckDB.
  { eje: 'fantasma/animals',
    sql: 'SELECT nickname, weight_kg FROM animals' },

  { eje: 'order-by/desbloqueado',
    sql: 'SELECT producto_id, subtotal FROM main.default.detalles_pedido ORDER BY subtotal DESC' },

  { eje: 'coordenada/homónimo',
    sql: 'SELECT COUNT(*) AS n FROM main.test.diets' },
];
