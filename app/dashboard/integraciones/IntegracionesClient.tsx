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
}

export default function IntegracionesClient() {
    const { darkMode } = useDarkMode();
    const { isLoaded, user } = useUser();
    const userId = user?.id;
    const searchParams = useSearchParams();

    const router = useRouter();

    // 🔑 ESTADO CLAVE: Captura el dominio de la tienda del input
    const [shop, setShop] = useState('');
    const [gmailLastUsed, setGmailLastUsed] = useState(null);
    const [notionMessage, setNotionMessage] = useState('');

    // 🔐 Evita doble fetch para los callbacks de OAuth (Gmail y Notion)
    const codeProcessed = useRef(false);

    // 🎯 CAMBIO 1: Añadir 'slack' al hook
    const { gmail, shopify, facebook, notion, drive, outlook, calendar, slack } = useIntegrationStatus(userId ?? '');

    // Nota: La lógica de manejo de Gmail/send y Gmail/disconnect/connect se mantiene inalterada.

    const handleSendGmailEmail = async () => {
        if (!userId) {
            alert("User not authenticated.");
            return;
        }

        const to = 'cliente@email.com';
        const subject = 'Asunto de prueba desde tu IA';
        const message = 'Contenido del correo de prueba enviado desde la integración de Gmail con tu IA.';

        try {
            const res = await fetch('/api/integrations/gmail/send', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    userId,
                    to,
                    subject,
                    message,
                }),
            });

            if (res.ok) {
                alert('Correo enviado con éxito!');
            } else {
                const errorData = await res.json();
                alert(`Error al enviar el correo: ${errorData.message || res.statusText}`);
            }
        } catch (error) {
            console.error("Error sending Gmail email:", error);
            alert('Error de red al intentar enviar el correo.');
        }
    };

    const handleConnectGmail = async () => {
        if (!userId) {
            console.warn("userId not available. Cannot initiate Gmail OAuth.");
            alert("Usuario no autenticado. No se puede iniciar la conexión con Gmail.");
            return;
        }
        try {
            // Initiate OAuth flow
            const response = await fetch('/api/connections/gmail/oauth', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ userId }),
            });

            if (response.ok) {
                const { authUrl } = await response.json();
                console.log(authUrl);
                window.location.href = authUrl; // Redirect to Google OAuth
            } else {
                throw new Error('Failed to initiate OAuth');
            }
        } catch (error) {
            console.error('Error connecting Gmail:', error);
            alert('Error al conectar con Gmail');
        }
    };

    const handleDisconnectGmail = async () => {
        try {
            const response = await fetch('/api/connections/gmail', {
                method: 'DELETE',
                headers: {
                    'Content-Type': 'application/json',
                },
            });

            if (response.ok) {
                // Optionally refresh connection status
                fetchConnectionStatus();
            } else {
                throw new Error('Failed to disconnect');
            }
        } catch (error) {
            console.error('Error disconnecting Gmail:', error);
            alert('Error al desconectar Gmail');
        }
    };

    const fetchConnectionStatus = async () => {
        try {
            const response = await fetch('/api/connections/gmail');
            if (response.ok) {
                const data = await response.json();
                setGmailLastUsed(data.last_used_at);
            }
        } catch (error) {
            console.error('Error fetching connection status:', error);
        }
    };

    // 🎯 CAMBIO 2: Lista consolidada de 8 integraciones (Slack incluido)
    const [integrations, setIntegrations] = useState<Integration[]>([
        // 🆕 SLACK AÑADIDO en el primer slot libre
        {
            id: 'slack',
            name: 'Slack',
            description: 'Sincronización en tiempo real para mensajes y notificaciones.',
            logo: '/logos/slack.png', // Asume que tienes un logo de slack
            connected: slack.connected,
            error: slack.error,
            connectPath: '/api/integrations/slack/connect', // Ruta de conexión para Slack
            loading: slack.isLoading
        },
        {
            id: 'shopify',
            name: 'Shopify',
            description: 'Gestiona tu e-commerce y pedidos.',
            logo: '/logos/shopify-white.png',
            connected: shopify.connected,
            error: shopify.error,
            connectPath: '/api/shopify/auth',
            loading: shopify.isLoading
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
        {
            id: 'facebook',
            name: 'Meta',
            description: 'Gestiona campañas de Facebook Ads y cuentas de Instagram.',
            logo: '/logos/meta.png',
            connected: facebook.connected,
            error: facebook.error,
            connectPath: '/api/facebookads/auth', // La ruta debe iniciar el OAuth de Meta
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

    // 🎯 CAMBIO 3: Actualizar el useEffect para manejar el nuevo estado 'slack'
    useEffect(() => {
        setIntegrations(prevIntegrations =>
            prevIntegrations.map(integration => {
                // Creamos un mapa de los datos del hook para una búsqueda más limpia
                const hookDataMap = new Map<string, any>([
                    ['gmail', gmail],
                    ['drive', drive],
                    ['notion', notion],
                    ['shopify', shopify],
                    ['facebook', facebook],
                    ['calendar', calendar],
                    ['outlook', outlook],
                    ['slack', slack], // 🆕 Añadido
                ]);

                const statusData = hookDataMap.get(integration.id);

                if (statusData) {
                    return { ...integration, connected: statusData.connected, loading: statusData.isLoading, error: statusData.error };
                }

                return integration;
            })
        );
    }, [gmail, notion, facebook, drive, shopify, calendar, outlook, slack]); // Dependencias de slack añadidas

    // El resto de la lógica (handleConnectIntegration, etc.) se mantiene igual
    const handleConnectIntegration = async (integrationId: string) => {
        console.log(integrationId);
        const integration = integrations.find(int => int.id === integrationId);
        if (!integration) return;

        // La lógica de conexión para Outlook (que usa POST) ya está cubierta por el bloque final.

        if (integrationId === 'notion') {
            const redirectUri = `${window.location.origin}/api/integrations/notion/callback`

            window.location.href = `https://api.notion.com/v1/oauth/authorize?
            client_id=${process.env.NEXT_PUBLIC_NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${userId}`.replace(/\s+/g, '');
            return;
        }

        // 🔑 CORRECCIÓN CLAVE PARA SHOPIFY
        if (integrationId === 'shopify') {
            // 1. Validar que el usuario haya escrito un dominio en el input 'shop'
            if (!shop) {
                alert('Por favor, ingresa el dominio de la tienda (ej: tutienda.myshopify.com) para iniciar la conexión.');
                return;
            }
            // 2. Usar el dominio capturado del estado 'shop'
            window.location.href = `/api/integrations/shopify/connect?userId=${userId}&shop=${shop}`;
            return;
        }

        // La lógica de Slack no requiere input extra, usa la lógica de POST por defecto

        // Lógica para otras integraciones (Google, Outlook, Meta/Facebook, Slack, etc.) que usan POST
        const response = await fetch(`/api/integrations/${integrationId}/connect`, {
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

        console.log(authUrl);

        // Store the current URL to return after OAuth flow
        sessionStorage.setItem('preOAuthUrl', window.location.href);
        // Para otras integraciones genéricas, usa su connectPath directamente
        window.location.href = authUrl;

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
                    {/* Se asume que quieres mostrar las 4 primeras integraciones, que ahora incluyen Slack */}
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
                                    ) : (
                                        <div className={styles.shopifyConnectForm}>
                                            {integration.id === 'shopify' && (
                                                <input
                                                    type="text"
                                                    value={shop}
                                                    onChange={(e) => setShop(e.target.value)}
                                                    placeholder="tutienda.myshopify.com"
                                                    className={styles.shopifyInput}
                                                />
                                            )}
                                            <button
                                                onClick={() => handleConnectIntegration(integration.id)}
                                                className={styles.connectButton}
                                            >
                                                Conectar {integration.name}
                                            </button>
                                        </div>
                                    )
                                }
                            </div>
                        </div>
                    ))}
                </div>
            </section>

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
                                ) : (
                                    <>
                                        {integration.id === 'shopify' && (
                                            <input
                                                type="text"
                                                value={shop}
                                                onChange={(e) => setShop(e.target.value)}
                                                placeholder="tutienda.myshopify.com"
                                                className={styles.shopifyInput}
                                                style={{ marginBottom: '5px', padding: '8px', width: '90%' }}
                                            />
                                        )}
                                        <button
                                        onClick={() => handleConnectIntegration(integration.id)}
                                        className={`${styles.buttonSmall} ${styles.connectButtonSmall}`}
                                        >
                                            Conectar {integration.name}
                                        </button>
                                    </>

                                )}
                            </div>
                        </div>
                    ))}
                </div>
            </section>
        </div>
    );
}