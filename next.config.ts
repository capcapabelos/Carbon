import type { NextConfig } from "next";

const DALL_E_IMAGE_HOST = "oaidalleapiprodscus.blob.core.windows.net";
const SUPABASE_HOST = "tubgbhblwmarkyqrbqqx.supabase.co";

// JupyterHub host the JupyterTab iframes from. Set this in Railway after
// the JupyterHub service has its public domain assigned (e.g.
// `jupyterhub-production.up.railway.app`). Empty in local dev = no
// frame-src entry → iframe disabled until the Hub is reachable.
const JUPYTER_HOST = process.env.NEXT_PUBLIC_JUPYTER_HOST?.trim() || "";
const JUPYTER_FRAME_SRC = JUPYTER_HOST ? `https://${JUPYTER_HOST}` : "";

// OpenMetadata — el ENCLAVE (components/workspace/tabs/semantic/OpenMetadataEnclave.tsx)
// lo embebe en un iframe. Mismo patrón que JupyterHub: vacío = sin entrada en
// frame-src = enclave deshabilitado, en vez de una CSP que apunta a la nada.
//
// OJO: hay DOS capas de CSP en juego y fallan distinto. Ésta (`frame-src`, de
// Carbon) decide si Carbon puede embeber a OM. La otra (`frame-ancestors`, de
// Caddy delante de OM) decide si OM se deja embeber por Carbon. Hacen falta
// las dos, y el error de consola sólo nombra la que bloqueó.
const OPENMETADATA_FRAME_SRC = (() => {
    const raw = process.env.NEXT_PUBLIC_OPENMETADATA_URL?.trim();
    if (!raw) return "";
    try { return new URL(raw).origin; } catch { return ""; }
})();

const nextConfig: NextConfig = {
    // El typecheck NO se corre dentro del build. Lo tiene CI, y lo tiene con
    // el heap que necesita: `.github/workflows/ci.yml` → paso «Typecheck»
    // (`npm run typecheck`, que ya levanta NODE_OPTIONS a 8 GB).
    //
    // Aquí dentro era la segunda vez que el contenedor de Vercel moría: `next
    // build` lanza el tsc en un *build worker* aparte, ese worker HEREDA el
    // NODE_OPTIONS del padre, y los dos sumados no caben en los ~8 GB de la
    // caja → SIGKILL en la fase «Running TypeScript» (2026-08-04). Es el mismo
    // patrón que el `config.cache = false` de más abajo: recortar el pico de
    // memoria de una fase que en Vercel no aporta nada nuevo.
    //
    // ⚠️ La contrapartida es real: un error de tipos ya NO tumba el deploy.
    // Quien lo tumba es CI, ANTES del merge. Si alguien despliega saltándose
    // CI, despliega sin red.
    typescript: {
        ignoreBuildErrors: true,
    },

    images: {
        remotePatterns: [
            { protocol: "https", hostname: DALL_E_IMAGE_HOST },
            { protocol: "https", hostname: SUPABASE_HOST },
            { protocol: "https", hostname: "cdn.shopify.com" },
            { protocol: "https", hostname: "*.clerk.accounts.dev" },
            { protocol: "https", hostname: "*.clerk.com" },
            { protocol: "https", hostname: "clerk.nodeworkspace.com" },
            { protocol: "https", hostname: "accounts.nodeworkspace.com" },
            // Migración a paladio.io — aditivo. Los de arriba se retiran en la
            // Tanda 7, no antes. Ver docs/runbooks/dominio-paladio-io.md
            { protocol: "https", hostname: "clerk.paladio.io" },
            { protocol: "https", hostname: "accounts.paladio.io" },
            { protocol: "https", hostname: "i.ytimg.com" },
            { protocol: "https", hostname: "yt3.ggpht.com" },
            { protocol: "https", hostname: "i.vimeocdn.com" },
        ],
    },

    allowedDevOrigins: [
        "https://plaintive-nonsubliminally-keli.ngrok-free.dev",
    ],

    // The Clerk proxy (proxy.ts) runs on every /api/* route, and Next buffers the
    // request body through it — default cap 10 MB. File-backed uploads (media set /
    // unstructured dataset: images, audio, video, docs) blow past that, so raise it
    // to match the per-file cap in lib/projects/fileBackedDatasetUpload.ts.
    // (`proxyClientMaxBodySize` is the Next 16 name; the older
    // `middlewareClientMaxBodySize` is deprecated and MUST NOT be set alongside it.)
    experimental: {
        proxyClientMaxBodySize: "250mb",

        // ⛔ APAGADA el 2026-08-13. Se puso el 2026-07-28 para que `next dev`
        // no recompilara el grafo entero en cada arranque: el route
        // `/<slug>/dashboard` arrastra WorkspaceShell + sus ~28 tabs dinámicos
        // (monaco, plotly, deck.gl, three, maplibre, reactflow…) y el primer
        // hit se iba a minutos.
        //
        // Dejó de ahorrar ese frío y encima tumbaba el dev server. La cadena,
        // medida, son estos tres mensajes en orden:
        //
        //   Persisting failed: Unable to serialize operations
        //     Caused by: "turbo_tasks::effect::EffectInstance" is not serializable
        //   Persisting failed: Another write batch or compaction is already active
        //
        //   1. Turbopack persiste un lote del grafo que contiene un *effect*;
        //      ese tipo no serializa y el lote ABORTA A MEDIAS.
        //   2. El lote abortado deja el write batch de RocksDB abierto, y sólo
        //      admite uno → a partir de ahí falla TODO persist posterior.
        //   3. Como nada baja a disco, el grafo no se libera nunca: se queda
        //      entero en RAM y crece. Medido: 4,1 GB de RSS a los pocos minutos
        //      contra un techo de 8 GB (`--max-old-space-size` del script dev),
        //      GC ahogado, y `compiling…`/`rendering…` que no terminan. El
        //      proceso acababa muriéndose solo.
        //
        // En disco quedaba un store de 990 MB a medio escribir que se releía y
        // recompactaba en cada arranque, así que cada reinicio iba peor.
        //
        // El coste de apagarla es real —vuelve el arranque en frío lento— pero
        // es el que ya se estaba pagando: la caché no cuajaba. Antes de volver
        // a activarla, comprobar que el bug de serialización de `EffectInstance`
        // esté cerrado aguas arriba, y borrar `.next/dev/cache` al hacerlo.
        // turbopackFileSystemCacheForDev: true,
    },

    serverExternalPackages: [
        // Parsers / heavy doc processors
        "pdf-parse",
        "mammoth",
        "mermaid",
        "pdfjs-dist",
        "jsdom",
        "playwright",
        "nodemailer",
        "svix",

        // Folio export — PDF/DOCX generators (pdfmake ships a font vfs + does
        // dynamic requires; keep both out of the webpack bundle, require at runtime)
        "pdfmake",
        "docx",

        // Graph DB native
        "kuzu",
        "neo4j-driver",

        // SQL/NoSQL drivers (native bindings — must not be bundled)
        "oracledb",
        "mssql",
        "mysql2",
        "mongodb",
        "pg",
        "pg-copy-streams",
        "pg-query-stream",
        "pgvector",
        "ioredis",

        // AWS SDK (server-only)
        "@aws-sdk/client-acm",
        "@aws-sdk/client-cognito-identity-provider",
        "@aws-sdk/client-comprehend",
        "@aws-sdk/client-dynamodb",
        "@aws-sdk/client-elastic-load-balancing-v2",
        "@aws-sdk/client-iam",
        "@aws-sdk/client-lambda",
        "@aws-sdk/client-rekognition",
        "@aws-sdk/client-ses",
        "@aws-sdk/client-sns",
        "@aws-sdk/client-sqs",
        "@aws-sdk/lib-dynamodb",

        // Cloud SDKs (server-only)
        "firebase-admin",
        "googleapis",
        "google-auth-library",
        "@notionhq/client",
        "box-node-sdk",
        "@sentry/node",
        "@sentry/profiling-node",

        // Workers / orchestration
        "bullmq",
        "@bull-board/api",
        "@bull-board/express",
        "n8n-core",
        "n8n-nodes-base",
        "n8n-workflow",
    ],

    // Used by `next build --webpack` (production). Kept as the known-good
    // build path; Turbopack ignores this block.
    webpack: (config) => {
        // Vercel OOM fix: la caché persistente de webpack genera packs enormes
        // (~1.5 GB entre server+client) que se retienen en memoria durante la
        // compilación → SIGKILL del contenedor (Hobby ~8 GB). En Vercel cada build
        // es fresco (la caché en disco no se reutiliza), así que desactivarla no
        // cuesta velocidad y corta el pico de memoria. (2026-07-10)
        config.cache = false;
        config.module.rules.push({
            test: /test\/.*\.js$/,
            use: "null-loader",
        });
        // Fix: mermaid → @iconify/utils emoji parse import error
        config.resolve.alias = {
            ...config.resolve.alias,
           '@iconify/utils': false,
        };
        return config;
    },

    // Used by `next dev` (Turbopack is the Next 16 default). Mirrors the
    // webpack block's @iconify/utils stub via an empty module, since
    // Turbopack's resolveAlias has no `false` shorthand.
    turbopack: {
        resolveAlias: {
            "@iconify/utils": "./lib/shims/iconify-utils-empty.js",
        },
    },

    async headers() {
        // Clerk custom-domain hosts for this instance. The Frontend API loads
        // the clerk-js bundle and handles auth XHRs; the Account Portal is the
        // hosted sign-in surface. `*.clerk.accounts.dev` covers the dev
        // instance (preview deploys), `*.clerk.services` covers Clerk's
        // backend infra (email assets, etc).
        //
        // ⚠️ Migración a paladio.io — docs/runbooks/dominio-paladio-io.md.
        // Los dos pares conviven A PROPÓSITO: la CSP tiene que aceptar el
        // emisor nuevo ANTES de que Clerk empiece a emitir desde él (Tanda 3),
        // o el flip de la Tanda 4 deja la app sin poder cargar clerk-js. Los
        // hosts de `nodeworkspace.com` se retiran en la Tanda 7, no antes:
        // mientras el rollback siga siendo posible, hacen falta los dos.
        const CLERK_HOSTS = [
            "https://clerk.nodeworkspace.com",
            "https://accounts.nodeworkspace.com",
            "https://clerk.paladio.io",
            "https://accounts.paladio.io",
            "https://*.clerk.accounts.dev",
            "https://*.clerk.com",
            "https://*.clerk.services",
        ].join(" ");

        const csp = [
            "default-src 'self';",
            `script-src 'self' 'unsafe-inline' https://apis.google.com https://www.googleapis.com https://cdn.shopify.com ${CLERK_HOSTS} https://cdn.jsdelivr.net ` + (process.env.NODE_ENV === "development" ? "'unsafe-eval'" : "") + ";",
            `connect-src 'self' https://${SUPABASE_HOST} https://www.googleapis.com ${CLERK_HOSTS} https://drive.google.com https://accounts.google.com https://basemaps.cartocdn.com https://*.basemaps.cartocdn.com https://demotiles.maplibre.org https://tiles.openfreemap.org https://tiles.maps.eox.at https://*.tiles.maps.eox.at https://server.arcgisonline.com https://*.arcgisonline.com https://cdn.jsdelivr.net;`,
            `frame-src 'self' ${CLERK_HOSTS} ${JUPYTER_FRAME_SRC} ${OPENMETADATA_FRAME_SRC} https://docs.google.com https://*.googleusercontent.com https://www.youtube.com https://youtube.com;`,
            "frame-ancestors https://admin.shopify.com https://*.myshopify.com;",
            `img-src 'self' data: blob: https://cdn.shopify.com ${CLERK_HOSTS} https://${DALL_E_IMAGE_HOST} https://${SUPABASE_HOST} https://i.ytimg.com https://yt3.ggpht.com https://basemaps.cartocdn.com https://*.basemaps.cartocdn.com https://tiles.openfreemap.org https://tiles.maps.eox.at https://*.tiles.maps.eox.at https://server.arcgisonline.com https://*.arcgisonline.com;`,
            "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net;",
            "font-src 'self' https://cdn.jsdelivr.net;",
            "object-src 'none';",
            "base-uri 'self';",
            "form-action 'self';",
            "upgrade-insecure-requests;",
            "block-all-mixed-content;",
            "worker-src blob: 'self' https://cdn.jsdelivr.net;"
        ].join(" ");

        return [
            {
                source: "/:path*",
                headers: [
                    { key: "X-Frame-Options", value: "ALLOWALL" },
                    { key: "Content-Security-Policy", value: csp },
                    { key: "X-Content-Type-Options", value: "nosniff" },
                    { key: "X-XSS-Protection", value: "1; mode=block" },
                ],
            },
        ];
    },
};

export default nextConfig;
