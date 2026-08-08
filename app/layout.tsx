import { IBM_Plex_Sans, IBM_Plex_Mono, IBM_Plex_Serif } from 'next/font/google';
// El orden de estos dos imports IMPORTA y no es casual: Carbon PRIMERO,
// `globals.css` DESPUÉS. Carbon trae su propio reset, que pinta `body` con el
// fondo y el tipo de su tema; dejando `globals.css` detrás, la base de la app
// (tokens, fondo, tipografía del shell) sigue mandando sobre el chrome propio,
// mientras los componentes de Carbon —que son selectores de clase, más
// específicos— conservan su estilo íntegro. Invertir el orden repinta la app
// entera con el tema de IBM.
//
// Se importa el CSS **generado**, no el `.scss`: lo compila `npm run
// carbon:css` (enganchado a `predev`/`prebuild`), y el fuente con toda la
// configuración es `app/carbon.scss`. No se edita el `.generated.css` a mano.
// El motivo de no dejar que Next compile el Sass está en la cabecera de
// `app/carbon.scss`.
import './carbon.generated.css';
import './globals.css';
import { Providers } from './providers';
import { Toaster } from 'sonner';
import type { Metadata } from 'next';
import { BRAND_NAME } from '@/lib/brand/wordmark';

// IBM Plex es la tipografía de la app entera, no sólo la de los componentes de
// Carbon: `--font-family-base` (app/globals.css) apunta a la variable de aquí
// abajo, que es el mecanismo que el proyecto ya usaba para la fuente base.
// Antes esto era Inter, y se retiró al adoptar Carbon íntegro.
//
// Self-hosted por `next/font`. NO se carga del CDN de IBM porque la CSP
// (`font-src 'self' https://cdn.jsdelivr.net`, next.config.ts) lo bloquea. Los
// pesos son los que consume la escala tipográfica de Carbon: 300 light, 400
// regular, 600 semibold. Las variables que se exponen aquí son exactamente las
// que `app/carbon.scss` inyecta en `$font-families`.
const ibmPlexSans = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['300', '400', '600'],
  variable: '--font-ibm-plex-sans',
  display: 'swap',
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '600'],
  variable: '--font-ibm-plex-mono',
  display: 'swap',
});

const ibmPlexSerif = IBM_Plex_Serif({
  subsets: ['latin'],
  weight: ['400'],
  variable: '--font-ibm-plex-serif',
  display: 'swap',
});

// Configuración completa de metadatos para optimizar el logo en la pestaña
export const metadata: Metadata = {
  // Sale de `wordmark.ts` para que el nombre de la pestaña no sea el único
  // sitio del producto donde la marca se quedó sin renombrar.
  title: BRAND_NAME,
  description: 'Plataforma de gestión de datos',
  icons: {
    // El SVG va PRIMERO: es la marca de verdad (la misma que el footer) y
    // escala sin pixelarse. Los PNG se quedan detrás como respaldo para los
    // navegadores que no aceptan favicon vectorial.
    icon: [
      {
        url: '/icon.svg',
        type: 'image/svg+xml',
      },
      {
        url: '/icon.png',
        sizes: '32x32',
        type: 'image/png',
      },
      {
        url: '/icon.png',
        sizes: '128x128',
        type: 'image/png',
      },
      {
        url: '/icon.png',
        sizes: '192x192',
        type: 'image/png',
      },
    ],
    shortcut: '/icon.svg',
    apple: [
      {
        url: '/icon.png',
        sizes: '180x180',
        type: 'image/png',
      },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Las variables de fuente van en el <html>, no en el <body>: `globals.css`
  // declara `--font-family-base` dentro de `:root`, y una custom property se
  // resuelve en el elemento donde se DECLARA. Colgadas del <body> quedarían
  // fuera del alcance de `:root` y `--font-family-base` se volvería inválida.
  return (
    <html
      lang="es"
      suppressHydrationWarning
      className={`${ibmPlexSans.variable} ${ibmPlexMono.variable} ${ibmPlexSerif.variable}`}
    >
      <body suppressHydrationWarning>
        {/*
          Estampa el tema ANTES del primer pintado.

          `DarkModeContext` pone `body[data-theme]` desde un `useEffect`, o sea
          DESPUÉS de hidratar: hasta entonces el HTML servido llega con un
          `<body>` pelado, se pinta con el tema claro y salta a oscuro cuando
          arranca React. Ese salto se veía poco cuando sólo afectaba a unos
          colores sueltos; con Carbon gobernando TODAS las superficies (lienzo
          del editor, rejilla, chrome) el destello pasa a ser la pantalla
          entera en blanco.

          Este script es deliberadamente bloqueante y va aquí, como primer hijo
          del <body>: el atributo cuelga del body, así que no puede correr
          antes de que exista. Lee la MISMA clave de localStorage que
          DarkModeContext, así que no hay dos verdades — sólo se adelanta.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var s=localStorage.getItem('darkMode');var d=s===null?window.matchMedia('(prefers-color-scheme: dark)').matches:s==='true';document.body.setAttribute('data-theme',d?'dark':'light')}catch(e){}})()`,
          }}
        />
        {/* Sistema de notificaciones optimizado */}
        <Toaster
          richColors
          closeButton
          position="top-right"
          expand={true}
          visibleToasts={6}
          toastOptions={{
            style: {
              zIndex: 99999,
              borderRadius: '12px',
            },
          }}
        />
        
        {/* Providers envuelve la app (Clerk, Theme, QueryClient, etc.) */}
        <Providers>
          {children}
        </Providers>
      </body>
    </html>
  );
}
