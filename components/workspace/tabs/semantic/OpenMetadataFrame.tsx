'use client';
// ============================================================================
// OpenMetadataFrame — el chasis compartido para embeber OpenMetadata.
//
// Lo usan el enclave genérico (OpenMetadataEnclave) y cada app que vamos
// trayendo por separado (ObservabilityTab, …). La lógica del iframe vive aquí
// una sola vez: cargar, recargar, degradar sin URL, y la salida a pestaña.
//
// LA PROPIEDAD QUE IMPORTA — por qué traer una sección "tal cual" no es deuda:
// la identidad de la app (nombre, icono, ruta, entrada del launcher) pasa a
// Carbon HOY, barata; el renderizado se sustituye DESPUÉS, caro. Cuando la
// pantalla nativa esté lista, ese componente cambia el <OpenMetadataFrame> por
// su propio cuerpo y el usuario no nota ninguna reubicación: la app siempre
// estuvo en el mismo sitio. Eso es lo que hace que el iframe sea un andamio
// y no un parche.
//
// Requisitos de las DOS capas de CSP (fallan distinto, hacen falta las dos):
//   · Carbon  `frame-src`       en next.config.ts  → puede embeber a OM
//   · OM      `frame-ancestors` en Caddy           → se deja embeber
// El error de consola sólo nombra la que bloqueó.
// ============================================================================
import React, { useCallback, useEffect, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import AppTopBar, { TopBarButton } from '@/components/workspace/shared/AppTopBar';

/** La URL pública de OM. `NEXT_PUBLIC_*` porque el iframe lo carga el
 *  NAVEGADOR — una var de servidor no llegaría hasta aquí. */
export const OM_URL = (process.env.NEXT_PUBLIC_OPENMETADATA_URL ?? '').replace(/\/$/, '');

export interface OmSection {
  key: string;
  label: string;
  icon: string;
  /** Ruta del SPA de OpenMetadata (verificada contra el bundle de la 1.13.3). */
  path: string;
}

const Bp = ({ name, size = 16, color = 'currentColor' }: { name: string; size?: number; color?: string }) =>
  <>{renderIconByName(name, size, color) ?? <span style={{ width: size, height: size, display: 'inline-block' }} />}</>;

interface Props {
  title: string;
  icon: string;
  accent: string;
  sections: OmSection[];
  initialSection?: string;
  /** Distintivo junto al título. `enclave` marca lo que aún no se ha absorbido. */
  badge?: string;
  /** Nota bajo la barra: para decir qué se ve y qué no, sin que el usuario adivine. */
  hint?: React.ReactNode;
}

export default function OpenMetadataFrame({ title, icon, accent, sections, initialSection, badge, hint }: Props) {
  const [section, setSection] = useState<string>(initialSection ?? sections[0]?.key ?? '');
  // `key` fuerza el remontaje: el iframe es de otro origen, así que no podemos
  // tocar su historia — "recargar" es tirarlo y volver a crearlo.
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);

  const current = sections.find(s => s.key === section) ?? sections[0];
  const src = OM_URL && current ? `${OM_URL}${current.path}` : '';

  useEffect(() => { setLoading(true); }, [section, reloadKey]);

  const go = useCallback((key: string) => {
    setSection(key);
    setReloadKey(k => k + 1);
  }, []);

  // ── Degradación honesta: sin URL no se finge nada ──────────────────
  if (!OM_URL) {
    return (
      <div style={S.root}>
        <AppTopBar icon={icon} iconColor={accent} title={title} strongBorder />
        <div style={S.empty}>
          <Bp name="offline" size={26} color="var(--ws-text-tertiary, #8b949e)" />
          <p style={S.emptyTitle}>Sin conexión con el catálogo de metadata</p>
          <p style={S.emptyText}>
            Falta <code style={S.code}>NEXT_PUBLIC_OPENMETADATA_URL</code> en el entorno de
            despliegue. Es una variable de <b>cliente</b>: la pantalla la monta el navegador,
            así que una var de servidor no llega hasta aquí.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={S.root}>
      <style>{`@keyframes wsSpin{to{transform:rotate(360deg)}}`}</style>
      <AppTopBar
        icon={icon}
        iconColor={accent}
        strongBorder
        content={
          <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
            <span style={S.title}>{title}</span>
            {badge && <span style={{ ...S.badge, color: accent, borderColor: `${accent}55` }}>{badge}</span>}
            {sections.length > 1 && <span style={{ width: 10 }} />}
            {sections.length > 1 && sections.map(s => (
              <button
                key={s.key}
                type="button"
                onClick={() => go(s.key)}
                style={{ ...S.tab, ...(s.key === section ? { ...S.tabActive, background: `${accent}1f`, border: `1px solid ${accent}44` } : null) }}
              >
                <Bp name={s.icon} size={13} color={s.key === section ? accent : 'var(--ws-text-tertiary, #8b949e)'} />
                {s.label}
              </button>
            ))}
          </div>
        }
        right={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <TopBarButton onClick={() => setReloadKey(k => k + 1)} ariaLabel="Recargar">
              <Bp name="refresh" size={13} /> Recargar
            </TopBarButton>
            {/* Escape hatch: hay flujos (descargas, OAuth de un conector) que un
                iframe maneja mal. Mejor una puerta explícita que un callejón. */}
            <a href={src} target="_blank" rel="noopener noreferrer" style={S.newTab} title="Abrir en una pestaña nueva">
              <Bp name="share" size={13} color="var(--ws-text-tertiary, #8b949e)" />
            </a>
          </div>
        }
      />

      {hint && <div style={S.hint}>{hint}</div>}

      <div style={S.frameWrap}>
        {loading && (
          <div style={S.loading}>
            <span style={{ ...S.spinner, border: `2px solid ${accent}44`, borderTopColor: accent }} />
            <span>Cargando…</span>
          </div>
        )}
        <iframe
          key={reloadKey}
          src={src}
          onLoad={() => setLoading(false)}
          style={S.frame}
          title={title}
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </div>
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  root: { height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--ws-chrome, #252d38)', color: 'var(--ws-text, #f5f5f7)', overflow: 'hidden' },
  title: { fontSize: 15, fontWeight: 600, marginRight: 2 },
  badge: { fontSize: 9.5, letterSpacing: 0.5, textTransform: 'uppercase', border: '1px solid', borderRadius: 999, padding: '1px 6px' },
  tab: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, padding: '4px 9px', border: '1px solid transparent', borderRadius: 5, background: 'transparent', color: 'var(--ws-text-secondary, #c9d1d9)', cursor: 'pointer' },
  tabActive: { color: 'var(--ws-text, #f5f5f7)', fontWeight: 600 },
  newTab: { display: 'inline-flex', alignItems: 'center', padding: 5, borderRadius: 4, border: '1px solid color-mix(in srgb, var(--ws-text-tertiary) 60%, transparent)', textDecoration: 'none' },

  hint: { flexShrink: 0, padding: '7px 16px', fontSize: 11.5, lineHeight: 1.5, color: 'var(--ws-text-tertiary, #8b949e)', borderBottom: '1px solid color-mix(in srgb, var(--ws-text-tertiary) 40%, transparent)', background: 'var(--ws-bg, rgba(0,0,0,0.15))' },

  frameWrap: { flex: 1, minHeight: 0, position: 'relative', background: 'var(--ws-canvas, #0d1120)' },
  frame: { position: 'absolute', inset: 0, width: '100%', height: '100%', border: 'none', display: 'block' },
  loading: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, fontSize: 12.5, color: 'var(--ws-text-tertiary, #8b949e)', background: 'var(--ws-canvas, #0d1120)', zIndex: 2 },
  spinner: { width: 13, height: 13, borderRadius: '50%', animation: 'wsSpin 0.7s linear infinite' },

  empty: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 32, textAlign: 'center' },
  emptyTitle: { margin: 0, fontSize: 14, fontWeight: 600 },
  emptyText: { margin: 0, fontSize: 12, lineHeight: 1.6, color: 'var(--ws-text-tertiary, #8b949e)', maxWidth: 460 },
  code: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, background: 'var(--ws-bg, rgba(0,0,0,0.25))', padding: '1px 5px', borderRadius: 4 },
};
