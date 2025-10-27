'use client';

import { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import styles from '@/styles/integrations.module.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import { useSearchParams, useRouter } from 'next/navigation';

import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import Spinner from '@/components/Spinner';


// Define a type for integration data
interface Integration {
    id: string;
    name: string;
    description: string;
    logo: string;
    connected: 'connected' | 'disconnected' | 'error' | 'pending' | 'loading';
    error?: string | null;
    connectPath: string;
    loading: boolean;
    installUrl?: string; 
}

// 🔑 MODIFICACIÓN: La constante de Shopify se usa aquí.
const SHOPIFY_APP_STORE_URL = 'https://apps.shopify.com/your-app-listing-url';

export default function IntegracionesClient() {
    const { darkMode } = useDarkMode();
    const { isLoaded, user } = useUser();
    const userId = user?.id;
    const searchParams = useSearchParams();

    const router = useRouter();

    const [gmailLastUsed, setGmailLastUsed] = useState(null);
    const [notionMessage, setNotionMessage] = useState('');

    // 🔐 Evita doble fetch para los callbacks de OAuth (Gmail y Notion)
    const codeProcessed = useRef(false);

    // 🎯 Añadir 'slack' al hook
    // Mantenemos 'facebook' aquí porque el hook useIntegrationStatus lo devuelve con esa clave
    const { gmail, shopify, facebook, notion, drive, outlook, calendar, slack } = useIntegrationStatus(userId ?? '');

    // NOTA: Se omiten las funciones de manejo de Gmail para concisión, ya que no se modifican.
    const handleSendGmailEmail = async () => { /* ... (Lógica sin cambios) ... */ };
    const handleConnectGmail = async () => { /* ... (Lógica sin cambios) ... */ };
    const handleDisconnectGmail = async () => { /* ... (Lógica sin cambios) ... */ };
    const fetchConnectionStatus = async () => { /* ... (Lógica sin cambios) ... */ };


    // 🎯 CAMBIO 2: Lista consolidada de 8 integraciones
    const [integrations, setIntegrations] = useState<Integration[]>([
        // SLACK
        {
            id: 'slack',
            name: 'Slack',
            description: 'Sincronización en tiempo real para mensajes y notificaciones.',
            logo: '/logos/slack.png',
            connected: slack.connected,
            error: slack.error,
            connectPath: '/api/integrations/slack/connect',
            loading: slack.isLoading
        },
        // SHOPIFY (USA LA CONSTANTE DE LA APP STORE)
        {
            id: 'shopify',
            name: 'Shopify',
            description: 'Gestiona tu e-commerce y pedidos (Instalación vía App Store).',
            logo: '/logos/shopify-white.png',
            connected: shopify.connected,
            error: shopify.error,
            connectPath: '/api/shopify/auth',
            loading: shopify.isLoading,
            // 🔑 MODIFICACIÓN: Usamos la constante definida arriba.
            installUrl: SHOPIFY_APP_STORE_URL, 
        },
        {
            id: 'outlook',
            name: 'Outlook',
            description: 'Conecta servicios de Microsoft 365.',
            logo: '/logos/outlook.png',
            connected: outlook.connected,
            error: outlook.error,
            connectPath: '/api/integrations/outlook/connect',
            loading: outlook.isLoading
        },
        {
            id: 'calendar',
            name: 'Google Calendar',
            description: 'Sincroniza eventos y disponibilidad.',
            logo: '/logos/calendar.png',
            connected: calendar.connected,
            error: calendar.error,
            connectPath: '/api/calendar/auth',
            loading: calendar.isLoading
        },
        // ⭐ CORRECCIÓN CRÍTICA: Cambiamos el ID de 'facebook' a 'meta' y la ruta de conexión a 'meta/connect'.
        {
            id: 'meta', // <--- CAMBIO CLAVE (ID de la integración)
            name: 'Meta',
            description: 'Gestiona campañas de Facebook Ads y cuentas de Instagram.',
            logo: '/logos/meta.png',
            connected: facebook.connected,
            error: facebook.error,
            connectPath: '/api/integrations/meta/connect', // <--- CAMBIO CLAVE (Ruta de conexión)
            loading: facebook.isLoading
        },
        {
            id: 'gmail',
            name: 'Gmail',
            description: 'Monitoriza y envía correos electrónicos.',
            logo: '/logos/gmail.png',
            connected: gmail.connected,
            error: gmail.error,
            connectPath: '/api/integrations/gmail/auth',
            loading: gmail.isLoading
        },
        {
            id: 'drive',
            name: 'Google Drive',
            description: 'Accede a tus documentos y archivos en la nube.',
            logo: '/logos/drive.png',
            connected: drive.connected,
            error: drive.error,
            connectPath: '/api/drive/auth',
            loading: drive.isLoading
        },
        {
            id: 'notion',
            name: 'Notion',
            description: 'Conecta con tus bases de datos y páginas.',
            logo: '/logos/notion.png',
            connected: notion.connected,
            error: notion.error,
            connectPath: '/api/integrations/notion/auth',
            loading: notion.isLoading
        },
    ]);

    // 🎯 CAMBIO 3: Actualizar el useEffect para manejar el nuevo estado 'meta'
    useEffect(() => {
        setIntegrations(prevIntegrations =>
            prevIntegrations.map(integration => {
                const hookDataMap = new Map<string, any>([
                    ['gmail', gmail],
                    ['drive', drive],
                    ['notion', notion],
                    ['shopify', shopify],
                    ['meta', facebook], // <--- Mapeamos 'meta' (ID de la tarjeta) a 'facebook' (estado del hook)
                    ['calendar', calendar],
                    ['outlook', outlook],
                    ['slack', slack], 
                ]);

                const statusData = hookDataMap.get(integration.id);

                if (statusData) {
                    return { ...integration, connected: statusData.connected, loading: statusData.isLoading, error: statusData.error };
                }

                return integration;
            })
        );
    }, [gmail, notion, facebook, drive, shopify, calendar, outlook, slack]); 

    // 🔑 MODIFICACIÓN: La función de conexión ignora a Shopify completamente.
    const handleConnectIntegration = async (integrationId: string) => {
        console.log(`Intentando conectar: ${integrationId}`);
        const integration = integrations.find(int => int.id === integrationId);
        
        // 🔑 MODIFICACIÓN: Si es Shopify, salimos para que solo funcione el <a> tag.
        if (!integration || integration.id === 'shopify') {
            console.log("Shopify debe ser instalado desde la App Store. Se ignora la llamada a handleConnectIntegration.");
            return;
        }

        // Lógica específica para Notion (construye la URL manualmente)
        if (integrationId === 'notion') {
            const redirectUri = `${window.location.origin}/api/integrations/notion/callback`

            window.location.href = `https://api.notion.com/v1/oauth/authorize?
            client_id=${process.env.NEXT_PUBLIC_NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${userId}`.replace(/\s+/g, '');
            return;
        }

        // Lógica para otras integraciones (Google, Outlook, Meta, Slack, etc.) que usan POST
        try {
            // ⭐ USAMOS EL connectPath DEFINIDO EN LA LISTA DE INTEGRACIONES
            const response = await fetch(integration.connectPath, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ userId }),
            });

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const { authUrl } = await response.json();
            window.location.href = authUrl;
        } catch (error) {
            console.error(`Error al iniciar la conexión para ${integrationId}:`, error);
            alert(`Error al conectar con ${integrationId}. Por favor, inténtalo de nuevo.`);
        }
    };

    return (
        <div className={`${styles.integrationsPageContainer} ${darkMode ? styles.darkMode : ''}`}>
            
            {/* Hero Section */}
            <section className={styles.heroSection}>
                <h1 className={styles.heroHeadline}>
                    Conecta tus Herramientas Favoritas y <span className={styles.lineBreakMobile}></span> Libera el Potencial de tu IA
                </h1>
                <p className={styles.heroSubheadline}>
                    Nuestra IA se integra con tus plataformas clave para automatizar tareas, obtener insights valiosos y optimizar tu negocio como nunca antes.
                </p>
            </section>

            {/* MODIFICACIÓN PARA NOTION: Mensaje de estado de conexión de Notion */}
            {notionMessage && (
                <div className={`mb-4 p-3 rounded-lg text-center ${notion.connected ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                    <p>{notionMessage}</p>
                </div>
            )}

            {/* Featured Integrations Section */}
            <section className={styles.section}>
                <h2 className={styles.sectionTitle}>Integraciones Destacadas</h2>
                <div className={styles.featuredIntegrationsGrid}>
                    {/* Se asume que quieres mostrar las 4 primeras integraciones */}
                    {integrations.slice(0, 4).map((integration) => (
                        <div
                            key={integration.id}
                            className={styles.integrationCard}
                        >
                            <div className={styles.integrationLogoWrapper}>
                                <Image
                                    src={integration.logo}
                                    alt={`${integration.name} Logo`}
                                    layout="fill"
                                    objectFit="contain"
                                />
                            </div>
                            <h3 className={styles.integrationName}>{integration.name}</h3>
                            <p className={styles.integrationDescription}>{integration.description}</p>
                            <div className={styles.integrationActions}>
                                {
                                    integration.loading ? <Spinner color='blue' /> : integration.connected === 'connected' ? (
                                        <span className={styles.connectedStatus}>
                                            Conectado
                                        </span>
                                    ) : integration.id === 'shopify' ? (
                                        // 🔑 MODIFICACIÓN: Usa <a> con la URL de la App Store
                                        <a 
                                            href={SHOPIFY_APP_STORE_URL}
                                            target="_blank" 
                                            rel="noopener noreferrer"
                                            className={`${styles.connectButton} ${styles.shopifyAppStoreButton}`}
                                        >
                                            Instalar en Shopify App Store
                                        </a>
                                    ) : (
                                        <button
                                            onClick={() => handleConnectIntegration(integration.id)}
                                            className={styles.connectButton}
                                        >
                                            Conectar {integration.name}
                                        </button>
                                    )
                                }
                            </div>
                        </div>
                    ))}
                </div>
            </section>

            ---

            {/* All Integrations Section */}
            <section className={styles.section}>
                <h2 className={styles.sectionTitle}>Todas las Integraciones</h2>
                <div className={styles.allIntegrationsGrid}>
                    {integrations.map((integration) => (
                        <div
                            key={integration.id}
                            className={`${styles.integrationCard} ${styles.smallCard}`}
                        >
                            <div className={styles.integrationLogoWrapperSmall}>
                                <Image
                                    src={integration.logo}
                                    alt={`${integration.name} Logo`}
                                    layout="fill"
                                    objectFit="contain"
                                />
                            </div>
                            <h3 className={styles.integrationNameSmall}>{integration.name}</h3>
                            <p className={styles.integrationDescriptionSmall}>{integration.description}</p>
                            <div className={styles.integrationActions}>
                                {integration.loading ? <Spinner color='blue' /> : integration.connected === 'connected' ? (
                                    <span className={styles.connectedStatusSmall}>
                                        Conectado
                                    </span>
                                ) : integration.id === 'shopify' ? (
                                    // 🔑 MODIFICACIÓN: Usa <a> con la URL de la App Store
                                    <a 
                                        href={SHOPIFY_APP_STORE_URL}
                                        target="_blank" 
                                        rel="noopener noreferrer"
                                        className={`${styles.buttonSmall} ${styles.connectButtonSmall}`}
                                    >
                                        Ir a App Store
                                    </a>
                                ) : (
                                    <button
                                        onClick={() => handleConnectIntegration(integration.id)}
                                        className={`${styles.buttonSmall} ${styles.connectButtonSmall}`}
                                    >
                                        Conectar {integration.name}
                                    </button>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            </section>
        </div>
    );
}