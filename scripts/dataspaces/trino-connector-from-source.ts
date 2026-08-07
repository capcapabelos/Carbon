/**
 * EL PUENTE — una fuente del Data Gateway se convierte en un catálogo de Trino.
 *
 *   user_credentials (control-plane)  ──▶  Secret + TrinoCatalog (K8s)  ──▶  federación
 *
 * Es la pieza que hace REAL la cuña de `docs/architecture/federated-catalog-wedge.md`:
 * el cliente conecta su fuente por la UI que ya existe, y a partir de ese momento
 * Trino puede consultarla **en la misma sentencia SQL** que el Warehouse gobernado,
 * sin mover un byte.
 *
 * ── USO ───────────────────────────────────────────────────────────────────────
 *   dotenv -e .env.local -- tsx scripts/dataspaces/trino-connector-from-source.ts <id> [--apply]
 *
 *   sin `--apply` → imprime el manifiesto (con el secreto REDACTADO) y no toca nada.
 *   con `--apply` → crea el Secret y el TrinoCatalog vía kubectl.
 *
 * ── ⚠️ TRES COSAS QUE HAY QUE SABER ANTES DE USARLO EN PRODUCCIÓN ─────────────
 *
 * ① **Un catálogo estático REINICIA el coordinador.** Medido en F2 (hallazgo C5):
 *    los catálogos se leen al arrancar, así que añadir uno obliga a `rollout restart`.
 *    ⇒ «un catálogo por fuente conectada» tiene el MISMO techo que «un catálogo por
 *    inquilino», que el runbook ya descartó: cada alta de fuente reiniciaría el motor
 *    de todos. Para un puñado de fuentes vale; para el alta continua, no.
 *    La salida que usa la industria es catálogo compartido + políticas en tiempo de
 *    query, o cluster por inquilino. **No está resuelto y no se finge que lo esté.**
 *
 * ② **La credencial acaba en un Secret de K8s, en claro para quien lea el namespace.**
 *    En el control-plane está cifrada (AES-GCM); aquí se descifra para dársela a
 *    Trino, que no sabe leer otra cosa. Es un traslado de confianza real, no un
 *    detalle de implementación.
 *
 * ③ **El PUSHDOWN es por conector y decide si la federación sirve.** Sin él, un JOIN
 *    federado se trae la tabla entera por la red. Se mide fuente a fuente — ver
 *    `federated-catalog-wedge.md` §5·③.
 */
import { execFileSync } from 'node:child_process';
import supabaseAdmin from '../../lib/db/client';
import { decryptCredentials } from '../../lib/workers/cdc/connection';

/** service_type del gateway → connectorName de Trino. Sólo lo que Trino sabe hablar.
 *  Lo que NO está aquí (dynamodb, hbase, hubspot, excel, restapi, cosmosdb) **no
 *  tiene conector**: no es que falte configurarlo, es que no existe. */
const CONNECTOR: Record<string, string> = {
  postgresql: 'postgresql',
  postgres: 'postgresql',
  supabase: 'postgresql',
  mysql: 'mysql',
  mariadb: 'mariadb',
  sqlserver: 'sqlserver',
  mssql: 'sqlserver',
  oracle: 'oracle',
  mongodb: 'mongodb',
  clickhouse: 'clickhouse',
  redshift: 'redshift',
  snowflake: 'snowflake',
  bigquery: 'bigquery',
};

interface SourceCreds {
  host?: string;
  port?: number | string;
  database?: string;
  user?: string;
  username?: string;
  password?: string;
  ssl?: string | boolean;
  sslmode?: string;
}

/** JDBC URL del conector. `sslmode=require` por defecto: una federación que viaja en
 *  claro por internet no es una federación, es una fuga. Si la fuente no lo soporta,
 *  que falle aquí y se decida a mano — nunca degradar en silencio. */
function jdbcUrl(kind: string, c: SourceCreds): string {
  const host = c.host ?? '';
  const port = c.port ?? (kind === 'mysql' ? 3306 : kind === 'sqlserver' ? 1433 : 5432);
  const db = c.database ?? '';
  if (kind === 'mysql' || kind === 'mariadb') return `jdbc:mysql://${host}:${port}`;
  if (kind === 'sqlserver') return `jdbc:sqlserver://${host}:${port};database=${db}`;
  const ssl = String(c.sslmode ?? c.ssl ?? 'require');
  const mode = ssl === 'disable' || ssl === 'false' ? 'disable' : 'require';
  return `jdbc:postgresql://${host}:${port}/${db}?sslmode=${mode}`;
}

/**
 * Nombre del catálogo. Estable y derivado del id: si se recalculara distinto entre
 * ejecuciones, cada `apply` crearía un catálogo nuevo y dejaría el viejo colgando.
 *
 * ⚠️ SÓLO minúsculas y dígitos, sin separador, y tiene que ser así por DOS
 * restricciones que se cruzan:
 *   · Kubernetes **no admite `_`** en el nombre de un recurso (el CR no se crea).
 *   · Trino admite `-` en el nombre de un catálogo, pero entonces **hay que citarlo
 *     en cada query** (`"pg-abc".schema.tabla`), y eso se propaga a todo el SQL que
 *     genere la plataforma.
 * ⇒ la única forma que vale en los dos sitios sin comillas es alfanumérica pelada.
 */
const catalogName = (serviceType: string, id: string): string =>
  `${serviceType.replace(/[^a-z0-9]/gi, '').toLowerCase()}${id.replace(/-/g, '').slice(0, 8)}`;

async function main(): Promise<void> {
  const [id, ...flags] = process.argv.slice(2);
  const apply = flags.includes('--apply');
  if (!id) {
    console.error('uso: … trino-connector-from-source.ts <user_credentials.id> [--apply]');
    process.exit(2);
  }

  const { data, error } = await supabaseAdmin
    .from('user_credentials')
    .select('id, service_type, encrypted_data, metadata')
    .eq('id', id)
    .maybeSingle();
  if (error || !data) {
    console.error(`no existe la fuente ${id}: ${error?.message ?? 'sin fila'}`);
    process.exit(1);
  }

  const row = data as { id: string; service_type: string; encrypted_data: unknown };
  const kind = CONNECTOR[row.service_type];
  if (!kind) {
    // ⭐ Es el hueco nº1 de la cuña, dicho en el sitio donde duele: la fuente está
    // conectada y sana en el Data Gateway, y Trino NO puede verla. No se enmascara.
    console.error(
      `✗ '${row.service_type}' no tiene conector de Trino.\n` +
        `  No es configuración que falte: no existe. Esa fuente necesita otra vía de\n` +
        `  entrada (aterrizarla como tabla) antes de que el catálogo pueda gobernarla.\n` +
        `  Ver docs/architecture/federated-catalog-wedge.md §5·①`,
    );
    process.exit(1);
  }

  let creds: SourceCreds;
  try {
    creds = decryptCredentials(row.encrypted_data) as SourceCreds;
  } catch (e) {
    // Medido el 2026-08-07: una fuente con `status: discovery_complete` y 210 tablas
    // en la UI cuya credencial NO descifra con la clave actual. **La metadata dice
    // sano y el secreto dice que no.** Un chequeo de salud que sólo mira metadata
    // no ve esto.
    console.error(
      `✗ la credencial no descifra (¿rotó ENCRYPTION_KEY?): ${String(e).slice(0, 90)}\n` +
        `  ⚠️ Ojo: la fuente puede figurar SANA en la UI y ser inservible igualmente.`,
    );
    process.exit(1);
  }

  const name = catalogName(row.service_type, row.id);
  const secretName = `trino-src-${name}`;
  const user = creds.user ?? creds.username ?? '';

  const catalogYaml = `apiVersion: trino.stackable.tech/v1alpha1
kind: TrinoCatalog
metadata:
  name: ${name}
  namespace: trino
  labels:
    trino: carbon
spec:
  connector:
    generic:
      connectorName: ${kind}
      properties:
        connection-url:
          value: "${jdbcUrl(kind, creds)}"
        connection-user:
          valueFromSecret: { name: ${secretName}, key: user }
        connection-password:
          valueFromSecret: { name: ${secretName}, key: password }
`;

  if (!apply) {
    console.log(`# fuente ${row.id} · ${row.service_type} → conector Trino '${kind}'`);
    console.log(`# Secret ${secretName} (user='${user}', password=<REDACTADO>)`);
    console.log(catalogYaml);
    console.log('# añade --apply para crearlo. ⚠️ obliga a `rollout restart` del coordinador.');
    return;
  }

  // La contraseña va por stdin, nunca por argv: argv se ve en `ps` y en el historial.
  const secretYaml = `apiVersion: v1
kind: Secret
metadata: { name: ${secretName}, namespace: trino }
type: Opaque
stringData:
  user: ${JSON.stringify(user)}
  password: ${JSON.stringify(creds.password ?? '')}
`;
  execFileSync('kubectl', ['apply', '-f', '-'], { input: secretYaml, stdio: ['pipe', 'inherit', 'inherit'] });
  execFileSync('kubectl', ['apply', '-f', '-'], { input: catalogYaml, stdio: ['pipe', 'inherit', 'inherit'] });
  console.log(`\n✅ catálogo '${name}' creado.`);
  console.log('⚠️ Los catálogos se leen AL ARRANCAR — hasta que no reinicies, Trino no lo ve:');
  console.log('   kubectl rollout restart sts carbon-coordinator-default carbon-worker-default -n trino');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
