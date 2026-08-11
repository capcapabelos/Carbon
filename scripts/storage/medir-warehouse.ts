// scripts/storage/medir-warehouse.ts
//
// ¿CUÁNTO PESA EL WAREHOUSE, HOY?
//
// La única cifra que existía era de `trino.ts`: «75,5 MB en 1.680 objetos, tabla
// mayor 13,9 MB», medida el 2026-08-05. Sobre esa cifra se decidió que Trino
// entraba «no por escala», y sobre su ausencia se está a punto de dimensionar
// StarRocks. Una cifra de hace cuatro días que nadie ha vuelto a mirar no es base
// para reservar 8 vCPU.
//
// Lee el bucket directo con la credencial PARENT (sólo listado, no descarga).

import { S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { readFileSync } from 'node:fs';

function env(k: string): string {
  const m = readFileSync('.env.local', 'utf8').match(new RegExp(`^${k}=(.*)$`, 'm'));
  if (!m) throw new Error(`falta ${k}`);
  return m[1].trim().replace(/^["']|["']$/g, '');
}

async function main() {
  const s3 = new S3Client({
    region: 'auto',
    endpoint: env('R2_S3_ENDPOINT'),
    credentials: {
      accessKeyId: env('R2_PARENT_ACCESS_KEY_ID'),
      secretAccessKey: env('R2_PARENT_SECRET_ACCESS_KEY'),
    },
  });

  let token: string | undefined;
  let objetos = 0;
  let bytes = 0;
  let mayor = { key: '', bytes: 0 };
  const porTabla = new Map<string, number>();
  let datos = 0; // sólo Parquet: lo que un motor escanea de verdad
  let datosBytes = 0;

  do {
    const r = await s3.send(
      new ListObjectsV2Command({ Bucket: 'lakehouse', ContinuationToken: token, MaxKeys: 1000 }),
    );
    for (const o of r.Contents ?? []) {
      const size = o.Size ?? 0;
      objetos++;
      bytes += size;
      if (size > mayor.bytes) mayor = { key: o.Key ?? '', bytes: size };
      if ((o.Key ?? '').endsWith('.parquet')) {
        datos++;
        datosBytes += size;
      }
      // .../warehouse/<uuid-tabla>/(data|metadata)/...
      const m = (o.Key ?? '').match(/warehouse\/([^/]+)\//);
      if (m) porTabla.set(m[1], (porTabla.get(m[1]) ?? 0) + size);
    }
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);

  const mb = (n: number) => (n / 1024 / 1024).toFixed(2);
  const top = [...porTabla.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  console.log('='.repeat(66));
  console.log('WAREHOUSE — medido ahora');
  console.log('='.repeat(66));
  console.log(`objetos totales   : ${objetos}`);
  console.log(`peso total        : ${mb(bytes)} MB`);
  console.log(`ficheros Parquet  : ${datos}  ->  ${mb(datosBytes)} MB  <- lo que se ESCANEA`);
  console.log(`objeto mayor      : ${mb(mayor.bytes)} MB  (${mayor.key.slice(-60)})`);
  console.log(`tablas (prefijos) : ${porTabla.size}`);
  console.log('las 5 mayores     :');
  for (const [t, b] of top) console.log(`   ${mb(b).padStart(9)} MB  ${t}`);
  console.log('='.repeat(66));
  console.log(
    `\nVEREDICTO DE DIMENSIONADO: el conjunto de datos ENTERO cabe ${
      datosBytes < 1024 * 1024 * 1024 ? 'de sobra' : 'NO'
    } en la memoria de un BE de 4Gi.`,
  );
}

main().catch((e) => {
  console.log(`[??] no se pudo medir: ${(e as Error).message}`);
  process.exit(3);
});
