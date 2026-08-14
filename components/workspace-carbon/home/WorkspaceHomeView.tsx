// components/workspace-carbon/home/WorkspaceHomeView.tsx
//
// El Home de Workspaces: la puerta desde la que se elige CON QUÉ HERRAMIENTA
// trabajar sobre el catálogo gobernado. Es un launcher de aplicaciones, no un
// dashboard de métricas — de ahí que no haya ni una gráfica, ni un delta, ni
// una flecha de tendencia en toda la vista.
//
// Vista PURA a propósito: cero hooks que puedan lanzar (nada de useWorkspace,
// useRouter ni useDarkMode), cero fetch, cero navegación propia. Todo entra por
// props y sale por callbacks, así que se puede montar en la app real, en una
// ruta de QA o en un test sin tocar una línea.
//
// NINGÚN dato remoto es load-bearing: la vista es completa y correcta con
// `{ apps, onLaunchApp }` y nada más. Si el resto de props no llega, las zonas
// que dependen de ellas sencillamente no se renderizan.
'use client';

import type { ReactElement } from 'react';
import { Button, Callout, Layer, Tile } from '@carbon/react';
import { ArrowRight, Catalog } from '@carbon/icons-react';
import AppLauncherCard from './AppLauncherCard';
import HomeMotif from './HomeMotif';
import type { WorkspaceApp, WorkspaceFact } from './appCatalog';
import styles from './home.module.css';

type WorkspaceHomeViewProps = {
  /** Aplicaciones a ofrecer. Normalmente `WORKSPACE_APPS`; un contenedor puede pasar una lista filtrada por permisos. */
  apps: readonly WorkspaceApp[];
  /** Nombre de la organización activa. Sin esto, el título cae en el genérico "Welcome to Workspaces" — nunca se deja el masthead sin encabezado. */
  organizationName?: string;
  /** Se dispara con el id de la app elegida. La vista no navega por su cuenta. */
  onLaunchApp: (id: string) => void;
  /** Hechos del masthead. Sin esto, la franja entera desaparece — no deja hueco ni skeleton. */
  facts?: readonly WorkspaceFact[];
  /** El catálogo no tiene ni una tabla: el único estado de la página que cambia qué debería hacer el usuario a continuación. */
  catalogIsEmpty?: boolean;
  /** Sin esto, el botón "Open catalog" no se pinta. */
  onOpenCatalog?: () => void;
  /** Sin esto, el aviso de catálogo vacío se queda sin acción. */
  onConnectSource?: () => void;
};

export default function WorkspaceHomeView({
  apps,
  onLaunchApp,
  facts,
  catalogIsEmpty = false,
  onOpenCatalog,
  onConnectSource,
  organizationName,
}: WorkspaceHomeViewProps): ReactElement {
  return (
    // La raíz es un <div>, NO un <main>: el shell ya posee la página y anidar
    // un segundo main es inválido. Dos capas: `.page` es la SUPERFICIE (a
    // sangre completa, alto completo) y `.pageInner` la COLUMNA DE CONTENIDO
    // (topada y centrada).
    <div className={styles.page}>
      {/* ── Zona superior ────────────────────────────────────────────────
          Banda a sangre completa: fondo un escalón más gris que la página y
          UNA regla al pie que la cierra de borde a borde. La regla vive en el
          elemento a sangre, NO en `.pageInner`, porque una línea topada a
          1180px se lee como el subrayado de una sección; a sangre se lee como
          el límite entre dos zonas de la pantalla, que es lo que es.

          `<Layer>` aquí es OBLIGATORIO, no decorativo: la banda pinta
          --cds-layer-01 y las tarjetas también son --cds-layer-01 por defecto,
          así que sin él las tarjetas DESAPARECERÍAN dentro de la banda. Layer
          las sube a --cds-layer-02 y recupera el escalón (blanco sobre gris en
          white, #393939 sobre #262626 en g100). El escalón se invierte respecto
          al de antes —antes la superficie era clara y la tarjeta gris— y por
          eso el orden banda→Layer es solidario: tocar uno sin el otro apaga el
          contraste. */}
      <div className={styles.topZone}>
        <HomeMotif />
        <Layer className={styles.pageInner}>
          {/* ── Masthead ──────────────────────────────────────────────────
              <div>, NUNCA <header>: un <header> que no está anidado en
              article/section/main reclama el landmark `banner`, que ya es del
              shell de la plataforma. */}
          <div className={styles.masthead}>
            <div className={styles.mastheadTop}>
              <div className={styles.mastheadText}>
                <h1 className={styles.title}>{organizationName ? `${organizationName} Workspace` : 'Welcome to Workspaces'}</h1>
                <p className={styles.subtitle}>
                  Iterate on your Index catalog&apos;s assets through notebooks, no-code flows, and AI
                  agents.
                </p>
              </div>
              {onOpenCatalog && (
                <div className={styles.mastheadActions}>
                  <Button kind="ghost" size="md" renderIcon={ArrowRight} onClick={onOpenCatalog}>
                    Open catalog
                  </Button>
                </div>
              )}
            </div>

            {/* Franja de hechos. <dl> real, con cada pareja envuelta en un <div>
                (agrupación válida en HTML5), para que la relación etiqueta-valor
                sobreviva a la linealización de un lector de pantalla en vez de
                convertirse en seis strings huérfanos. */}
            {facts && facts.length > 0 && (
              <dl className={styles.facts}>
                {facts.map((fact) => (
                  <div key={fact.id} className={styles.fact}>
                    <dt className={styles.factLabel}>{fact.label}</dt>
                    <dd className={styles.factValue}>
                      {fact.value === null ? (
                        <span className={styles.factUnknown}>—</span>
                      ) : (
                        fact.value
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>

          {/* ── Catálogo vacío ────────────────────────────────────────────
              `Callout`, NO `ActionableNotification`: éste último usa
              role="alertdialog" por defecto y ROBA EL FOCO al montar, que sobre
              una vista de aterrizaje es hostil. Callout no tiene botón de cerrar
              y es el correcto para un aviso in-page permanente. La rejilla se
              sigue pintando debajo a plena opacidad: atenuarla sería punitivo. */}
          {catalogIsEmpty && (
            <div className={styles.calloutSlot}>
              <Callout
                kind="info"
                lowContrast
                title="This catalog has no tables yet"
                subtitle="Connect a source to populate the warehouse. The applications below will have nothing to read until then."
                actionButtonLabel={onConnectSource ? 'Connect a source' : undefined}
                onActionButtonClick={onConnectSource}
              />
            </div>
          )}

          {/* ── Servicios ─────────────────────────────────────────────────── */}
          <section className={styles.apps} aria-labelledby="wh-apps-title">
            <div className={styles.sectionHead}>
              <h2 id="wh-apps-title" className={styles.sectionTitle}>
                Services
              </h2>
              <p className={styles.sectionHint}></p>
            </div>

            {apps.length === 0 ? (
              <Tile className={styles.emptyTile}>
                <Catalog size={20} aria-hidden="true" className={styles.emptyIcon} />
                <p className={styles.emptyTitle}>No applications are available</p>
                <p className={styles.emptyDesc}>
                  You do not have access to any application in this workspace yet. Ask a workspace
                  admin to grant you access.
                </p>
              </Tile>
            ) : (
              // <ul>/<li> real: el lector anuncia "list, 2 items" y permite saltar
              // app a app. La <li> es `display: grid` para que el tile estire solo
              // a la altura de su fila.
              <ul className={styles.appGrid}>
                {apps.map((app) => (
                  <li key={app.id} className={styles.appGridItem}>
                    <AppLauncherCard app={app} onLaunch={onLaunchApp} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </Layer>
      </div>
    </div>
  );
}
