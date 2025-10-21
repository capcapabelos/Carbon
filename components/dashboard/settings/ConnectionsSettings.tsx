'use client';

import { useState, useEffect, useMemo } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import styles from '@/components/dashboard/ui/ConnectionsSettings.module.css'; // Adjust path if needed
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import { IntegrationStatus } from '@/hooks/useIntegrationStatus'; // Importamos el tipo IntegrationStatus

// Define una interfaz para tus objetos de integración para una mejor seguridad de tipos
interface Integration {
    id: string;
    name: string;
    description: string;
    logo: string;
    status: IntegrationStatus['connected']; // Usamos el tipo del hook
    // FIX: Permitimos que sea un string ISO (almacenado) o un objeto Date (si viene del hook) o null.
    lastSuccessfulConnection: string | Date | null;
    lastError?: string | null;
}

// 🔑 URL GENÉRICA PARA SHOPIFY (simula el enlace a la App Store)
const SHOPIFY_APP_STORE_URL = 'https://apps.shopify.com/your-app-listing-url'; // Reemplazar con la URL real de la App Store

export default function ConnectionsSettings() {
    const { isLoaded, user } = useUser();
    const userId = user?.id;
    const { darkMode } = useDarkMode();

    // 🔑 MODIFICACIÓN 1: Añadir 'slack' al hook
    // Asumimos que el hook useIntegrationStatus ya está actualizado e incluye 'slack'
    const { gmail, shopify, facebook, notion, drive, outlook, calendar, slack, refetch } = useIntegrationStatus(userId ?? '');

    const [isReconnecting, setIsReconnecting] = useState(false);
    // ❌ ELIMINADO: Se elimina el estado para el dominio de Shopify
    // const [shopifyShopDomain, setShopifyShopDomain] = useState(''); 
    const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null);

    // Datos iniciales para la UI
    // Usamos useMemo para evitar re-crear el array innecesariamente
    const initialIntegrations: Integration[] = useMemo(() => ([
        // 🆕 SLACK AÑADIDO
        { id: 'slack', name: 'Slack', description: 'Real-time synchronization for messages and notifications with your Slack workspace.', logo: '/logos/slack.png', status: slack.connected, lastSuccessfulConnection: '2025-06-05T11:00:00Z', lastError: slack.error },
        { id: 'shopify', name: 'Shopify', description: 'E-commerce platform integration for product and order sync. Install via the App Store.', logo: '/logos/shopify-white.png', status: shopify.connected, lastSuccessfulConnection: '2025-06-04T10:30:00Z', lastError: shopify.error },
        { id: 'outlook', name: 'Outlook', description: 'Connect Microsoft 365 services for email and calendar data.', logo: '/logos/outlook.png', status: outlook.connected, lastSuccessfulConnection: outlook.connected === 'connected' ? new Date().toISOString() : null, lastError: outlook.error },
        { id: 'calendar', name: 'Google Calendar', description: 'Synchronization of events and availability from your Google Calendar.', logo: '/logos/calendar.png', status: calendar.connected, lastSuccessfulConnection: '2025-05-20T14:00:00Z', lastError: calendar.error },
        { id: 'facebook', name: 'Meta', description: 'Centralized connection for Facebook Ads and Instagram Business accounts.', logo: '/logos/meta.png', status: facebook.connected, lastSuccessfulConnection: '2025-06-03T09:15:00Z', lastError: facebook.error },
        { id: 'gmail', name: 'Gmail', description: 'Email monitoring and interaction through your Google Mail account.', logo: '/logos/gmail.png', status: gmail.connected, lastSuccessfulConnection: gmail.connected === 'connected' ? new Date().toISOString() : null, lastError: gmail.error },
        { id: 'drive', name: 'Google Drive', description: 'Access, manage, and synchronize files and documents from Google Drive.', logo: '/logos/drive.png', status: drive.connected, lastSuccessfulConnection: '2025-06-02T13:00:00Z', lastError: drive.error },
        { id: 'notion', name: 'Notion', description: 'Database and page synchronization with your selected Notion workspace.', logo: '/logos/notion.png', status: notion.connected, lastSuccessfulConnection: '2025-05-15T09:00:00Z', lastError: notion.error },
    ]), [shopify, outlook, calendar, facebook, gmail, drive, notion, slack]); // 🔑 Dependencia de slack añadida


    const [integrations, setIntegrations] = useState<Integration[]>(initialIntegrations);

    // Efecto para actualizar el estado local con los datos del hook
    useEffect(() => {
        setIntegrations(prevIntegrations => {
            // Creamos un mapa de los datos del hook para una búsqueda más eficiente
            const hookDataMap = new Map<string, any>([
                ['gmail', gmail],
                ['drive', drive],
                ['notion', notion],
                ['shopify', shopify],
                ['facebook', facebook],
                ['calendar', calendar],
                ['outlook', outlook],
                ['slack', slack], // 🔑 Añadimos slack
            ]);

            return prevIntegrations.map(integration => {
                const statusData = hookDataMap.get(integration.id);

                if (statusData) {

                    // Normalizamos el tipo de fecha a string (ISO) antes de pasarlo al estado.
                    let lastUsed: string | null = null;
                    if (statusData.connected === 'connected' && statusData.lastUsed) {
                        if (statusData.lastUsed instanceof Date) {
                            lastUsed = statusData.lastUsed.toISOString();
                        } else if (typeof statusData.lastUsed === 'string') {
                            lastUsed = statusData.lastUsed;
                        } else {
                            // Si no es string ni Date, usamos la fecha actual como fallback
                            lastUsed = new Date().toISOString();
                        }
                    }

                    return {
                        ...integration,
                        status: statusData.connected,
                        lastSuccessfulConnection: lastUsed,
                        lastError: statusData.error,
                    };
                }
                return integration;
            });
        });
    }, [facebook, gmail, drive, shopify, notion, calendar, outlook, slack]); // 🔑 Dependencia de slack añadida

    // Helper function to get status CSS class (se mantiene igual)
    const getStatusClass = (status: Integration['status']) => {
        switch (status) {
            case 'connected':
                return styles.connected;
            case 'disconnected':
            case 'error':
            case 'pending':
                return styles.attention;
            default:
                return '';
        }
    };

    // Helper function to get status text (se mantiene igual)
    const getStatusText = (status: Integration['status']) => {
        switch (status) {
            case 'connected':
                return 'Connected';
            case 'disconnected':
                return 'Disconnected';
            case 'error':
                return 'Error';
            case 'pending':
                return 'Pending Setup';
            case 'loading':
                return 'Checking Status...';
            default:
                return '';
        }
    };

    // Manejador de desconexión
    const handleDisconnect = async (id: string) => {
        if (!userId) return;

        if (window.confirm(`Are you sure you want to disconnect ${id}? This will remove all associated connection data.`)) {
            try {
                // CLAVE: Usa la ruta de desconexión genérica
                await fetch(`/api/integrations/${id}/disconnect?userId=${userId}`, { method: 'DELETE', });
                setSelectedIntegration(null);
                // ❌ ELIMINADO: Se elimina la limpieza del estado de dominio
                // setShopifyShopDomain(''); // Limpiar el dominio tras desconexión de Shopify
            } catch (error) {
                console.error("Error disconnecting: " + id, error);
            }
            refetch(); // Vuelve a cargar el estado de todas las integraciones
        }
    };

    // 🔑 MODIFICACIÓN: Manejador de reconexión adaptado
    const handleReconnect = async (id: string) => {
        if (!userId) {
            console.warn("userId not available. Cannot initiate OAuth.");
            alert("User not authenticated. Cannot connect.");
            return;
        }

        try {
            setIsReconnecting(true);

            // 🔑 MODIFICACIÓN: Lógica para Shopify ahora apunta a la App Store
            if (id === 'shopify') {
                // Redirige al usuario a la App Store para instalar/re-instalar la aplicación
                window.location.href = SHOPIFY_APP_STORE_URL;
                return;
            }

            // Lógica específica para Notion (construye la URL manualmente)
            if (id === 'notion') {
                const redirectUri = `${window.location.origin}/api/integrations/notion/callback`
                // Asegúrate de que process.env.NEXT_PUBLIC_NOTION_CLIENT_ID está disponible aquí
                window.location.href = `https://api.notion.com/v1/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${userId}`.replace(/\s+/g, '');
                return;
            }

            // Lógica para Slack, Gmail, Drive, Calendar, Outlook, Facebook
            const response = await fetch(`/api/integrations/${id}/connect`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId }),
            });

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const { authUrl } = await response.json();
            window.location.href = authUrl;

        } catch (error) {
            console.error(`Error reconnecting ${id}:`, error);
            alert(`Error connecting to ${id}. Please try again.`);
        } finally {
            setIsReconnecting(false);
        }
    };


    // Helper function to format date (se mantiene igual)
    const formatDate = (isoString: string | Date | null) => {
        if (!isoString) return 'N/A';
        const date = (isoString instanceof Date) ? isoString : new Date(isoString);
        return date.toLocaleString();
    };

    return (
        <div className={`${styles.container} ${darkMode ? styles.dark : styles.light}`}>
            <h1 className={`${styles.title} ${darkMode ? styles.dark : styles.light}`}>Connections</h1>
            <p className={`${styles.description} ${darkMode ? styles.dark : styles.light}`}>Manage preferences and tokens for your active integrations. For full integration management, visit the dedicated Integrations section.</p>

            <hr className={styles.horizontalRule} />

            {/* Conditional rendering based on whether an integration is selected */}
            {!selectedIntegration ? (
                // Grid view for all integrations
                <div className={`${styles.section} ${darkMode ? styles.dark : styles.light}`}>
                    <h2 className={`${styles.subTitle} ${darkMode ? styles.dark : styles.light}`}>Your Activated Integrations </h2>
                    <div className={styles.connectionsGrid}>
                        {integrations.map((integration) => (
                            <div
                                key={integration.id}
                                className={`${styles.connectionCard} ${darkMode ? styles.dark : styles.light}`}
                                onClick={() => setSelectedIntegration(integration)} // This updates selectedIntegration
                            >
                                <div className={styles.connectionHeader}>
                                    <Image
                                        src={integration.logo}
                                        alt={`${integration.name} Logo`}
                                        width={48}
                                        height={48}
                                        className={styles.connectionLogo}
                                    />
                                    <span className={styles.appName}>{integration.name}</span>
                                </div>
                                <div className={styles.connectionStatus}>
                                    <span className={`${styles.statusIndicator} ${getStatusClass(integration.status)}`}></span>
                                    <span className={`${styles.statusText} ${getStatusClass(integration.status)}`}>{getStatusText(integration.status)}</span>
                                </div>
                                <p className={`${styles.connectionMeta} ${darkMode ? styles.dark : styles.light}`}>
                                    {integration.description.length > 90 ? integration.description.substring(0, 90) + '...' : integration.description}
                                </p>
                                <div className={`${styles.lastActivity} ${darkMode ? styles.dark : styles.light}`}>
                                    <span>Last Activity:</span> {formatDate(integration.lastSuccessfulConnection)}
                                    {integration.lastError && (
                                        <div style={{ color: '#dc3545', fontSize: '0.8rem', marginTop: '0.5rem' }}>
                                            <span>Last Error:</span> {integration.lastError}
                                        </div>
                                    )}
                                </div>
                                <div className={`${styles.cardActions} ${darkMode ? styles.dark : styles.light}`}>
                                    {integration.status === 'connected' && (
                                        <>
                                            {/* ❌ ELIMINADO: Botón de Test Connection */}
                                            <button
                                                className={`${styles.button} ${styles.danger}`}
                                                onClick={(e) => { e.stopPropagation(); handleDisconnect(integration.id); }}
                                            >
                                                Disconnect
                                            </button>
                                        </>
                                    )}
                                    {(integration.status === 'disconnected' || integration.status === 'error' || integration.status === 'pending') && (
                                        <button
                                            className={`${styles.button} ${styles.primary}`}
                                            // 🔑 MODIFICACIÓN: Si es Shopify, redirige inmediatamente a la App Store, si no, muestra la vista detallada (como estaba)
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                if (integration.id === 'shopify') {
                                                    // Redirige directamente para Shopify
                                                    window.location.href = SHOPIFY_APP_STORE_URL;
                                                } else {
                                                    // Muestra la vista detallada para las demás
                                                    setSelectedIntegration(integration);
                                                }
                                            }}
                                        >
                                            {integration.id === 'shopify' ? 'Go to App Store' : (integration.status === 'pending' ? 'Complete Setup' : 'Reconnect')}
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}

                    </div>
                </div>
            ) : (
                // Detailed view for a single selected integration
                selectedIntegration && (
                    <div className={`${styles.section} ${darkMode ? styles.dark : styles.light}`}>
                        <button className={`${styles.button} ${styles.secondary}`} onClick={() => setSelectedIntegration(null)} style={{ marginBottom: '1.5rem' }}>
                            ← Back to Connections
                        </button>
                        <div className={styles.connectionHeader}>
                            <Image
                                src={selectedIntegration.logo}
                                alt={`${selectedIntegration.name} Logo`}
                                width={64}
                                height={64}
                                className={styles.connectionLogo}
                            />
                            <h2 className={`${styles.subTitle} ${darkMode ? styles.dark : styles.light}`}>{selectedIntegration.name}</h2>
                        </div>
                        <p className={`${styles.description} ${darkMode ? styles.dark : styles.light}`}>{selectedIntegration.description}</p>

                        {/* Información adicional para Shopify (ejemplo de datos específicos) */}
                        {selectedIntegration.id === 'shopify' && (shopify as any).shop && (
                            <p className={`${styles.connectionMeta} ${darkMode ? styles.dark : styles.light}`} style={{ marginBottom: '1rem', fontWeight: 'bold' }}>
                                Shop Connected: {(shopify as any).shop}
                            </p>
                        )}

                        {/* Información adicional para Slack (ejemplo de datos específicos) */}
                        {selectedIntegration.id === 'slack' && (slack as any).workspace && (
                            <p className={`${styles.connectionMeta} ${darkMode ? styles.dark : styles.light}`} style={{ marginBottom: '1rem', fontWeight: 'bold' }}>
                                Workspace Connected: {(slack as any).workspace}
                            </p>
                        )}

                        <div className={styles.connectionStatus} style={{ fontSize: '1.1rem', marginBottom: '1rem' }}>
                            <span className={`${styles.statusIndicator} ${getStatusClass(selectedIntegration.status)}`}></span>
                            <span className={`${styles.statusText} ${getStatusClass(selectedIntegration.status)}`}>Status: {getStatusText(selectedIntegration.status)}</span>
                        </div>

                        <div className={`${styles.connectionMeta} ${darkMode ? styles.dark : styles.light}`} style={{ marginBottom: '1.5rem' }}>
                            <p><strong>Last Successful Connection:</strong> {formatDate(selectedIntegration.lastSuccessfulConnection)}</p>
                            {selectedIntegration.lastError && (
                                <p style={{ color: '#dc3545' }}><strong>Last Error:</strong> {selectedIntegration.lastError}</p>
                            )}
                        </div>

                        <div className={`${styles.cardActions} ${darkMode ? styles.dark : styles.light}`} style={{ borderTop: 'none', paddingTop: '0' }}>

                            {/* 🔑 LÓGICA DE RECONEXIÓN - Ahora sin input de Shopify */}
                            {(selectedIntegration.status === 'disconnected' || selectedIntegration.status === 'error' || selectedIntegration.status === 'pending') && (
                                <>
                                    {/* ❌ ELIMINADO: Se elimina completamente el input de texto para Shopify */}
                                    {/* {selectedIntegration.id === 'shopify' && (...) */}

                                    <button
                                        className={`${styles.button} ${styles.primary}`}
                                        onClick={() => {
                                            if (selectedIntegration.id === 'shopify') {
                                                // 🔑 MODIFICACIÓN: Redirige a la App Store
                                                window.location.href = SHOPIFY_APP_STORE_URL;
                                            } else {
                                                // Lógica de reconexión normal para las demás integraciones
                                                handleReconnect(selectedIntegration.id);
                                            }
                                        }}
                                        disabled={isReconnecting && selectedIntegration.id !== 'shopify'} // Deshabilita solo si la integración no es Shopify
                                    >
                                        {selectedIntegration.id === 'shopify' ? 'Go to App Store' : (isReconnecting ? 'Connecting...' : (selectedIntegration.status === 'pending' ? 'Complete Setup' : 'Reconnect'))}
                                    </button>
                                </>
                            )}
                            {/* Botón Disconnect (siempre visible cuando está conectado) */}
                            {selectedIntegration.status === 'connected' && (
                                <button
                                    className={`${styles.button} ${styles.danger}`}
                                    onClick={() => handleDisconnect(selectedIntegration.id)}
                                >
                                    Disconnect
                                </button>
                            )}
                        </div>
                    </div>
                )
            )}
        </div>
    );
}