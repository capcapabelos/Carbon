// components/workspace-carbon/home/AppLauncherCard.tsx
//
// La tarjeta de una aplicación del launcher. Vive en su propio fichero, con
// props CONCRETAS, a propósito: PlatformSidebar.tsx documenta que TypeScript se
// atraganta ("union type too complex to represent") infiriendo los componentes
// polimórficos de Carbon dentro de un `.map()` inline, y un launcher es
// literalmente `apps.map(...)`. Con un componente propio el tipo se resuelve
// una sola vez.
'use client';

import type { ReactElement } from 'react';
import Image from 'next/image';
import { ClickableTile, Tile, Tag } from '@carbon/react';
import type { WorkspaceApp } from './appCatalog';
import styles from './home.module.css';

type AppLauncherCardProps = {
  app: WorkspaceApp;
  /** Se dispara con el id de la app. La tarjeta no navega por su cuenta. */
  onLaunch: (id: string) => void;
};

export default function AppLauncherCard({ app, onLaunch }: AppLauncherCardProps): ReactElement {
  // El icono es o un glifo de Carbon (componente) o el path a un logo de
  // marca (string, ver `public/logos/`). Un logo de marca lleva sus propios
  // colores y NO recibe `.appCardGlyph` (ese `fill` es para glifos Carbon
  // monocromo vía `currentColor`; en un <img> no hace nada, así que ni se
  // aplica).
  const Glyph = typeof app.icon === 'string' ? null : app.icon;

  // El contenido es idéntico en los dos estados: lo único que cambia es el
  // ELEMENTO que lo envuelve. Ver la nota de abajo sobre por qué no se usa
  // `disabled`.
  const body = (
    <>
      <div className={styles.appCardHead}>
        <span className={styles.appCardPlate}>
          {Glyph ? (
            <Glyph size={20} aria-hidden="true" className={styles.appCardGlyph} />
          ) : (
            <Image src={app.icon as string} alt="" width={20} height={20} aria-hidden="true" />
          )}
        </span>
        <div className={styles.appCardTitleCol}>
          <h3 className={styles.appCardName}>{app.name}</h3>
        </div>
      </div>

      <p className={styles.appCardPromise}>{app.promise}</p>
      <p className={styles.appCardDesc}>{app.description}</p>

      {/* PROHIBIDO pasar `onClick` a estos Tag: sin él renderizan un <div>
          (contenido de flujo legal dentro del <a> que emite ClickableTile);
          con él se convertirían en <button> dentro de <a> — HTML inválido y
          una segunda parada de tabulación por tarjeta. */}
      <ul className={styles.appCardCaps}>
        {app.capabilities.map((cap) => (
          <li key={cap}>
            <Tag type="cool-gray" size="sm">
              {cap}
            </Tag>
          </li>
        ))}
      </ul>

      <p className={styles.appCardContract}>
        Reads {app.reads}
        <span aria-hidden="true" className={styles.dot}>
          ·
        </span>
        Writes {app.writes}
      </p>
    </>
  );

  // ── La decisión estructural del fichero: se RAMIFICA el elemento, no se
  // pasa `disabled`. Carbon pinta para `.cds--tile--clickable.cds--link--disabled`
  // tres cosas que aquí hacen daño: (a) `display: block` con especificidad
  // 0-2-0, que mata el flex-column y el `margin-block-start: auto` del pie;
  // (b) `color: --cds-text-disabled` (≈3:1), que deja ILEGIBLE justo la
  // tarjeta que existe para anunciar la capacidad futura; (c) quita el
  // tabIndex, así que la app desaparece del recorrido de teclado.
  // Un <Tile> plano es un <div>: honesto (es un anuncio, no un control),
  // legible a plena fidelidad, y presente en el árbol de accesibilidad.
  // NO "arreglar" esto poniendo `disabled`: apaga la tarjeta y la hace inútil.
  if (app.status === 'coming-soon') {
    return <Tile className={`${styles.appCard} ${styles.appCardStatic}`}>{body}</Tile>;
  }

  // `role="button"` es honesto, no un parche: sin `href`, el keydown de Tile
  // dispara `onClick` con Enter Y con Espacio —el contrato de teclado de un
  // botón, no de un enlace— y la tarjeta abre una vista in-app, no una URL.
  // NUNCA pasar `href` (mataría la activación con Espacio) ni `tabIndex`
  // (Carbon ya lo pone). Tampoco `aria-label`: sustituiría el contenido de la
  // tarjeta para el lector y se perderían promesa, descripción, capacidades y
  // el contrato reads/writes, que en esta página son LA información. El
  // `title` sólo está para recuperar el nombre íntegro cuando el clamp recorta.
  return (
    <ClickableTile
      className={styles.appCard}
      role="button"
      title={app.name}
      onClick={() => onLaunch(app.id)}
    >
      {body}
    </ClickableTile>
  );
}
