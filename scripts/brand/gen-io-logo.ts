/**
 * Generador paramétrico de la marca IO.
 *
 * El patrón: un campo de bandas paralelas (rectas u onduladas) recortado
 * contra una silueta. La referencia usa un círculo; aquí la silueta es el
 * triángulo isósceles de `public/logos/logo.svg` (100,0 · 0,100 · 100,100).
 *
 * El recorte se hace con Sutherland–Hodgman: el triángulo es CONVEXO, así que
 * el algoritmo es exacto y la salida son paths rellenos de verdad — sin
 * `clipPath`, sin `stroke`, sin `mask`. Eso hace el SVG portable a cualquier
 * herramienta vectorial y a cualquier proceso de fabricación.
 *
 *   npx tsx scripts/brand/gen-io-logo.ts
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

type Pt = readonly [number, number]

const SIZE = 100

/**
 * Dos lecturas de "isósceles":
 *  - `escuadra`: la de public/logos/logo.svg — isósceles RECTÁNGULO, catetos iguales.
 *  - `peak`: isósceles simétrico, vértice arriba.
 */
const SHAPES = {
  escuadra: [
    [SIZE, 0],
    [0, SIZE],
    [SIZE, SIZE],
  ],
  peak: [
    [SIZE / 2, 0],
    [0, SIZE],
    [SIZE, SIZE],
  ],
} satisfies Record<string, Pt[]>

type ShapeName = keyof typeof SHAPES

// ─────────────────────────────────────────────────────────────────────────────
// Geometría
// ─────────────────────────────────────────────────────────────────────────────

/** Área con signo. Positiva = antihorario en ejes matemáticos (y arriba). */
function signedArea(poly: Pt[]): number {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]
    const [x2, y2] = poly[(i + 1) % poly.length]
    a += x1 * y2 - x2 * y1
  }
  return a / 2
}

/**
 * Recorta `subject` contra el polígono convexo `clip` (Sutherland–Hodgman).
 * `clip` se normaliza a orientación antihoraria para que "dentro" sea cross > 0.
 */
function clipConvex(subject: Pt[], clip: Pt[]): Pt[] {
  const window = signedArea(clip) < 0 ? [...clip].reverse() : clip
  let output: Pt[] = subject

  for (let i = 0; i < window.length && output.length > 0; i++) {
    const a = window[i]
    const b = window[(i + 1) % window.length]
    const input = output
    output = []

    const side = (p: Pt) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])

    for (let j = 0; j < input.length; j++) {
      const cur = input[j]
      const prev = input[(j + input.length - 1) % input.length]
      const dCur = side(cur)
      const dPrev = side(prev)

      const intersect = (): Pt => {
        const t = dPrev / (dPrev - dCur)
        return [prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])]
      }

      if (dCur >= 0) {
        if (dPrev < 0) output.push(intersect())
        output.push(cur)
      } else if (dPrev >= 0) {
        output.push(intersect())
      }
    }
  }

  return output
}

/** Descarta polígonos degenerados (los que el recorte deja en una línea). */
function isVisible(poly: Pt[]): boolean {
  return poly.length >= 3 && Math.abs(signedArea(poly)) > 0.05
}

/**
 * Douglas–Peucker. La onda se muestrea densa para que el recorte sea preciso,
 * pero guardar 200 puntos por banda infla el SVG a 20 KB. Esto tira los puntos
 * que no aportan forma: en los tramos rectos quedan 2, en las crestas quedan
 * todos los que hagan falta. Con eps en unidades del viewBox (0..100), 0.06 es
 * medio milímetro a tamaño de valla publicitaria.
 */
function simplify(points: Pt[], eps: number): Pt[] {
  if (points.length <= 2) return points

  const [a] = points
  const b = points[points.length - 1]
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = Math.hypot(dx, dy)

  let maxDist = -1
  let idx = 0
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i]
    const d =
      len === 0
        ? Math.hypot(px - a[0], py - a[1])
        : Math.abs(dy * px - dx * py + b[0] * a[1] - b[1] * a[0]) / len
    if (d > maxDist) {
      maxDist = d
      idx = i
    }
  }

  if (maxDist <= eps) return [a, b]
  return [
    ...simplify(points.slice(0, idx + 1), eps).slice(0, -1),
    ...simplify(points.slice(idx), eps),
  ]
}

/**
 * Simplifica un polígono CERRADO. Se ancla en el vértice más lejano del
 * centroide para no mover el punto de corte de sitio en cada regeneración.
 */
function simplifyClosed(poly: Pt[], eps: number): Pt[] {
  const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length
  const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length
  let anchor = 0
  let best = -1
  for (let i = 0; i < poly.length; i++) {
    const d = Math.hypot(poly[i][0] - cx, poly[i][1] - cy)
    if (d > best) {
      best = d
      anchor = i
    }
  }
  const rotated = [...poly.slice(anchor), ...poly.slice(0, anchor)]
  const open = simplify([...rotated, rotated[0]], eps)
  return open.slice(0, -1)
}

// ─────────────────────────────────────────────────────────────────────────────
// El campo de bandas
// ─────────────────────────────────────────────────────────────────────────────

export interface BandParams {
  /** Dirección de las bandas en grados. 0 = horizontales, -45 = paralelas a la hipotenusa. */
  angleDeg: number
  /** Número de bandas que cruzan la silueta. */
  bands: number
  /** Amplitud de la onda. 0 = barras rectas. */
  amplitude: number
  /** Longitud de onda, en unidades del viewBox. */
  wavelength: number
  /** Desfase acumulado entre bandas contiguas, en radianes. Es lo que hace que "fluya". */
  phaseStep: number
  /** Grosor de la banda como fracción del paso entre ejes (0..1). */
  fill: number
  /**
   * Ancho del corte en unidades del viewBox (0..100). Si se indica, MANDA sobre
   * `fill` y sobre `taper`: la marca deja de ser un rayado y pasa a ser una
   * silueta sólida partida por cortes de este ancho. Es la diferencia entre una
   * trama y un gesto.
   */
  kerf?: number
  /**
   * Dónde cae cada corte, en fracción del ancho de la silueta medido
   * PERPENDICULARMENTE a las bandas: 0 = el filo de la hipotenusa, 1 = el
   * vértice opuesto (abajo a la derecha en la escuadra). Sin esto los cortes
   * se reparten a intervalos iguales y no hay forma de escorarlos.
   */
  cuts?: number[]
  /** Perfil de grosor a lo largo del apilado. */
  taper: 'none' | 'center' | 'grow'
  /** Muestras por banda. Más = curva más limpia. */
  samples: number
}

/**
 * Construye una banda como polígono cerrado: la onda desplazada ±t/2 a lo
 * largo de su NORMAL (no en vertical), para que el grosor sea constante a la
 * vista incluso donde la curva es más pronunciada.
 */
function buildBand(
  offset: number,
  phase: number,
  thickness: number,
  p: BandParams,
  reach: number,
): Pt[] {
  const rad = (p.angleDeg * Math.PI) / 180
  const dir: Pt = [Math.cos(rad), Math.sin(rad)]
  const perp: Pt = [-dir[1], dir[0]]
  const center: Pt = [SIZE / 2, SIZE / 2]

  const k = (2 * Math.PI) / p.wavelength
  const top: Pt[] = []
  const bottom: Pt[] = []

  for (let i = 0; i <= p.samples; i++) {
    const u = -reach + (2 * reach * i) / p.samples
    const v = offset + p.amplitude * Math.sin(k * u + phase)
    // Derivada dv/du → normal unitaria en el espacio (u,v).
    const dv = p.amplitude * k * Math.cos(k * u + phase)
    const norm = Math.hypot(1, dv)
    const nu = -dv / norm
    const nv = 1 / norm
    const half = thickness / 2

    const toWorld = (uu: number, vv: number): Pt => [
      center[0] + dir[0] * uu + perp[0] * vv,
      center[1] + dir[1] * uu + perp[1] * vv,
    ]

    top.push(toWorld(u + nu * half, v + nv * half))
    bottom.push(toWorld(u - nu * half, v - nv * half))
  }

  return [...top, ...bottom.reverse()]
}

/**
 * El hueco entre bandas es tan parte de la marca como la banda. Si el perfil
 * de grosor lo cierra, el patrón colapsa en una mancha sólida — por eso el
 * tope duro: ninguna banda pasa de `MAX_FILL` del paso.
 */
const MAX_FILL = 0.7

function thicknessAt(index: number, count: number, pitch: number, p: BandParams): number {
  // Modo corte: la banda ocupa todo el paso menos la ranura. Sin tope MAX_FILL
  // — aquí el hueco es exactamente lo que se pide, no una fracción.
  if (p.kerf !== undefined) return Math.max(pitch - p.kerf, 0)

  const base = pitch * p.fill
  const k = count > 1 ? index / (count - 1) : 0.5
  let t: number
  switch (p.taper) {
    case 'center':
      t = base * (0.5 + 0.7 * Math.sin(Math.PI * k))
      break
    case 'grow':
      t = base * (0.45 + 0.9 * k)
      break
    default:
      t = base
  }
  const capped = Math.min(t, pitch * MAX_FILL)
  if (capped < t - 1e-9) clampedThisRun = true
  return capped
}

/** Un parámetro que se ignora en silencio es una trampa: que se oiga. */
let clampedThisRun = false

/**
 * Proyecta los vértices de la silueta sobre un eje para saber cuánto ocupa
 * REALMENTE en esa dirección. Sin esto, `bands` cuenta bandas de un campo
 * mayor que el triángulo y la mitad se pierden en el recorte.
 */
function extentAlong(axis: Pt, poly: Pt[]): { min: number; max: number } {
  const center: Pt = [SIZE / 2, SIZE / 2]
  let min = Infinity
  let max = -Infinity
  for (const [x, y] of poly) {
    const d = (x - center[0]) * axis[0] + (y - center[1]) * axis[1]
    if (d < min) min = d
    if (d > max) max = d
  }
  return { min, max }
}

export function buildMark(p: BandParams, shape: ShapeName = 'escuadra', label = 'mark'): Pt[][] {
  const silhouette = SHAPES[shape]
  clampedThisRun = false
  const rad = (p.angleDeg * Math.PI) / 180
  const dir: Pt = [Math.cos(rad), Math.sin(rad)]
  const perp: Pt = [-dir[1], dir[0]]

  // A lo largo de la banda: cubrir de sobra. A través: exactamente la silueta,
  // ensanchada por la amplitud para que la primera y la última onda no se corten.
  const along = extentAlong(dir, silhouette)
  const reach = Math.max(Math.abs(along.min), Math.abs(along.max)) + p.amplitude + 4

  const across = extentAlong(perp, silhouette)

  // Cortes en posiciones explícitas: los trozos son lo que queda ENTRE ranuras.
  // Cada uno se mide de su borde al siguiente, así que dos cortes juntos abajo
  // dejan arriba un trozo grande — que es justo el gesto que se busca.
  if (p.cuts?.length) {
    const kerf = p.kerf ?? 6
    const width = across.max - across.min
    const at = [...p.cuts].sort((a, b) => a - b).map((t) => across.min + t * width)
    const edges = [across.min, ...at.flatMap((c) => [c - kerf / 2, c + kerf / 2]), across.max]

    const pieces: Pt[][] = []
    for (let i = 0; i < edges.length; i += 2) {
      const a = edges[i]
      const b = edges[i + 1]
      if (b - a <= 0.1) continue // ranura que se ha comido el trozo entero
      const band = buildBand((a + b) / 2, 0, b - a, p, reach)
      const clipped = clipConvex(band, silhouette)
      if (isVisible(clipped)) pieces.push(simplifyClosed(clipped, 0.06))
    }
    return pieces
  }

  // En modo corte, ensanchar media ranura por lado: si no, la banda exterior
  // arranca kerf/2 hacia dentro y el corte se lleva por delante la punta y la
  // base del triángulo en vez de quedar a ras.
  const pad = p.kerf !== undefined ? p.kerf / 2 : p.amplitude
  const lo = across.min - pad
  const hi = across.max + pad
  const span = hi - lo
  const pitch = span / p.bands

  const pieces: Pt[][] = []
  for (let i = 0; i < p.bands; i++) {
    const offset = lo + pitch * (i + 0.5)
    const t = thicknessAt(i, p.bands, pitch, p)
    const band = buildBand(offset, i * p.phaseStep, t, p, reach)
    const clipped = clipConvex(band, silhouette)
    if (isVisible(clipped)) pieces.push(simplifyClosed(clipped, 0.06))
  }

  if (clampedThisRun) {
    console.warn(
      `  ⚠ ${label}: fill ${p.fill} + perfil '${p.taper}' pide más de ${MAX_FILL} del paso. Recortado: ` +
        `por encima de ese tope el hueco se cierra y engordar más no hace nada.`,
    )
  }
  return pieces
}

// ─────────────────────────────────────────────────────────────────────────────
// Salida
// ─────────────────────────────────────────────────────────────────────────────

const r = (n: number) => {
  const v = Math.round(n * 100) / 100
  return Object.is(v, -0) ? 0 : v
}

function toPath(poly: Pt[]): string {
  const [first, ...rest] = poly
  return `M${r(first[0])} ${r(first[1])}` + rest.map(([x, y]) => `L${r(x)} ${r(y)}`).join('') + 'Z'
}

export function toSvg(pieces: Pt[][], fill: string, label: string): string {
  const body = pieces.map((poly) => `  <path d="${toPath(poly)}"/>`).join('\n')
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" fill="${fill}" role="img" aria-label="${label}">`,
    body,
    '</svg>',
    '',
  ].join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// Las variantes
// ─────────────────────────────────────────────────────────────────────────────

const INK = '#1B2A6B' // azul profundo, la tinta de la referencia

/** La variante elegida como marca de la compañía. La que ve la interfaz. */
const UI_MARK = 'io-twin.compact'

/**
 * La marca elegida: silueta escuadra sólida, cortada por ranuras paralelas a la
 * hipotenusa. Todo lo que varía entre candidatas es DÓNDE cae el corte (`cuts`)
 * y cuánto abre (`kerf`); el resto es el mismo gesto.
 */
const CUT_BASE: BandParams = {
  angleDeg: -45,
  bands: 1,
  amplitude: 0,
  wavelength: 44,
  phaseStep: 0,
  fill: 0,
  taper: 'none',
  samples: 2,
}

const VARIANTS: Array<{ file: string; label: string; fill: string; params: BandParams }> = [
  {
    // Petición 1: la misma marca, ranura más fina.
    file: 'io-fine',
    label: 'IO',
    fill: INK,
    params: { ...CUT_BASE, cuts: [0.5], kerf: 4 },
  },
  {
    // Petición 2: un corte fino, escorado hacia el vértice de abajo.
    file: 'io-skew',
    label: 'IO',
    fill: INK,
    params: { ...CUT_BASE, cuts: [0.7], kerf: 4 },
  },
  {
    // Petición 3: dos cortes finos, ambos en la parte baja.
    file: 'io-twin',
    label: 'IO',
    fill: INK,
    params: { ...CUT_BASE, cuts: [0.68, 0.84], kerf: 3 },
  },
  {
    // La gemela para tamaños pequeños. Misma composición, ranura ensanchada:
    // a 16 px un kerf de 3 son 0,48 px y el corte se cierra. Un sistema de
    // marca serio tiene una versión compacta; no es un parche, es el oficio.
    file: 'io-twin.compact',
    label: 'IO',
    fill: INK,
    params: { ...CUT_BASE, cuts: [0.66, 0.83], kerf: 5.5 },
  },
]

function main() {
  const outDir = resolve(process.cwd(), 'public/logos/io')
  mkdirSync(outDir, { recursive: true })

  // Sólo la escuadra: la silueta `peak` queda descartada. El código de SHAPES
  // sigue ahí por si hay que volver, pero no ensucia public/.
  for (const v of VARIANTS) {
    const pieces = buildMark(v.params, 'escuadra', v.file)
    writeFileSync(resolve(outDir, `${v.file}.svg`), toSvg(pieces, v.fill, v.label), 'utf8')
    // Gemela monocroma, para heredar el color del contexto igual que logo.svg.
    writeFileSync(
      resolve(outDir, `${v.file}.mono.svg`),
      toSvg(pieces, 'currentColor', v.label),
      'utf8',
    )
    console.log(`${v.file}: ${pieces.length} piezas`)
  }

  emitMarkModule()
}

/**
 * La marca que va en la interfaz, como módulo TS.
 *
 * El footer puede tirar del .svg por <img>, pero el navbar necesita invertir el
 * color sobre el héroe oscuro y para eso la geometría tiene que ir inline con
 * `currentColor`. Copiar los paths a mano en cada superficie es exactamente lo
 * que acaba separándose; que los escriba el generador cierra esa puerta.
 */
function emitMarkModule() {
  const chosen = VARIANTS.find((v) => v.file === UI_MARK)
  if (!chosen) throw new Error(`UI_MARK "${UI_MARK}" no está entre las variantes`)

  const paths = buildMark(chosen.params, 'escuadra', UI_MARK).map(toPath)
  const body = `// GENERADO POR scripts/brand/gen-io-logo.ts — NO EDITAR A MANO.
// Regenerar con: npx tsx scripts/brand/gen-io-logo.ts

/** Variante de la marca que usa la interfaz. */
export const IO_MARK_NAME = '${UI_MARK}'

/** El viewBox en el que están trazados los paths. */
export const IO_MARK_VIEWBOX = '0 0 ${SIZE} ${SIZE}'

/** Las piezas de la marca. Se pintan con \`fill="currentColor"\`. */
export const IO_MARK_PATHS: readonly string[] = [
${paths.map((d) => `  '${d}',`).join('\n')}
]
`

  const out = resolve(process.cwd(), 'lib/brand/io-mark.generated.ts')
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, body, 'utf8')
  console.log(`lib/brand/io-mark.generated.ts: ${paths.length} piezas (${UI_MARK})`)
}

// Sólo al ejecutar el fichero: así el módulo se puede importar para tantear
// parámetros sin reescribir `public/`.
if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/brand/gen-io-logo.ts')) main()
