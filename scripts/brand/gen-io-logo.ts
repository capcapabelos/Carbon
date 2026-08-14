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

/**
 * Mete un polígono CONVEXO hacia dentro una distancia `d`: desplaza cada lado
 * por su normal interior y vuelve a cortar los lados contiguos entre sí.
 */
function insetConvex(poly: Pt[], d: number): Pt[] {
  if (d <= 0) return poly
  const cw = signedArea(poly) < 0 ? [...poly].reverse() : poly

  // Lado a→b desplazado: con orientación antihoraria, el interior queda a la
  // izquierda, así que la normal interior es perp(b-a) girada a la izquierda.
  const lines = cw.map((a, i) => {
    const b = cw[(i + 1) % cw.length]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const n: Pt = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len]
    return { p: [a[0] + n[0] * d, a[1] + n[1] * d] as Pt, dir: [(b[0] - a[0]) / len, (b[1] - a[1]) / len] as Pt }
  })

  const out: Pt[] = []
  for (let i = 0; i < lines.length; i++) {
    const l1 = lines[(i + lines.length - 1) % lines.length]
    const l2 = lines[i]
    const den = l1.dir[0] * l2.dir[1] - l1.dir[1] * l2.dir[0]
    if (Math.abs(den) < 1e-9) continue // lados paralelos: no hay vértice
    const t = ((l2.p[0] - l1.p[0]) * l2.dir[1] - (l2.p[1] - l1.p[1]) * l2.dir[0]) / den
    out.push([l1.p[0] + l1.dir[0] * t, l1.p[1] + l1.dir[1] * t])
  }
  return out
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
 * Tira los vértices que caen sobre la recta de sus vecinos.
 *
 * Douglas–Peucker no los caza todos: SIEMPRE conserva el punto de anclaje de
 * la cadena, esté donde esté, así que si el ancla cae en mitad de un lado
 * recto sobrevive. No se ve —la forma es idéntica— pero engorda el path y, en
 * modo redondeado, mete una "esquina" que no es esquina.
 */
function dropCollinear(poly: Pt[], eps = 0.02): Pt[] {
  if (poly.length < 4) return poly
  const out: Pt[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[(i + poly.length - 1) % poly.length]
    const v = poly[i]
    const b = poly[(i + 1) % poly.length]
    const cross = (v[0] - a[0]) * (b[1] - a[1]) - (v[1] - a[1]) * (b[0] - a[0])
    const base = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    if (Math.abs(cross) / base > eps) out.push(v)
  }
  return out.length >= 3 ? out : poly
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
  /**
   * Radio de redondeo de las esquinas, como DISTANCIA TANGENTE en unidades del
   * viewBox: cuánto se retrocede desde el vértice por cada lado antes de curvar.
   *
   * Se especifica así y no como radio de círculo porque estas piezas tienen
   * ángulos de 45°, y en un ángulo agudo un radio fijo se traduce en una
   * mordida enorme (t = r / tan(θ/2) se dispara). Con la tangente, lo que pides
   * es lo que se come.
   */
  corner?: number
  /**
   * Grosor del perfilado. Si se indica, la marca deja de tener relleno y pasa a
   * ser sólo contorno.
   *
   * La silueta se mete hacia dentro medio grosor: el trazo SVG se pinta centrado
   * sobre el path, así que sin ese margen la mitad exterior se saldría del
   * viewBox y aparecería cortada en plano.
   */
  outlineWidth?: number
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
  // El trazo se pinta centrado sobre el path: sin meter la silueta medio
  // grosor, la mitad exterior del perfilado se saldría del viewBox.
  const silhouette = p.outlineWidth
    ? insetConvex(SHAPES[shape], p.outlineWidth / 2)
    : SHAPES[shape]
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
      if (isVisible(clipped)) pieces.push(dropCollinear(simplifyClosed(clipped, 0.06)))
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
    if (isVisible(clipped)) pieces.push(dropCollinear(simplifyClosed(clipped, 0.06)))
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

// ─────────────────────────────────────────────────────────────────────────────
// La tinta
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Marca policroma: una FAMILIA fría que recorre la pieza larga y UNA pieza
 * disidente en cálido.
 *
 * No es un degradado decorativo. Es la misma lógica que sostiene el gesto: la
 * marca ya está partida en dos por el corte, así que el color no inventa una
 * división nueva — subraya la que hay. La rampa recorre la pieza grande de
 * punta a punta y el trozo suelto se sale de la familia. Un arcoíris repartido
 * por igual entre las piezas diría lo contrario: que ninguna manda.
 */
export interface SparkPaint {
  /** Paradas de la rampa, en fracción del eje del degradado. */
  ramp: Array<{ offset: number; color: string }>
  /** El color de la pieza disidente: la más pequeña del conjunto. */
  accent: string
  /**
   * El eje del degradado en coordenadas del viewBox. Va de punta a punta de la
   * silueta —del vértice agudo de arriba a la derecha al de abajo a la
   * izquierda— para que la rampa se gaste ENTERA dentro de la marca: un eje
   * más largo dejaría los extremos de la rampa fuera y el ojo sólo vería el
   * tramo de en medio, que es un color plano con un tinte.
   */
  axis: { x1: number; y1: number; x2: number; y2: number }
}

/**
 * Cuál de las piezas es la disidente: la de menor área.
 *
 * Se deriva y no se escribe a mano (`pieces[1]`) porque el orden de salida lo
 * decide el bucle de cortes: mover un `cut` o añadir otro reordenaría la lista
 * y el acento saltaría de pieza sin que nadie tocara el color.
 */
function accentIndex(pieces: Pt[][]): number {
  let best = 0
  let min = Infinity
  pieces.forEach((poly, i) => {
    const a = Math.abs(signedArea(poly))
    if (a < min) {
      min = a
      best = i
    }
  })
  return best
}

/** Id del degradado dentro del `.svg` de disco. Inline, React le pone el suyo. */
const RAMP_ID = 'paladio-ramp'

/**
 * Con una sola parada no hay degradado que emitir: el cuerpo va a color liso.
 * Es la misma comprobación que hace el componente, y por eso vive aquí y no
 * duplicada en los dos sitios con criterios que puedan separarse.
 */
export function rampIsGradient(paint: { ramp: unknown[] }): boolean {
  return paint.ramp.length > 1
}

function rampDefs(paint: SparkPaint, id: string): string {
  const stops = paint.ramp
    .map((s) => `    <stop offset="${s.offset}" stop-color="${s.color}"/>`)
    .join('\n')
  return [
    '  <defs>',
    `  <linearGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
      `x1="${paint.axis.x1}" y1="${paint.axis.y1}" x2="${paint.axis.x2}" y2="${paint.axis.y2}">`,
    stops,
    '  </linearGradient>',
    '  </defs>',
  ].join('\n')
}

function toPath(poly: Pt[]): string {
  const [first, ...rest] = poly
  return `M${r(first[0])} ${r(first[1])}` + rest.map(([x, y]) => `L${r(x)} ${r(y)}`).join('') + 'Z'
}

/**
 * Cuánto se acercan los puntos de control al vértice. 0.55 reproduce un arco
 * de circunferencia; por debajo, la curvatura entra y sale más gradualmente
 * —el redondeo continuo al que suena «estilo Apple»— en vez de saltar de recta
 * a arco de golpe.
 */
const CORNER_SMOOTH = 0.42

/**
 * El mismo polígono con las esquinas redondeadas. `t` es la distancia tangente:
 * se retrocede `t` desde el vértice por cada lado y se une con una cúbica.
 */
function toRoundedPath(poly: Pt[], t: number): string {
  if (t <= 0 || poly.length < 3) return toPath(poly)

  const n = poly.length
  const corners = poly.map((v, i) => {
    const prev = poly[(i + n - 1) % n]
    const next = poly[(i + 1) % n]
    const toPrev = [prev[0] - v[0], prev[1] - v[1]]
    const toNext = [next[0] - v[0], next[1] - v[1]]
    const lenP = Math.hypot(toPrev[0], toPrev[1]) || 1
    const lenN = Math.hypot(toNext[0], toNext[1]) || 1
    const uP: Pt = [toPrev[0] / lenP, toPrev[1] / lenP]
    const uN: Pt = [toNext[0] / lenN, toNext[1] / lenN]

    // Media arista como techo: si dos esquinas contiguas se comen más que eso,
    // sus curvas se solapan y el lado recto desaparece.
    const cut = Math.min(t, lenP / 2, lenN / 2)

    // Vértice casi recto: redondearlo no se ve y ensucia el path.
    const cosA = uP[0] * uN[0] + uP[1] * uN[1]
    if (cosA < -0.9995) return null

    const entry: Pt = [v[0] + uP[0] * cut, v[1] + uP[1] * cut]
    const exit: Pt = [v[0] + uN[0] * cut, v[1] + uN[1] * cut]
    const c1: Pt = [entry[0] + (v[0] - entry[0]) * (1 - CORNER_SMOOTH), entry[1] + (v[1] - entry[1]) * (1 - CORNER_SMOOTH)]
    const c2: Pt = [exit[0] + (v[0] - exit[0]) * (1 - CORNER_SMOOTH), exit[1] + (v[1] - exit[1]) * (1 - CORNER_SMOOTH)]
    return { entry, exit, c1, c2 }
  })

  const P = (p: Pt) => `${r(p[0])} ${r(p[1])}`
  const start = corners[0] ? corners[0].exit : poly[0]
  let d = `M${P(start)}`
  for (let i = 1; i <= n; i++) {
    const c = corners[i % n]
    if (!c) {
      d += `L${P(poly[i % n])}`
      continue
    }
    d += `L${P(c.entry)}C${P(c.c1)} ${P(c.c2)} ${P(c.exit)}`
  }
  return d + 'Z'
}

export function toSvg(
  pieces: Pt[][],
  fill: string,
  label: string,
  opts: { corner?: number; outlineWidth?: number; spark?: SparkPaint } = {},
): string {
  const corner = opts.corner ?? 0
  const accent = opts.spark ? accentIndex(pieces) : -1

  const body = pieces
    .map((poly, i) => {
      const d = corner > 0 ? toRoundedPath(poly, corner) : toPath(poly)
      // Con `spark` cada pieza lleva su tinta: la rampa el cuerpo, el acento la
      // disidente. Sin él, el color va una sola vez en el <svg> y las piezas no
      // dicen nada — que es lo que hace el fichero portable a currentColor.
      if (!opts.spark) return `  <path d="${d}"/>`
      const body = rampIsGradient(opts.spark) ? `url(#${RAMP_ID})` : opts.spark.ramp[0].color
      const paint = i === accent ? opts.spark.accent : body
      const strokeAttr = opts.outlineWidth ? 'stroke' : 'fill'
      return `  <path d="${d}" ${strokeAttr}="${paint}"/>`
    })
    .join('\n')

  // En modo perfil el color pasa al trazo y el relleno se apaga. `round` en
  // juntas y extremos evita que quede una esquina viva donde no hubo redondeo.
  const paint = opts.outlineWidth
    ? `fill="none" stroke="${fill}" stroke-width="${opts.outlineWidth}" stroke-linejoin="round" stroke-linecap="round"`
    : `fill="${fill}"`

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" ${paint} role="img" aria-label="${label}">`,
    ...(opts.spark && rampIsGradient(opts.spark) ? [rampDefs(opts.spark, RAMP_ID)] : []),
    body,
    '</svg>',
    '',
  ].join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// Las variantes
// ─────────────────────────────────────────────────────────────────────────────

const INK = '#1B2A6B' // azul profundo, la tinta de la referencia

/**
 * Grafito frío: gris con un punto azulado, no un neutro de oficina.
 *
 * Elegido con el contraste delante y no sólo por gusto: una marca de LÍNEA
 * apoya muchísima menos tinta que una rellena, así que necesita margen. Este
 * da 9.4:1 sobre blanco. Un gris medio tipo #6B747E se queda en 4.5:1 y a
 * tamaño pequeño el perfil se lava.
 */
const GRAPHITE = '#3F464E'

/**
 * La paleta de la marca de línea.
 *
 * DOS tintas planas y nada más: morado el cuerpo, rosa la pieza suelta.
 *
 * `ramp` admite varias paradas —el código de degradado sigue ahí— pero con una
 * sola el generador y el componente pintan color liso y no emiten
 * `<linearGradient>`: un degradado de un solo color es peso muerto en el DOM y
 * en el fichero.
 *
 * El contraste se sigue midiendo contra las cuatro superficies reales en cada
 * corrida. En el footer, que es donde vive la marca, el morado va sobrado
 * (5.95:1). La superficie donde no llega al 3:1 es la isla translúcida del
 * navbar sobre el héroe (2.06:1); está medido y está aceptado.
 */
const SPARK: SparkPaint = {
  // El eje va del vértice agudo de arriba a la derecha al de abajo a la
  // izquierda: la diagonal larga de la escuadra, la misma que sigue el corte.
  axis: { x1: 100, y1: 0, x2: 0, y2: 100 },
  ramp: [{ offset: 0, color: '#5B4BE0' }],
  accent: '#EF4A6B',
}

/**
 * Los fondos contra los que hay que medir. No son «claro y oscuro» en
 * abstracto: son las superficies REALES donde se pinta la marca hoy.
 */
const SURFACES: Array<[string, string]> = [
  ['footer blanco', '#FFFFFF'],
  ['isla clara del navbar', '#F2F3F5'],
  ['isla sobre el héroe', '#353535'],
  ['héroe oscuro', '#14161A'],
]

/** Luminancia relativa (WCAG) de un hex de 6 dígitos. */
function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const lin = ch.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

/** Contraste entre dos tintas, en la escala de WCAG. */
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a) + 0.05, luminance(b) + 0.05]
  return Math.max(x, y) / Math.min(x, y)
}

/** La variante elegida como marca de la compañía. La que ve la interfaz. */
const UI_MARK = 'io-skew.spark'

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

const VARIANTS: Array<{
  file: string
  label: string
  fill: string
  params: BandParams
  /** Si lleva paleta, la marca se pinta pieza a pieza en vez de a un solo color. */
  spark?: SparkPaint
}> = [
  {
    // Petición 1: la misma marca, ranura más fina.
    file: 'io-fine',
    label: 'Paladio',
    fill: INK,
    params: { ...CUT_BASE, cuts: [0.5], kerf: 4 },
  },
  {
    // Petición 2: un corte fino, escorado hacia el vértice de abajo.
    file: 'io-skew',
    label: 'Paladio',
    fill: INK,
    params: { ...CUT_BASE, cuts: [0.7], kerf: 4 },
  },
  {
    // Petición 3: dos cortes finos, ambos en la parte baja.
    file: 'io-twin',
    label: 'Paladio',
    fill: INK,
    params: { ...CUT_BASE, cuts: [0.68, 0.84], kerf: 3 },
  },
  {
    // La gemela para tamaños pequeños. Misma composición, ranura ensanchada:
    // a 16 px un kerf de 3 son 0,48 px y el corte se cierra. Un sistema de
    // marca serio tiene una versión compacta; no es un parche, es el oficio.
    file: 'io-twin.compact',
    label: 'Paladio',
    fill: INK,
    params: { ...CUT_BASE, cuts: [0.66, 0.83], kerf: 5.5 },
  },
  {
    // io-skew perfilada: sin relleno, sólo contorno, con las esquinas
    // redondeadas.
    //
    // El kerf sube de 4 a 10 por una razón dura, no estética: el trazo se pinta
    // centrado sobre el path, así que se come `trazo/2` por CADA lado de la
    // ranura. Con kerf 4 y trazo 4 el aire real es cero y las dos piezas se
    // fusionan — el corte, que es la marca, desaparece. Aire real = kerf-trazo.
    // El kerf sigue al trazo. El aire visible es `kerf - trazo`, así que al
    // adelgazar la línea de 4 a 3.2 hay que bajar el kerf de 10 a 9.2 o la
    // ranura se ensancha sola de 6 a 6.8 y cambia la proporción ya validada.
    file: 'io-skew.outline',
    label: 'Paladio',
    fill: GRAPHITE,
    params: { ...CUT_BASE, cuts: [0.68], kerf: 9.2, outlineWidth: 3.2, corner: 5 },
  },
  {
    // La marca en clave de LÍNEA-LUZ. Misma silueta y mismo corte que
    // `io-skew.outline` — la identidad no se toca—, dos cambios y nada más:
    //
    //  · el trazo baja de 3.2 a 2.8. Eso sólo se nota por encima de ~39 px:
    //    por debajo manda el engorde óptico de `MIN_STROKE_PX` y la línea sale
    //    idéntica a la de hoy. La marca no cambia en el navbar, cambia en el
    //    footer y en el panel de acceso, que es donde se lee como dibujo.
    //
    //  · el kerf NO baja con el trazo. Con `outline` el aire real eran 6
    //    unidades (9.2 - 3.2); aquí salen 6.4, y es deliberado: cuanto más fina
    //    la línea, más aire pide el hueco para no fundirse. Bajarlo a 8.2 para
    //    conservar el 6 de antes estrecharía además la ranura en los tamaños
    //    pequeños, donde el trazo ya viene engordado y el aire está justo.
    file: 'io-skew.spark',
    label: 'Paladio',
    fill: GRAPHITE, // sólo el respaldo del `.mono`; el color lo pone `spark`
    params: { ...CUT_BASE, cuts: [0.68], kerf: 9.2, outlineWidth: 2.8, corner: 5 },
    spark: SPARK,
  },
  {
    // La misma esquina redondeada, pero rellena: es la que aguanta a 16 px,
    // donde un contorno de 4 unidades se convierte en menos de un píxel.
    file: 'io-skew.round',
    label: 'Paladio',
    fill: INK,
    params: { ...CUT_BASE, cuts: [0.7], kerf: 4, corner: 5 },
  },
]

function main() {
  const outDir = resolve(process.cwd(), 'public/logos/io')
  mkdirSync(outDir, { recursive: true })

  // Sólo la escuadra: la silueta `peak` queda descartada. El código de SHAPES
  // sigue ahí por si hay que volver, pero no ensucia public/.
  for (const v of VARIANTS) {
    const pieces = buildMark(v.params, 'escuadra', v.file)
    const render = { corner: v.params.corner, outlineWidth: v.params.outlineWidth }
    writeFileSync(
      resolve(outDir, `${v.file}.svg`),
      toSvg(pieces, v.fill, v.label, { ...render, spark: v.spark }),
      'utf8',
    )
    // Gemela monocroma, para heredar el color del contexto igual que logo.svg.
    // La policroma NO tiene gemela: una marca a una tinta es el respaldo de la
    // de color, no otra marca, y por eso el `.mono` sale también aquí sin spark.
    writeFileSync(
      resolve(outDir, `${v.file}.mono.svg`),
      toSvg(pieces, 'currentColor', v.label, render),
      'utf8',
    )
    const air = v.params.outlineWidth
      ? ` · aire real ${r((v.params.kerf ?? 0) - v.params.outlineWidth)}`
      : ''
    console.log(`${v.file}: ${pieces.length} piezas${air}`)
    if (v.spark) {
      // Un color que no se mide es un color elegido a ojo. 3:1 es el suelo de
      // WCAG 1.4.11 para un gráfico no textual, y se exige contra TODAS las
      // superficies donde la marca se pinta — no sólo contra la más cómoda.
      for (const stop of [...v.spark.ramp.map((s) => s.color), v.spark.accent]) {
        const medidas = SURFACES.map(([name, bg]) => {
          const c = contrast(stop, bg)
          return `${name} ${r(c)}:1${c >= 3 ? '' : ' ⚠'}`
        })
        const peor = Math.min(...SURFACES.map(([, bg]) => contrast(stop, bg)))
        console.log(`  ${peor >= 3 ? '·' : '⚠'} ${stop} · ${medidas.join(' · ')}`)
      }
    }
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

  // Se emiten con el MISMO tratamiento que el .svg: si la variante elegida
  // lleva esquinas redondeadas o va perfilada, el componente inline tiene que
  // heredarlo o el navbar dibujaría otra marca distinta del fichero.
  const corner = chosen.params.corner ?? 0
  const stroke = chosen.params.outlineWidth ?? null
  const pieces = buildMark(chosen.params, 'escuadra', UI_MARK)
  const paths = pieces.map((poly) => (corner > 0 ? toRoundedPath(poly, corner) : toPath(poly)))
  const accent = chosen.spark ? accentIndex(pieces) : -1

  const palette = chosen.spark
    ? `/**
 * La rampa fría del cuerpo, en coordenadas del viewBox (\`userSpaceOnUse\`), y
 * el eje sobre el que se tiende. Va en unidades del viewBox y no en fracciones
 * de caja para que el degradado escale con la marca y no con el hueco donde se
 * pinte.
 */
export const IO_MARK_RAMP: readonly { offset: number; color: string }[] = [
${chosen.spark.ramp.map((s) => `  { offset: ${s.offset}, color: '${s.color}' },`).join('\n')}
]

export const IO_MARK_RAMP_AXIS = ${JSON.stringify(chosen.spark.axis)} as const

/** La tinta de la pieza que se sale de la familia. */
export const IO_MARK_ACCENT: string | null = '${chosen.spark.accent}'

/**
 * Índice de esa pieza dentro de \`IO_MARK_PATHS\`. Lo deriva el generador de la
 * geometría (la de menor área), no está escrito a mano: mover el corte
 * reordena las piezas y el acento seguiría a la suya.
 */
export const IO_MARK_ACCENT_PIECE = ${accent}
`
    : `/** Marca a una sola tinta: no hay rampa ni acento. */
export const IO_MARK_RAMP: readonly { offset: number; color: string }[] = []
export const IO_MARK_RAMP_AXIS = { x1: 0, y1: 0, x2: 100, y2: 100 } as const
export const IO_MARK_ACCENT: string | null = null
export const IO_MARK_ACCENT_PIECE = -1
`

  const body = `// GENERADO POR scripts/brand/gen-io-logo.ts — NO EDITAR A MANO.
// Regenerar con: npx tsx scripts/brand/gen-io-logo.ts

/** Variante de la marca que usa la interfaz. */
export const IO_MARK_NAME = '${UI_MARK}'

/** El viewBox en el que están trazados los paths. */
export const IO_MARK_VIEWBOX = '0 0 ${SIZE} ${SIZE}'

/**
 * Grosor del perfilado, o \`null\` si la marca va rellena. Cuando lleva valor,
 * los paths se pintan con \`stroke\` y \`fill="none"\`.
 */
export const IO_MARK_STROKE: number | null = ${stroke}

/** Las piezas de la marca. Se pintan con \`fill="currentColor"\`. */
export const IO_MARK_PATHS: readonly string[] = [
${paths.map((d) => `  '${d}',`).join('\n')}
]

${palette}`

  const out = resolve(process.cwd(), 'lib/brand/io-mark.generated.ts')
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, body, 'utf8')
  console.log(`lib/brand/io-mark.generated.ts: ${paths.length} piezas (${UI_MARK})`)
}

// Sólo al ejecutar el fichero: así el módulo se puede importar para tantear
// parámetros sin reescribir `public/`.
if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/brand/gen-io-logo.ts')) main()
