'use client';

import { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import styles from '@/styles/integrations.module.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import { useSearchParams, useRouter } from 'next/navigation';

import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import Spinner from '@/components/Spinner';

// Interfaz para los objetos de integración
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

const SHOPIFY_APP_STORE_URL = 'https://apps.shopify.com/your-app-listing-url';

export default function IntegracionesClient() {
    const { darkMode } = useDarkMode();
    const { isLoaded, user } = useUser();
    const userId = user?.id;
    const searchParams = useSearchParams();
    const router = useRouter();

    const [shop, setShop] = useState('');
    const [gmailLastUsed, setGmailLastUsed] = useState(null);
    const [notionMessage, setNotionMessage] = useState('');
    const codeProcessed = useRef(false);

    // ⭐ MIGRACIÓN: Extracción de 'microsoft' desde el hook unificado
    const { gmail, shopify, facebook, notion, drive, microsoft, calendar, slack } = useIntegrationStatus(userId ?? '');

    // Funciones de manejo (Placeholders para mantener la estructura original)
    const handleSendGmailEmail = async () => { /* ... */ };
    const handleConnectGmail = async () => { /* ... */ };
    const handleDisconnectGmail = async () => { /* ... */ };
    const fetchConnectionStatus = async () => { /* ... */ };

    // 🎯 LISTA CONSOLIDADA CON RUTAS DE SUBCARPETAS CORREGIDAS
    const [integrations, setIntegrations] = useState<Integration[]>([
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
        {
            id: 'shopify',
            name: 'Shopify',
            description: '', 
            logo: '/logos/shopify-white.png',
            connected: shopify.connected,
            error: shopify.error,
            connectPath: '/api/shopify/auth',
            loading: shopify.isLoading,
            installUrl: SHOPIFY_APP_STORE_URL,
        },
        // ⭐ MIGRACIÓN Y RUTA CORREGIDA: Microsoft apuntando a /connect
        {
            id: 'microsoft',
            name: 'Microsoft 365',
            description: 'Conecta tu cuenta de Microsoft 365 (Outlook, Teams, Calendar)',
            logo: '/logos/microsoft.png',
            connected: microsoft.connected,
            error: microsoft.error,
            connectPath: '/api/integrations/microsoft/connect', // RUTA CORREGIDA
            loading: microsoft.isLoading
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
        {
            id: 'meta',
            name: 'Meta',
            description: 'Gestiona campañas de Facebook Ads y cuentas de Instagram.',
            logo: '/logos/meta.png',
            connected: facebook.connected,
            error: facebook.error,
            connectPath: '/api/integrations/meta/connect',
            loading: facebook.isLoading
        },
        {
            id: 'gmail',
            name: 'Gmail',
            description: 'Monitoriza y envía correos electrónicos.',
            logo: '/logos/gmail.png',
            connected: gmail.connected,
            error: gmail.error,
            connectPath: '/api/integrations/gmail/connect',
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

    // 🎯 SINCRONIZACIÓN DE ESTADOS CON EL HOOK
    useEffect(() => {
        setIntegrations(prevIntegrations =>
            prevIntegrations.map(integration => {
                const hookDataMap = new Map<string, any>([
                    ['gmail', gmail],
                    ['drive', drive],
                    ['notion', notion],
                    ['shopify', shopify],
                    ['meta', facebook],
                    ['calendar', calendar],
                    ['microsoft', microsoft],
                    ['slack', slack], 
                ]);

                const statusData = hookDataMap.get(integration.id);

                if (statusData) {
                    return { 
                        ...integration, 
                        connected: statusData.connected, 
                        loading: statusData.isLoading, 
                        error: statusData.error 
                    };
                }

                return integration;
            })
        );
    }, [gmail, notion, facebook, drive, shopify, calendar, microsoft, slack]); 

    // MANEJO DE CONEXIÓN
    const handleConnectIntegration = async (integrationId: string) => {
        const integration = integrations.find(int => int.id === integrationId);
        if (!integration) return;

        if (integrationId === 'shopify') {
            window.location.href = `/api/integrations/shopify/connect?userId=${userId}&shop=${shop}`;
            return;
        }

        if (integrationId === 'notion') {
            const redirectUri = `${window.location.origin}/api/integrations/notion/callback`
            window.location.href = `https://api.notion.com/v1/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${userId}`.replace(/\s+/g, '');
            return;
        }

        try {
            // Lógica de conexión unificada para Microsoft, Slack, Meta, etc.
            const response = await fetch(integration.connectPath, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId }),
            });

            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

            const { authUrl } = await response.json();
            window.location.href = authUrl;
        } catch (error) {
            console.error(`Error al iniciar la conexión para ${integrationId}:`, error);
            alert(`Error al conectar con ${integrationId}. Por favor, inténtalo de nuevo.`);
        }
    };

    return (
        <div className={`${styles.integrationsPageContainer} ${darkMode ? styles.darkMode : ''}`}>
            
            <section className={styles.heroSection}>
                <h1 className={styles.heroHeadline}>
                    Conecta tus Herramientas Favoritas y <span className={styles.lineBreakMobile}></span> Libera el Potencial de tu IA
                </h1>
                <p className={styles.heroSubheadline}>
                    Nuestra IA se integra con tus plataformas clave para automatizar tareas, obtener insights valiosos y optimizar tu negocio como nunca antes.
                </p>
            </section>

            {notionMessage && (
                <div className={`mb-4 p-3 rounded-lg text-center ${notion.connected ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                    <p>{notionMessage}</p>
                </div>
            )}

            <section className={styles.section}>
                <h2 className={styles.sectionTitle}>Integraciones Destacadas</h2>
                <div className={styles.featuredIntegrationsGrid}>
                    {integrations.slice(0, 4).map((integration) => (
                        <div key={integration.id} className={styles.integrationCard}>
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
                                        <span className={styles.connectedStatus}>Conectado</span>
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
                                    <span className={styles.connectedStatusSmall}>Conectado</span>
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