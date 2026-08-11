// components/workspace-carbon/home/appCatalog.ts
//
// El catálogo de aplicaciones del Home de Workspaces, como DATO. Añadir la
// app nº3 es añadir un objeto a `WORKSPACE_APPS`: la vista no nombra ninguna
// aplicación y su JSX no se toca nunca.
//
// Decisión central: `as const satisfies` en vez de una anotación de tipo.
// `satisfies` valida cada campo contra `WorkspaceApp`, y `as const` conserva
// los literales para poder DERIVAR la unión de ids. Con una anotación normal
// (`: WorkspaceApp[]`) los ids colapsarían a `string` y el cierre de seguridad
// del cableado (`Record<WorkspaceAppId, …>`) dejaría de existir.

import type { CarbonIconType } from '@carbon/icons-react';
import { Notebook, FlowModeler } from '@carbon/icons-react';

/**
 * Sólo dos estados. `coming-soon` NO se pinta con `disabled`: renderiza un
 * Tile plano (ver AppLauncherCard) para que la tarjeta siga siendo texto
 * legible y siga en el árbol de accesibilidad — una tarjeta que existe para
 * anunciar una capacidad futura y que no se puede leer no sirve para nada.
 */
export type WorkspaceAppStatus = 'available' | 'coming-soon';

export interface WorkspaceApp {
  /**
   * Estable y persistible (telemetría, favoritos futuros). NUNCA derivarlo del
   * nombre: el nombre es copy y cambia; el id es contrato.
   */
  readonly id: string;

  /**
   * <= 24 caracteres. Las filas de un CSS grid son de altura igual, así que un
   * nombre largo estira TODA su fila. El clamp de 2 líneas pone techo, pero el
   * tope de caracteres es la defensa real.
   */
  readonly name: string;

  /**
   * UNA línea, verbo primero, termina en punto. <= 55 caracteres. Es el «qué es
   * esto en seis palabras», y va en `--cds-text-primary` porque es contenido,
   * no pie de foto.
   */
  readonly promise: string;

  /**
   * 1-2 frases, <= 200 caracteres. El CSS la recorta a 3 líneas; el recorte es
   * SÓLO visual — el texto completo se queda en el DOM y lo lee el lector.
   */
  readonly description: string;

  /**
   * Chips de alcance, <= 22 caracteres cada uno (por encima, el Tag parte línea
   * feo). La fila envuelve, así que el número no está topado — pero cuantos más
   * chips, más alta la fila entera de la rejilla (en un CSS grid todas las
   * tarjetas de una fila miden igual).
   * REGLA DE COPY: son palabras de ALCANCE, no promesas de feature. El Home se
   * entrega ANTES que las apps, así que «Scheduled runs» o «Column-level
   * lineage» serían mentiras medibles el día 1.
   */
  readonly capabilities: readonly string[];

  /**
   * Contrato de datos, mitad izquierda del pie de la tarjeta. Frase nominal en
   * minúscula: se concatena como «Reads {reads}». Responde la única pregunta
   * que un usuario enterprise se hace ante una herramienta nueva —qué va a
   * TOCAR de mis datos— y obliga a toda app futura a declararse.
   */
  readonly reads: string;

  /** Mitad derecha del pie: «Writes {writes}». Mismo formato. */
  readonly writes: string;

  /**
   * Un icono de Carbon (componente, para que TypeScript verifique que existe)
   * o el path a un logo de marca en `public/logos/` (string), para apps de
   * terceros cuyo icono es una marca reconocible y no un glifo de Carbon.
   */
  readonly icon: CarbonIconType | string;

  readonly status: WorkspaceAppStatus;
}

export const WORKSPACE_APPS = [
  {
    id: 'notebooks',
    name: 'Code Workspaces',
    promise: 'Write and launch data transformation code.',
    description:
      'Develop and deploy scalable data transformation code for your project using Python, Java and SQL.',
    capabilities: ['Code', 'Python', 'Java', 'SQL', 'Data transformation', 'Ad-hoc analysis', 'Repositories', 'Agents'],
    reads: 'any table in the catalog',
    writes: 'tables you choose to save',
    icon: Notebook,
    status: 'available',
  },
  {
    id: 'carbon-flows',
    name: 'Carbon Flows',
    promise: 'Build pipelines by connecting nodes on a canvas.',
    description:
      'Turn raw, dirty, and semi-structured data into trusted Silver and Gold tables — clean, parse, join, and transform with 30+ operators, from SQL and Python to AI, all on a visual canvas.',
    capabilities: ['Low code', 'Agents', 'Visual canvas', 'Joins and filters', 'Curation', 'Pipelines', 'ETL'],
    reads: 'source tables and files',
    writes: 'curated tables in the catalog',
    icon: FlowModeler,
    status: 'available',
  },
  {
    id: 'streamlit',
    name: 'Streamlit App',
    promise: 'Build interactive web apps with only Python.',
    description:
      'Turn a Python script into a dashboard, form or data tool — no HTML, CSS or JavaScript. Run it directly on the platform, with no external servers to manage.',
    capabilities: ['Python', 'Dashboards', 'Forms', 'Hosted in-platform', 'Applications'],
    reads: 'tables you connect in code',
    writes: 'nothing in the catalog',
    icon: '/logos/streamlit.svg',
    status: 'available',
  },
] as const satisfies readonly WorkspaceApp[];

/**
 * `'notebooks' | 'carbon-flows' | 'streamlit'` — DERIVADO del array, nunca escrito a mano.
 * Éste es el cierre de seguridad de toda la extensibilidad: quien cablee el
 * Home declara `Record<WorkspaceAppId, () => void>`, que es exhaustivo, así que
 * añadir una app al catálogo ROMPE LA COMPILACIÓN hasta que se le da destino.
 * Ninguna aplicación puede aterrizar en el Home siendo un botón muerto.
 */
export type WorkspaceAppId = (typeof WORKSPACE_APPS)[number]['id'];

/**
 * Hecho de la franja del masthead. `value: null` significa
 * conocido-pero-no-cargado y se pinta con un guion largo. Si el array entero
 * es `undefined`, la franja NO se renderiza: nada de cementerio de skeletons.
 * NUNCA se pinta 0 por «no lo sé» — en esta página el cero es un estado con
 * significado propio.
 */
export interface WorkspaceFact {
  readonly id: string;
  readonly label: string;
  readonly value: string | number | null;
}
