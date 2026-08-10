// scripts/bridge/b1-gate.ts
//
// B1 · GATE del puente HTTP → Spark Connect.
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   npx tsx scripts/bridge/b1-gate.ts
//
// ⚠️ **Veredicto ENUMERADO.** Cada sonda declara sus salidas válidas; cualquier
// otra cosa es NO_MEDIDO con código propio. «No apareció la palabra mala» no es un
// aprobado — la regla que esta sesión pagó seis veces (sustrato-02 §12).
//
// ⚠️ Y el alcance, dicho para que el verde no se lea de más: el cliente es
// EXTERNO al cluster, pero viaja por `port-forward`. Prueba el contrato HTTP y el
// camino hasta Spark; **no** prueba exposición pública ni autenticación — eso es
// B2, y el servicio es `ClusterIP` a propósito hasta entonces.

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';

type V = 'OK' | 'NO' | 'NO_MEDIDO';
const res: { sonda: string; v: V; det: string }[] = [];
const anota = (sonda: string, v: V, det: string) => {
  res.push({ sonda, v, det });
  console.log(`${v === 'OK' ? '[OK]' : v === 'NO' ? '[NO]' : '[??]'} ${sonda.padEnd(26)} ${det}`);
};

async function pedir(ruta: string, init?: RequestInit): Promise<any> {
  const r = await fetch(`${BASE}${ruta}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(60_000),
  });
  const t = await r.text();
  try {
    return { status: r.status, body: JSON.parse(t) };
  } catch {
    return { status: r.status, body: t };
  }
}

async function main() {
  console.log('='.repeat(74));
  console.log(`B1 · gate del puente   ${BASE}`);
  console.log('='.repeat(74));

  // ① CONTROL POSITIVO. Sin esto, cualquier fallo posterior es ambiguo.
  try {
    const { status, body } = await pedir('/readyz');
    if (status === 200 && typeof body?.ms === 'number') anota('P0 readyz EJECUTA', 'OK', `SELECT 1 en ${body.ms.toFixed(0)}ms`);
    else anota('P0 readyz EJECUTA', 'NO_MEDIDO', `status=${status} body=${JSON.stringify(body).slice(0, 120)}`);
  } catch (e) {
    anota('P0 readyz EJECUTA', 'NO_MEDIDO', (e as Error).message);
  }

  // ② El camino feliz, con el RESULTADO comprobado — no sólo «status SUCCEEDED».
  //    Un puente que devolviera SUCCEEDED con filas vacías pasaría un gate que
  //    sólo mirase el estado.
  try {
    const { body } = await pedir('/v1/statements', {
      method: 'POST',
      body: JSON.stringify({ statement: 'SELECT 1 AS uno, 2 AS dos', wait_timeout_s: 30 }),
    });
    const ok =
      body?.status === 'SUCCEEDED' &&
      JSON.stringify(body?.result?.columns) === '["uno","dos"]' &&
      JSON.stringify(body?.result?.rows) === '[[1,2]]';
    anota('P1 SELECT sincrono', ok ? 'OK' : 'NO', ok ? `filas=${JSON.stringify(body.result.rows)} en ${body.elapsed_ms?.toFixed(0)}ms` : JSON.stringify(body).slice(0, 200));
  } catch (e) {
    anota('P1 SELECT sincrono', 'NO_MEDIDO', (e as Error).message);
  }

  // ③ ASÍNCRONA: `wait_timeout_s: 0` debe devolver un id SIN esperar, y el sondeo
  //    debe llegar a un estado TERMINAL. Es el patrón que salva a Vercel de
  //    bloquear una función en una query larga.
  try {
    const { body: creada } = await pedir('/v1/statements', {
      method: 'POST',
      body: JSON.stringify({ statement: 'SELECT count(*) AS n FROM range(20000000)', wait_timeout_s: 0 }),
    });
    if (!creada?.statement_id) {
      anota('P2 asincrona + sondeo', 'NO_MEDIDO', `sin statement_id: ${JSON.stringify(creada).slice(0, 150)}`);
    } else {
      let ultimo = creada.status;
      for (let i = 0; i < 60; i++) {
        const { body } = await pedir(`/v1/statements/${creada.statement_id}`);
        ultimo = body?.status;
        if (['SUCCEEDED', 'FAILED', 'CANCELED'].includes(ultimo)) {
          anota('P2 asincrona + sondeo', ultimo === 'SUCCEEDED' ? 'OK' : 'NO', `terminal=${ultimo} n=${JSON.stringify(body?.result?.rows ?? body?.error)?.slice(0, 80)}`);
          break;
        }
        await new Promise((r) => setTimeout(r, 1000));
        if (i === 59) anota('P2 asincrona + sondeo', 'NO_MEDIDO', `nunca alcanzó estado terminal (último=${ultimo})`);
      }
    }
  } catch (e) {
    anota('P2 asincrona + sondeo', 'NO_MEDIDO', (e as Error).message);
  }

  // ④ EL NEGATIVO. Un puente que dijera SUCCEEDED a todo pasaría ①-③ enteros.
  //    Y se exige que el error DIGA algo: un FAILED con mensaje vacío es tan
  //    inútil como un 500.
  try {
    const { body } = await pedir('/v1/statements', {
      method: 'POST',
      body: JSON.stringify({ statement: 'SELECT * FROM tabla_que_no_existe_jamas', wait_timeout_s: 30 }),
    });
    const ok = body?.status === 'FAILED' && typeof body?.error === 'string' && body.error.length > 20;
    anota('P3 negativo (SQL malo)', ok ? 'OK' : 'NO', ok ? `FAILED y explica: ${body.error.slice(0, 90)}…` : JSON.stringify(body).slice(0, 160));
  } catch (e) {
    anota('P3 negativo (SQL malo)', 'NO_MEDIDO', (e as Error).message);
  }

  // ⑤ Cancelación, y que un estado TERMINAL no se pueda reescribir.
  try {
    const { body: c } = await pedir('/v1/statements', {
      method: 'POST',
      body: JSON.stringify({ statement: 'SELECT count(*) AS n FROM range(2000000000)', wait_timeout_s: 0 }),
    });
    const { body: can } = await pedir(`/v1/statements/${c.statement_id}/cancel`, { method: 'POST' });
    const { body: ya } = await pedir('/v1/statements', {
      method: 'POST',
      body: JSON.stringify({ statement: 'SELECT 1', wait_timeout_s: 30 }),
    });
    const { body: reintento } = await pedir(`/v1/statements/${ya.statement_id}/cancel`, { method: 'POST' });
    const ok = can?.status === 'CANCELED' && reintento?.status === 'SUCCEEDED';
    anota('P4 cancelar', ok ? 'OK' : 'NO', `cancelada=${can?.status} · terminal-no-reescribible=${reintento?.status}`);
  } catch (e) {
    anota('P4 cancelar', 'NO_MEDIDO', (e as Error).message);
  }

  // ⑥ 404 para un id inventado — que el puente no invente sentencias.
  try {
    const { status } = await pedir('/v1/statements/no-existe-este-id');
    anota('P5 id desconocido', status === 404 ? 'OK' : 'NO', `status=${status}`);
  } catch (e) {
    anota('P5 id desconocido', 'NO_MEDIDO', (e as Error).message);
  }

  console.log('\n' + '='.repeat(74));
  const sinMedir = res.filter((r) => r.v === 'NO_MEDIDO');
  const fallos = res.filter((r) => r.v === 'NO');
  if (sinMedir.length) {
    console.log(`VEREDICTO: NO_MEDIDO — ${sinMedir.length} sonda(s) sin salida valida: ${sinMedir.map((r) => r.sonda).join(', ')}`);
    process.exit(3);
  }
  if (fallos.length) {
    console.log(`VEREDICTO: ROJO — fallan ${fallos.length}: ${fallos.map((r) => r.sonda).join(', ')}`);
    process.exit(1);
  }
  console.log(`VEREDICTO: VERDE — ${res.length}/${res.length}. El puente sirve SQL por HTTP.`);
  console.log('   Alcance: contrato HTTP + camino a Spark. NO prueba exposicion ni auth (B2).');
  process.exit(0);
}

main().catch((e) => {
  console.log(`\n[??] el gate reventó: ${(e as Error).message}`);
  console.log('VEREDICTO: NO_MEDIDO');
  process.exit(3);
});

export {};
