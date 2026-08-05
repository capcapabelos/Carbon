'use client'

/**
 * ⭐ La sección que explica POR QUÉ somos distintos, y la única que no se puede
 * contar sólo con palabras.
 *
 * El patrón está copiado de una landing de infraestructura que sí funciona:
 * ClickHouse dedica una sección entera a dos diagramas animados lado a lado —
 * fila contra columna — porque su diferencia es estructural y un párrafo no la
 * transmite. La nuestra también lo es, y es UNA sola cosa:
 *
 *   los demás construyen el grafo DIRECTAMENTE sobre las fuentes;
 *   nosotros ponemos un catálogo gobernado EN MEDIO.
 *
 * Por eso los dos diagramas son idénticos salvo por una pieza: la losa central.
 * Cualquier otra diferencia visual entre los dos paneles diluiría el argumento,
 * que es exactamente esa pieza y ninguna otra.
 *
 * El movimiento es CSS puro (`translateX` sobre círculos, con la distancia en
 * una custom property por punto). Sin JavaScript, sin librería de animación, y
 * la regla global de `prefers-reduced-motion` que ya monta el navbar lo apaga.
 */

import { Section, SectionHead, TONE } from './Shell'

const INK = TONE.dark.ink
const CREAM = '#F2EADB'
const ACCENT = '#8AB6E8'

// ── Geometría compartida por los dos diagramas ───────────────────────────────
// Las dos rejillas son la MISMA rejilla. Sólo cambia lo que hay en x=120..168.
const LANES = [60, 160, 260]
const SRC_W = 88
const BUS_IN = 240 // el colector vertical de entrada
const GRAPH_CX = 290
const GRAPH_R = 30
const BUS_OUT = 370

const SOURCES = ['Databases', 'SaaS apps', 'Documents']

function Chip({
  x,
  y,
  w,
  label,
  muted,
}: {
  x: number
  y: number
  w: number
  label: string
  muted?: boolean
}) {
  return (
    <g>
      <rect
        x={x}
        y={y - 15}
        width={w}
        height={30}
        rx={7}
        fill={muted ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.07)'}
        stroke="rgba(255,255,255,0.16)"
      />
      <text
        x={x + w / 2}
        y={y + 4}
        textAnchor="middle"
        fontSize={11}
        fill="rgba(255,255,255,0.78)"
      >
        {label}
      </text>
    </g>
  )
}

/** Un punto de dato viajando por un tramo horizontal. */
function Dot({ from, to, y, delay, color }: { from: number; to: number; y: number; delay: number; color: string }) {
  return (
    <circle
      className="pl-dot"
      cx={from}
      cy={y}
      r={3}
      fill={color}
      style={{ ['--pl-d' as string]: `${to - from}px`, animationDelay: `${delay}s` }}
    />
  )
}

function Hex({ cx, cy, r, label, accent }: { cx: number; cy: number; r: number; label: string; accent: boolean }) {
  const pts = Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i - Math.PI / 2
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`
  }).join(' ')
  return (
    <g>
      <polygon
        points={pts}
        fill={accent ? 'rgba(138,182,232,0.14)' : 'rgba(255,255,255,0.05)'}
        stroke={accent ? 'rgba(138,182,232,0.6)' : 'rgba(255,255,255,0.22)'}
      />
      <text x={cx} y={cy + 4} textAnchor="middle" fontSize={10.5} fill={accent ? ACCENT : 'rgba(255,255,255,0.7)'}>
        {label}
      </text>
    </g>
  )
}

/**
 * @param governed  true = nuestro camino (con la losa del catálogo en medio).
 */
function Diagram({ governed }: { governed: boolean }) {
  const line = governed ? 'rgba(255,255,255,0.26)' : 'rgba(255,255,255,0.16)'
  const dot = governed ? ACCENT : 'rgba(255,255,255,0.38)'
  const consumers = governed ? ['Agents', 'LLMs', 'Humans'] : ['Agent']

  return (
    <svg
      viewBox="0 0 600 320"
      width="100%"
      role="img"
      aria-label={
        governed
          ? 'Sources flow into a governed catalog, then into the Open Graph, then out to agents, LLMs and humans'
          : 'Sources flow straight into a graph, then out to an agent'
      }
      style={{ display: 'block', overflow: 'visible' }}
    >
      {/* Entradas + su tramo horizontal hasta el colector */}
      {LANES.map((y, i) => (
        <g key={y}>
          <Chip x={0} y={y} w={SRC_W} label={SOURCES[i]} muted />
          <line x1={SRC_W} y1={y} x2={BUS_IN} y2={y} stroke={line} strokeWidth={1.25} />
          <Dot from={SRC_W} to={BUS_IN} y={y} delay={i * 0.55} color={dot} />
        </g>
      ))}

      {/* ⭐ La pieza que ES la diferencia. */}
      {governed && (
        <g>
          <rect
            x={120}
            y={16}
            width={48}
            height={288}
            rx={10}
            fill="rgba(242,234,219,0.10)"
            stroke="rgba(242,234,219,0.55)"
          />
          <text
            transform="translate(150, 160) rotate(-90)"
            textAnchor="middle"
            fontSize={11}
            letterSpacing="0.12em"
            fill={CREAM}
          >
            GOVERNED CATALOG
          </text>
        </g>
      )}

      {/* Colector de entrada → grafo */}
      <line x1={BUS_IN} y1={LANES[0]} x2={BUS_IN} y2={LANES[2]} stroke={line} strokeWidth={1.25} />
      <line x1={BUS_IN} y1={160} x2={GRAPH_CX - GRAPH_R} y2={160} stroke={line} strokeWidth={1.25} />

      <Hex cx={GRAPH_CX} cy={160} r={GRAPH_R} label={governed ? 'Open Graph' : 'Graph'} accent={governed} />

      {/* Grafo → consumidores */}
      <line x1={GRAPH_CX + GRAPH_R} y1={160} x2={BUS_OUT} y2={160} stroke={line} strokeWidth={1.25} />
      {governed && <line x1={BUS_OUT} y1={LANES[0]} x2={BUS_OUT} y2={LANES[2]} stroke={line} strokeWidth={1.25} />}

      {consumers.map((label, i) => {
        const y = governed ? LANES[i] : 160
        return (
          <g key={label}>
            <line x1={BUS_OUT} y1={y} x2={430} y2={y} stroke={line} strokeWidth={1.25} />
            <Dot from={BUS_OUT} to={430} y={y} delay={0.3 + i * 0.55} color={dot} />
            <Chip x={430} y={y} w={140} label={label} />
          </g>
        )
      })}
    </svg>
  )
}

// ⚠️ Registro TÉCNICO a propósito, contra la regla de tono del resto de la
// página (ver LandingLayout). Ésta es la sección donde se entra en materia: el
// lector que llega hasta aquí ya ha comprado el problema y quiere la mecánica,
// y decir «where a value came from» en vez de «lineage» le hace perder tiempo.
// Si alguien vuelve a suavizar estos seis puntos, está borrando el argumento.
const NOTES = {
  theirs: [
    'The graph is wired straight to the systems it reads.',
    'Lineage is reconstructed afterwards, from query logs.',
    'Policy lives outside the path — it can annotate, not stop.',
  ],
  ours: [
    'One governed copy in open formats, with a coordinate per object.',
    'Lineage is emitted as the data is written, not inferred later.',
    'Policy is enforced in the plane the graph reads from.',
  ],
}

function Panel({
  kicker,
  title,
  notes,
  governed,
}: {
  kicker: string
  title: string
  notes: string[]
  governed: boolean
}) {
  return (
    <div
      style={{
        padding: 'clamp(1.5rem, 2.4vw, 2rem)',
        background: governed ? 'rgba(138,182,232,0.06)' : 'rgba(255,255,255,0.02)',
        border: `1px solid ${governed ? 'rgba(138,182,232,0.28)' : TONE.dark.line}`,
        borderRadius: 18,
      }}
    >
      <div
        style={{
          color: governed ? ACCENT : 'rgba(255,255,255,0.4)',
          fontSize: '0.72rem',
          fontWeight: 600,
          letterSpacing: '0.14em',
          textTransform: 'uppercase',
        }}
      >
        {kicker}
      </div>
      <h3
        style={{
          margin: '0.6rem 0 1.5rem',
          color: INK,
          fontSize: '1.15rem',
          fontWeight: 500,
          letterSpacing: '-0.015em',
        }}
      >
        {title}
      </h3>

      <Diagram governed={governed} />

      <ul style={{ listStyle: 'none', margin: '1.75rem 0 0', padding: 0, display: 'grid', gap: '0.7rem' }}>
        {notes.map((note) => (
          <li
            key={note}
            style={{
              display: 'flex',
              gap: '0.65rem',
              color: 'rgba(255,255,255,0.62)',
              fontSize: '0.92rem',
              lineHeight: 1.55,
            }}
          >
            <span
              aria-hidden="true"
              style={{
                flexShrink: 0,
                width: 6,
                height: 6,
                marginTop: '0.5em',
                background: governed ? ACCENT : 'rgba(255,255,255,0.28)',
                clipPath: 'polygon(100% 0, 0 100%, 100% 100%)',
              }}
            />
            <span>{note}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function CatalogInTheMiddle() {
  return (
    <Section tone="dark">
      <SectionHead
        tone="dark"
        eyebrow="What makes us different"
        title={<>Everyone builds the graph. We build the catalog underneath it.</>}
        lead={
          <>
            Knowledge-graph vendors wire the graph straight onto your systems. It reasons well and
            it inherits nothing — no governance, no lineage, no freshness. We put a governed,
            traceable catalog in between, so <strong style={{ color: '#fff', fontWeight: 600 }}>Open Graph</strong>{' '}
            is born governed instead of being governed afterwards.
          </>
        }
        maxWidth="70ch"
      />

      <div className="pl-two" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '1.25rem' }}>
        <Panel
          kicker="The usual way"
          title="Graph straight on the sources"
          notes={NOTES.theirs}
          governed={false}
        />
        <Panel
          kicker="Paladio"
          title="Graph on a governed catalog"
          notes={NOTES.ours}
          governed
        />
      </div>

      <p
        style={{
          margin: '2.5rem 0 0',
          maxWidth: '76ch',
          color: 'rgba(255,255,255,0.55)',
          fontSize: '0.98rem',
          lineHeight: 1.65,
        }}
      >
        The difference shows up the day someone asks your agent to justify an answer. A graph
        assembled over ungoverned sources can describe what it knows; it cannot tell you which
        version it read, whether that data was fresh, or which policy allowed it.
      </p>
    </Section>
  )
}
