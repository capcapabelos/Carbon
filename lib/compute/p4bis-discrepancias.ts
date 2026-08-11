// lib/compute/p4bis-discrepancias.ts
// ============================================================================
// ⭐⭐ EL REGISTRO DE DISCREPANCIAS EXPLICADAS — la condición ① del criterio
// ============================================================================
//
// El criterio de salida de P·4·bis no pide «cero discrepancias jamás»: pide que las
// que haya estén **explicadas por escrito**, *«una sin explicar bloquea el paso: no se
// promueve lo que no se entiende»*.
//
// ⚠️ Pero eso, sin un sitio donde escribirlas, no se puede evaluar — que es el mismo
// fallo que P·4·bis·1 arregló en la ventana. Un criterio cuya prueba vive en la cabeza
// de alguien no es un criterio.
//
// ── POR QUÉ EN CÓDIGO Y NO EN UN DOC ────────────────────────────────────────
//
// Porque el gate tiene que LEERLO. Una explicación en un markdown la lee una persona
// —cuando se acuerda—; ésta la lee el instrumento en cada corrida, y una discrepancia
// nueva que no case con ninguna entrada **pone el gate rojo automáticamente**.
//
// ⚠️ Y la firma es deliberadamente ESTRECHA: casa por subcadena del `denied_reason`,
// así que explicar una discrepancia NO explica las de al lado. Una entrada demasiado
// ancha (`faltan=`) volvería a aprobar cualquier cosa — que es cómo una lista de
// excepciones se convierte en un permiso general.

export interface DiscrepanciaExplicada {
  /** Subcadena que identifica la discrepancia dentro de `denied_reason`. */
  firma: string;
  /** Hasta cuándo vale la explicación. Una discrepancia posterior NO queda cubierta:
   *  si el mismo síntoma vuelve tras el arreglo, es un defecto nuevo. */
  hasta: string;
  porque: string;
}

export const DISCREPANCIAS_EXPLICADAS: DiscrepanciaExplicada[] = [
  {
    firma: 'faltan=[prod.w_7b500f4dcd7b44be8850f44eaae192d7.p4_fx_a]',
    hasta: '2026-08-11T19:47:00Z',
    porque:
      'La comparación del auditor era ASIMÉTRICA: `cubierta()` probaba las dos formas '
      + 'legítimas (coordenada entera y último segmento) sólo del lado del PLAN. Mientras '
      + 'el namespace físico espejaba la taxonomía no se notaba, porque los dos lados '
      + 'escribían la misma cadena. Con el namespace OPACO (N·3) dejaron de coincidir: la '
      + 'puerta anotó `main.default.p4_fx_a` y el plan devolvió `prod.w_<hex>.p4_fx_a`, y '
      + 'el auditor cantó `no-vista` sobre una tabla que la puerta SÍ autorizó. '
      + 'Arreglado normalizando también el lado de la puerta; con dos tests que lo fijan, '
      + 'incluido uno que comprueba que la severidad NO se afloja.',
  },
];

/** ¿Está esta discrepancia explicada, y dentro de su ventana? */
export function estaExplicada(deniedReason: string, occurredAt: string): boolean {
  const r = deniedReason ?? '';
  return DISCREPANCIAS_EXPLICADAS.some(
    (d) => r.includes(d.firma) && new Date(occurredAt).getTime() <= new Date(d.hasta).getTime(),
  );
}
