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
import { Home, Folder, Db2Database, MachineLearningModel, Flow, Code, DataBase, Activity, SidePanelClose, SidePanelOpen, Enterprise, ChevronRight, Sun, Moon } from '@carbon/icons-react';
import IoMark from '@/components/brand/IoMark';
import { BRAND_NAME, wordmarkFontPx, wordmarkGapPx } from '@/lib/brand/wordmark';
import { useDarkMode } from '@/context/DarkModeContext';
import { getAppRootUrl } from '@/lib/workspace/url';
import { usePersistedExpandedSections } from './usePersistedExpandedSections';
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
// A section is either a flat list of leaves, or (Open Graph only, so far)
// a couple of labeled sub-groups within the same expandable menu.
type NavSection =
  | { id: string; label: string; icon: ComponentType; children: NavLeaf[] }
  | { id: string; label: string; icon: ComponentType; groups: NavGroup[] };

function sectionLeaves(section: NavSection): NavLeaf[] {
  return 'groups' in section ? section.groups.flatMap((g) => g.children) : section.children;
}

// Estructura completa, visible siempre. Sólo Catalog>Warehouse Explorer,
// SQL>SQL Editor y Data>Ingestion tienen un destino real en WorkspaceShell
// hoy (ver mapViewTypeToPlatformNavId ahí) — el resto de hojas se ven pero
// WorkspaceShell.onNavigate las ignora hasta que tengan vista propia.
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
    label: 'Catalog',
    icon: Db2Database,
    children: [
      { id: 'catalog.warehouse-explorer', label: 'Warehouse Explorer' },
      { id: 'catalog.data-governance', label: 'Data Governance' },
      { id: 'catalog.lineage', label: 'Lineage' },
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
  {
    id: 'data',
    label: 'Data',
    icon: DataBase,
    children: [
      { id: 'data.ingestion', label: 'Ingestion' },
      { id: 'data.jobs', label: 'Jobs' },
    ],
  },
];

// Extraído aparte a propósito: `SideNavMenuItem` es polimórfico (genérico
// sobre el elemento que renderiza), y TS se atraganta ("union type too
// complex to represent") si esa inferencia ocurre dentro de un `.map()`
// inline. Con un componente propio de props concretas, el tipo se resuelve
// una sola vez.
function NavLeafItem({ child, activeId, onSelect }: { child: NavLeaf; activeId: string; onSelect: (id: string) => void }): ReactElement {
  return (
    <NavMenuItem
      href={`#${child.id}`}
      isActive={activeId === child.id}
      onClick={(e) => {
        e.preventDefault();
        onSelect(child.id);
      }}
    >
      {child.label}
    </NavMenuItem>
  );
}

type PlatformSidebarProps = {
  /** Entrada activa (id de Home o de una hoja, p. ej. "catalog.lineage"). Sin esto, el componente lleva su propio estado. */
  activeId?: string;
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
  const [internalActiveId, setInternalActiveId] = useState('home');
  const activeId = controlledActiveId ?? internalActiveId;
  const [internalExpanded, setInternalExpanded] = useState(true);
  const expanded = controlledExpanded ?? internalExpanded;
  const { expandedSections, toggleSection, hydrated: sectionsHydrated } = usePersistedExpandedSections();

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

  const toggleExpanded = () => {
    const next = !expanded;
    setInternalExpanded(next);
    onExpandedChange?.(next);
  };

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
              // Remounts once localStorage finishes loading (post-mount
              // effect in usePersistedExpandedSections) so `defaultExpanded`
              // — only read by Carbon on mount — picks up the restored
              // value. See that hook for why this can't just be a prop update.
              key={`${section.id}-${sectionsHydrated ? 'hydrated' : 'initial'}`}
              title={section.label}
              renderIcon={section.icon}
              isActive={sectionIsActive}
              defaultExpanded={sectionIsActive || expandedSections.has(section.id)}
              onClick={(e) => {
                // SideNavMenu has no onToggle — its own expand/collapse
                // button lives inside this <li> and the click bubbles up
                // here. Only persist on that button, not on a leaf link
                // (<a>) navigation click, which also bubbles through.
                if ((e.target as HTMLElement).closest('button')) toggleSection(section.id);
              }}
            >
              {'groups' in section
                ? section.groups.map((group) => (
                    <li key={group.label} className={styles.navGroup}>
                      <span className={styles.navGroupLabel}>{group.label}</span>
                      <ul className={styles.navGroupList}>
                        {group.children.map((child) => (
                          <NavLeafItem key={child.id} child={child} activeId={activeId} onSelect={navigate} />
                        ))}
                      </ul>
                    </li>
                  ))
                : section.children.map((child) => (
                    <NavLeafItem key={child.id} child={child} activeId={activeId} onSelect={navigate} />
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
