'use client';

// Sidebar PRINCIPAL de la plataforma — nuevo e independiente del sidebar de
// WorkspaceShell (no se miró ni se tocó ese componente ni su CSS). Construido
// sobre el UI Shell real de Carbon (SideNav/SideNavMenu/SideNavLink), que es
// exactamente el patrón de navegación que usa IBM Cloud / Watson en sus
// consolas — no una reconstrucción a mano como CatalogTree, porque aquí el
// propio componente empaquetado ya resuelve todo lo que se necesita
// (expand/collapse por sección, estado activo, foco, teclado).
import { useState, useEffect, type ComponentType, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { useUser, useOrganization, UserButton } from '@clerk/nextjs';
import { SideNav, SideNavItems, SideNavLink, SideNavMenu, SideNavMenuItem, IconButton } from '@carbon/react';
import { Home, Folder, Db2Database, Security, MachineLearningModel, Flow, Code, Activity, SidePanelClose, SidePanelOpen, Enterprise, ChevronRight, Sun, Moon } from '@carbon/icons-react';
import IoMark from '@/components/brand/IoMark';
import { BRAND_NAME, wordmarkFontPx, wordmarkGapPx } from '@/lib/brand/wordmark';
import { useDarkMode } from '@/context/DarkModeContext';
import { getAppRootUrl } from '@/lib/workspace/url';
import { usePersistedExpandedSections } from './usePersistedExpandedSections';
import { isPlatformNavEnabled } from '@/lib/workspace/platformNav';
import styles from './PlatformSidebar.module.css';

// `SideNavLink`/`SideNavMenuItem` son polimórficos (genéricos sobre el
// elemento HTML que renderizan vía `as`), y TS se atraganta comprobando el
// JSX contra esa unión completa ("union type too complex to represent") en
// cuanto aparecen más de un par de usos. Aquí nunca se pasa `as` — siempre
// son `<a>` — así que se acota el tipo a la forma concreta que de verdad se
// usa, y se resuelve la explosión combinatoria de una vez.
type ConcreteNavLinkProps = {
  href: string;
  renderIcon?: ComponentType;
  isActive?: boolean;
  onClick?: (e: MouseEvent) => void;
  className?: string;
  'aria-disabled'?: boolean;
  title?: string;
  children?: ReactNode;
};
// `@ts-expect-error`, no un cast: hasta comparar la unión polimórfica contra
// la forma concreta (con `as`, con `as unknown as`, con una anotación de
// tipo) es el cómputo que TS no puede terminar de representar. Suprimir el
// diagnóstico en la asignación es lo único que funciona — el checker ya
// concluyó "demasiado complejo" (no cuelga, sólo se rinde), así que no hay
// nada que perder silenciando justo esta línea. Nunca se pasa `as` en el
// JSX de abajo, así que el recorte de tipos es honesto, no un engaño.
// @ts-expect-error — ver nota arriba: unión polimórfica de SideNavLink irrepresentable.
const NavLink: ComponentType<ConcreteNavLinkProps> = SideNavLink;
// @ts-expect-error — ver nota arriba: unión polimórfica de SideNavMenuItem irrepresentable.
const NavMenuItem: ComponentType<Omit<ConcreteNavLinkProps, 'renderIcon'>> = SideNavMenuItem;

// El ancho real cuando está expandido — lo consume quien monte este sidebar
// para reservarle sitio al contenido de al lado. Colapsado baja a 48px (el
// ancho base del propio `.cds--side-nav` de Carbon).
export const PLATFORM_SIDEBAR_WIDTH = 256;
export const PLATFORM_SIDEBAR_WIDTH_COLLAPSED = 48;

// Lado del triángulo en la cabecera del sidebar, en px. Mismo mecanismo que
// el footer de la landing (components/landing/Footer.tsx): el tamaño de la
// palabra y la separación salen de la marca, no a ojo.
const MARK_PX = 20;

type NavLeaf = { id: string; label: string };
type NavGroup = { label: string; children: NavLeaf[] };
// A section can be a flat list of leaves, a set of labeled sub-groups
// (Open Graph), or — Catalog only, so far — both at once: top-level leaves
// followed by one labeled group underneath.
type NavSection = {
  id: string;
  label: string;
  icon: ComponentType;
  children?: NavLeaf[];
  groups?: NavGroup[];
};

function sectionLeaves(section: NavSection): NavLeaf[] {
  return [...(section.children ?? []), ...(section.groups ?? []).flatMap((g) => g.children)];
}

// Estructura completa, visible siempre. Qué entrada NAVEGA y a dónde no se
// decide aquí: lo dice `lib/workspace/platformNav.ts`, la única tabla de
// destinos, igual para las seis pantallas que montan este sidebar. Las hojas
// sin pantalla detrás se pintan deshabilitadas (`isPlatformNavEnabled`) en
// vez de tragarse el click en silencio.
const SECTIONS: NavSection[] = [
  {
    id: 'projects',
    label: 'Projects',
    icon: Folder,
    children: [
      { id: 'projects.workspaces', label: 'Workspaces' },
      { id: 'projects.files', label: 'Files' },
    ],
  },
  {
    id: 'catalog',
    label: 'Data',
    icon: Db2Database,
    children: [
      { id: 'catalog.warehouse-explorer', label: 'Catalog' },
      { id: 'catalog.share', label: 'Share' },
      // Antes su propia sección ("Data"), suprimida — Ingestion y Jobs viven
      // aquí ahora. Los ids se quedan como estaban (`data.ingestion`,
      // `data.jobs`): platformNav.ts los busca por id exacto, no por el
      // prefijo de la sección, así que moverlos de sitio no rompe su destino.
      { id: 'data.ingestion', label: 'Data Origins' },
      { id: 'data.jobs', label: 'Jobs' },
    ],
  },
  {
    id: 'governance',
    label: 'Governance',
    icon: Security,
    // Antes un grupo dentro de "Data" ("Catalog"), ahora sección propia al
    // mismo nivel. Los ids se quedan con el prefijo `catalog.governance.*`
    // que ya tenían — igual que `data.ingestion`/`data.jobs` al moverse a
    // "Data", platformNav.ts resuelve por id exacto, no por sección, así que
    // renombrar el prefijo no aporta nada y sólo arriesga romper algo.
    //
    // SIN AGRUPAR A PROPÓSITO: hubo un intento de partir esto en Access/Auth,
    // pero el reparto no encajaba (ninguna entrada es "auth" en el sentido de
    // autenticación) — se prefirió una lista plana hasta que haya un criterio
    // de partición real.
    //
    // 2026-08-15: `Permissions & Policies` → `Access Control Policies`
    // (mismo hueco, sólo el label cambia — nada consumía el id todavía).
    // `Column Mask` se retira (no llegó a tener pantalla ni caso de uso
    // declarado). `Roles & Groups` se partió en dos hojas (Roles/Groups),
    // `Roles` se fundió un momento en `Permissions & Privileges` →
    // `Roles & Privileges`, y esa combinación se deshizo: los privilegios no
    // son una entidad que se cree/edite aquí (los define cada objeto; un rol
    // sólo marca cuáles tiene), así que la hoja se queda en `Roles` a secas
    // — el catálogo de privilegios vive dentro del editor de rol, de sólo
    // lectura, no como sección propia. `Groups` se queda separada —
    // pertenencia a grupo es un concepto distinto de rol. Ninguna hoja
    // nueva/renombrada tiene pantalla propia todavía salvo `Roles` (ver
    // roles/, visual-only) — el resto sigue "declarada, sin destino" (ver
    // platformNav.ts).
    children: [
      { id: 'catalog.governance.access-control-policies', label: 'Access Control Policies' },
      { id: 'catalog.governance.roles', label: 'Roles' },
      { id: 'catalog.governance.tags', label: 'Tags' },
      { id: 'catalog.governance.data-quality', label: 'Data Quality' },
      { id: 'catalog.governance.properties', label: 'Properties' },
      // Vuelve desde Observability — mismo id (`catalog.lineage`), mismo
      // destino (shell view 'lineage' en platformNav.ts). Vivía aquí
      // originalmente; bajó a Observability en algún punto y ahora pivota
      // de vuelta — linaje es "de dónde viene y a dónde va este dato", el
      // mismo terreno que Tags/Data Quality/Properties, no una métrica de
      // salud operacional.
      { id: 'catalog.lineage', label: 'Lineage' },
      { id: 'catalog.governance.groups', label: 'Groups' },
      { id: 'catalog.governance.users', label: 'Users' },
      { id: 'catalog.governance.service-accounts', label: 'Service Accounts' },
      { id: 'catalog.governance.api-tokens', label: 'API Tokens' },
    ],
  },
  {
    id: 'ai-ml',
    label: 'AI/ML',
    icon: MachineLearningModel,
    children: [
      { id: 'ai-ml.models', label: 'Models' },
      { id: 'ai-ml.features', label: 'Features' },
      { id: 'ai-ml.functions', label: 'Functions' },
      { id: 'ai-ml.experiments', label: 'Experiments' },
    ],
  },
  {
    id: 'open-graph',
    label: 'Open Graph',
    icon: Flow,
    groups: [
      {
        label: 'Graph',
        children: [
          { id: 'open-graph.explorer', label: 'Explorer' },
          { id: 'open-graph.query', label: 'Query' },
          { id: 'open-graph.designer', label: 'Designer' },
          { id: 'open-graph.monitoring', label: 'Monitoring' },
        ],
      },
      {
        label: 'AI',
        children: [
          { id: 'open-graph.ai-studio', label: 'AI Studio' },
          { id: 'open-graph.agents', label: 'Agents' },
          { id: 'open-graph.ai-functions', label: 'AI functions' },
          { id: 'open-graph.deployments', label: 'Deployments' },
          { id: 'open-graph.sandboxes', label: 'Sandboxes' },
          { id: 'open-graph.evaluation-queues', label: 'Evaluation Queues' },
        ],
      },
    ],
  },
  {
    id: 'sql',
    label: 'SQL',
    icon: Code,
    children: [
      { id: 'sql.sql-editor', label: 'SQL Editor' },
      { id: 'sql.query-history', label: 'Query History' },
    ],
  },
  {
    id: 'observability',
    label: 'Observability',
    icon: Activity,
    children: [
      { id: 'observability.overview', label: 'Overview' },
      { id: 'observability.alerts', label: 'Alerts' },
      { id: 'observability.quality-tests', label: 'Quality Tests' },
    ],
  },
];

// Extraído aparte a propósito: `SideNavMenuItem` es polimórfico (genérico
// sobre el elemento que renderiza), y TS se atraganta ("union type too
// complex to represent") si esa inferencia ocurre dentro de un `.map()`
// inline. Con un componente propio de props concretas, el tipo se resuelve
// una sola vez.
function NavLeafItem({ child, activeId, onSelect }: { child: NavLeaf; activeId: string | null; onSelect: (id: string) => void }): ReactElement {
  const enabled = isPlatformNavEnabled(child.id);
  return (
    <NavMenuItem
      href={`#${child.id}`}
      isActive={activeId === child.id}
      className={enabled ? undefined : styles.navLeafDisabled}
      aria-disabled={enabled ? undefined : true}
      // El resto de etiquetas del menú están en inglés; el tooltip también.
      title={enabled ? undefined : 'Not available yet'}
      onClick={(e) => {
        e.preventDefault();
        if (enabled) onSelect(child.id);
      }}
    >
      {child.label}
    </NavMenuItem>
  );
}

type PlatformSidebarProps = {
  /**
   * Entrada activa (id de Home o de una hoja, p. ej. "catalog.lineage").
   * Tres estados, no dos:
   *   - `undefined` → no controlado: el componente lleva su propio estado.
   *   - un id       → controlado, esa entrada resaltada.
   *   - `null`      → CONTROLADO y nada resaltado. Es lo que pasa la pantalla
   *     cuando su vista actual no vive en el sidebar. Sin este tercer estado,
   *     `activeId ?? internalActiveId` caía al estado interno y el resaltado
   *     se quedaba pegado a lo último que se pulsó — señalando una entrada
   *     donde el usuario ya no está.
   */
  activeId?: string | null;
  /** Se dispara al elegir Home o una hoja. Opcional: sin backend detrás, el componente igual funciona con su estado interno. */
  onNavigate?: (id: string) => void;
  /** Colapsado/expandido, para cuando quien lo monta ya tiene ese estado (p. ej. persistido). Sin esto, el componente lleva el suyo (arranca expandido). */
  expanded?: boolean;
  /** Se dispara al colapsar/expandir — para que quien lo monte pueda correr el contenido de al lado (ver PLATFORM_SIDEBAR_WIDTH{,_COLLAPSED}) y, si quiere, persistir el estado. */
  onExpandedChange?: (expanded: boolean) => void;
};

export default function PlatformSidebar({
  activeId: controlledActiveId,
  onNavigate,
  expanded: controlledExpanded,
  onExpandedChange,
}: PlatformSidebarProps) {
  const [internalActiveId, setInternalActiveId] = useState<string | null>('home');
  // `!== undefined`, no `??`: ver la nota de `activeId` en los props — `null`
  // es un valor controlado legítimo ("nada activo"), no "usa el interno".
  const activeId = controlledActiveId !== undefined ? controlledActiveId : internalActiveId;
  const [internalExpanded, setInternalExpanded] = useState(true);
  const expanded = controlledExpanded ?? internalExpanded;
  const { expandedSections, toggleSection, openSection, hydrated: sectionsHydrated } = usePersistedExpandedSections();

  // ── Pie: organización activa, tema, cuenta — todo real, mismos hooks que
  // ya usa el resto de la app (CatalogTree, WarehouseCatalogSidebar). ──
  const { darkMode, toggleDarkMode } = useDarkMode();
  const { organization: activeOrg } = useOrganization();
  const orgLabel = activeOrg?.name || 'Personal';
  const { user, isLoaded, isSignedIn } = useUser();
  // Clerk no resuelve hasta después de hidratar: sin esta guarda, el server
  // (isLoaded siempre false) y el cliente (isLoaded true al toque) pintan
  // árboles distintos y React se queja de un mismatch de hidratación.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const navigate = (id: string) => {
    setInternalActiveId(id);
    onNavigate?.(id);
  };

  const setExpanded = (next: boolean) => {
    setInternalExpanded(next);
    onExpandedChange?.(next);
  };

  const toggleExpanded = () => setExpanded(!expanded);

  return (
    <SideNav
      aria-label="Platform navigation"
      expanded={expanded}
      isChildOfHeader={false}
      addFocusListeners={false}
      addMouseListeners={false}
      className={styles.sideNav}
    >
      <div className={`${styles.brand} ${!expanded ? styles.brandCollapsed : ''}`}>
        {expanded && (
          <div className={styles.brandGroup} style={{ gap: wordmarkGapPx(MARK_PX) }}>
            <IoMark size={MARK_PX} className={styles.brandMark} />
            <span className={styles.brandName} style={{ fontSize: wordmarkFontPx(MARK_PX) }}>
              {BRAND_NAME}
            </span>
          </div>
        )}
        <IconButton
          kind="ghost"
          size="sm"
          label={expanded ? 'Collapse navigation' : 'Expand navigation'}
          onClick={toggleExpanded}
          className={styles.collapseToggle}
        >
          {expanded ? <SidePanelClose size={16} /> : <SidePanelOpen size={16} />}
        </IconButton>
      </div>

      <SideNavItems>
        <NavLink
          href="#home"
          renderIcon={Home}
          isActive={activeId === 'home'}
          onClick={(e) => {
            e.preventDefault();
            navigate('home');
          }}
        >
          Home
        </NavLink>

        {SECTIONS.map((section) => {
          const sectionIsActive = sectionLeaves(section).some((c) => c.id === activeId);
          return (
            <SideNavMenu
              // Carbon lee `defaultExpanded` SÓLO al montar: no hay prop
              // `expanded`/`onToggle` con la que corregirlo después. Así que
              // la clave lleva todo lo que debe poder reabrir una sección, y
              // un cambio en cualquiera de ellos la remonta leyendo el
              // `defaultExpanded` de abajo:
              //   - `sectionsHydrated`: localStorage llega en un efecto
              //     post-montaje (ver usePersistedExpandedSections).
              //   - `expanded`: con el rail a 48px el submenú queda fuera de
              //     vista; al expandirlo hay que repintarlo abierto.
              //   - `sectionIsActive`: navegar dentro del shell cambia la
              //     sección activa sin desmontar el sidebar, y la sección de
              //     destino tiene que abrirse sola.
              key={`${section.id}-${sectionsHydrated ? 'hydrated' : 'initial'}-${expanded ? 'wide' : 'rail'}-${sectionIsActive ? 'active' : 'idle'}`}
              title={section.label}
              renderIcon={section.icon}
              isActive={sectionIsActive}
              defaultExpanded={sectionIsActive || expandedSections.has(section.id)}
              onClick={(e) => {
                // SideNavMenu has no onToggle — its own expand/collapse
                // button lives inside this <li> and the click bubbles up
                // here. Only persist on that button, not on a leaf link
                // (<a>) navigation click, which also bubbles through.
                if (!(e.target as HTMLElement).closest('button')) return;
                if (expanded) {
                  toggleSection(section.id);
                  return;
                }
                // Rail colapsado: el submenú de Carbon se abre igual, pero
                // dentro de una columna de 48px con overflow oculto — el
                // click parecía no hacer NADA. Con el rail así, pulsar una
                // sección significa "enséñamela": ensancha y ábrela.
                openSection(section.id);
                setExpanded(true);
              }}
            >
              {section.children?.map((child) => (
                <NavLeafItem key={child.id} child={child} activeId={activeId} onSelect={navigate} />
              ))}
              {section.groups?.map((group) => (
                <li key={group.label} className={styles.navGroup}>
                  <span className={styles.navGroupLabel}>{group.label}</span>
                  <ul className={styles.navGroupList}>
                    {group.children.map((child) => (
                      <NavLeafItem key={child.id} child={child} activeId={activeId} onSelect={navigate} />
                    ))}
                  </ul>
                </li>
              ))}
            </SideNavMenu>
          );
        })}
      </SideNavItems>

      <div className={`${styles.footer} ${!expanded ? styles.footerCollapsed : ''}`}>
        {expanded && <div className={styles.footerLabel}>Organization</div>}
        <button
          type="button"
          className={styles.orgRow}
          onClick={() => navigate('organization')}
          title={!expanded ? orgLabel : undefined}
        >
          <Enterprise size={16} className={styles.icon} />
          {expanded && <span className={styles.orgName}>{orgLabel}</span>}
          {expanded && <ChevronRight size={16} className={styles.chevronIcon} />}
        </button>

        <button
          type="button"
          className={styles.footerRow}
          onClick={toggleDarkMode}
          title={!expanded ? (darkMode ? 'Light mode' : 'Dark mode') : undefined}
        >
          {darkMode ? <Sun size={16} className={styles.icon} /> : <Moon size={16} className={styles.icon} />}
          {expanded && <span className={styles.footerRowLabel}>{darkMode ? 'Light mode' : 'Dark mode'}</span>}
        </button>

        {mounted && isLoaded && isSignedIn && (
          <div className={styles.accountRow} title={!expanded ? (user?.fullName || 'Account') : undefined}>
            <UserButton afterSignOutUrl={getAppRootUrl('/sign-in')} />
            {expanded && <span className={styles.accountLabel}>{user?.firstName || 'Account'}</span>}
          </div>
        )}
      </div>
    </SideNav>
  );
}
