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

// ❌ ELIMINAMOS la constante SHOPIFY_APP_STORE_URL ya que volvemos al flujo de backend.
// const SHOPIFY_APP_STORE_URL = 'https://apps.shopify.com/your-app-listing-url'; 

export default function ConnectionsSettings() {
    const { isLoaded, user } = useUser();
    const userId = user?.id;
    const { darkMode } = useDarkMode();

    // Mantenemos 'facebook' aquí porque el hook useIntegrationStatus lo devuelve con esa clave
    const { gmail, shopify, facebook, notion, drive, outlook, calendar, slack, refetch } = useIntegrationStatus(userId ?? '');

    const [isReconnecting, setIsReconnecting] = useState(false);
    const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null);
    
    // ⭐ CAMBIO ADICIONAL: Definimos la tienda hardcodeada (o podrías usar un estado si la entrada del usuario lo permite, como en el primer componente)
    // Para replicar la funcionalidad del primer código (que usaba 'prueba-storely.myshopify.com') lo definimos aquí.
    const SHOPIFY_SHOP_URL = 'prueba-storely.myshopify.com';


    // Datos iniciales para la UI
    const initialIntegrations: Integration[] = useMemo(() => ([
        // SLACK (Sin cambios)
        { id: 'slack', name: 'Slack', description: 'Real-time synchronization for messages and notifications with your Slack workspace.', logo: '/logos/slack.png', status: slack.connected, lastSuccessfulConnection: '2025-06-05T11:00:00Z', lastError: slack.error },
        // ⭐ CAMBIO 1: SHOPIFY (Volvemos a la descripción y estructura de la primera versión)
        { 
            id: 'shopify', 
            name: 'Shopify', 
            description: '', // Descripción vacía o genérica de la primera versión
            logo: '/logos/shopify-white.png', 
            status: shopify.connected, 
            lastSuccessfulConnection: '2025-06-04T10:30:00Z', 
            lastError: shopify.error 
        },
        // OUTLOOK (Sin cambios)
        { id: 'outlook', name: 'Outlook', description: 'Connect Microsoft 365 services for email and calendar data.', logo: '/logos/outlook.png', status: outlook.connected, lastSuccessfulConnection: outlook.connected === 'connected' ? new Date().toISOString() : null, lastError: outlook.error },
        // CALENDAR (Sin cambios)
        { id: 'calendar', name: 'Google Calendar', description: 'Synchronization of events and availability from your Google Calendar.', logo: '/logos/calendar.png', status: calendar.connected, lastSuccessfulConnection: '2025-05-20T14:00:00Z', lastError: calendar.error },
        // META (Sin cambios)
        { id: 'meta', name: 'Meta', description: 'Centralized connection for Facebook Ads and Instagram Business accounts.', logo: '/logos/meta.png', status: facebook.connected, lastSuccessfulConnection: '2025-06-03T09:15:00Z', lastError: facebook.error },
        // GMAIL (Sin cambios)
        { id: 'gmail', name: 'Gmail', description: 'Email monitoring and interaction through your Google Mail account.', logo: '/logos/gmail.png', status: gmail.connected, lastSuccessfulConnection: gmail.connected === 'connected' ? new Date().toISOString() : null, lastError: gmail.error },
        // DRIVE (Sin cambios)
        { id: 'drive', name: 'Google Drive', description: 'Access, manage, and synchronize files and documents from Google Drive.', logo: '/logos/drive.png', status: drive.connected, lastSuccessfulConnection: '2025-06-02T13:00:00Z', lastError: drive.error },
        // NOTION (Sin cambios)
        { id: 'notion', name: 'Notion', description: 'Database and page synchronization with your selected Notion workspace.', logo: '/logos/notion.png', status: notion.connected, lastSuccessfulConnection: '2025-05-15T09:00:00Z', lastError: notion.error },
    ]), [shopify, outlook, calendar, facebook, gmail, drive, notion, slack]); 


    const [integrations, setIntegrations] = useState<Integration[]>(initialIntegrations);

    // Efecto para actualizar el estado local con los datos del hook (Sin cambios en la lógica, solo en las dependencias)
    useEffect(() => {
        setIntegrations(prevIntegrations => {
            // Mapeamos el ID de la tarjeta ('meta') a la clave del estado del hook ('facebook').
            const hookDataMap = new Map<string, any>([
                ['gmail', gmail],
                ['drive', drive],
                ['notion', notion],
                ['shopify', shopify],
                ['meta', facebook], 
                ['calendar', calendar],
                ['outlook', outlook],
                ['slack', slack], 
            ]);

            return prevIntegrations.map(integration => {
                const statusData = hookDataMap.get(integration.id);

                if (statusData) {
                    // Normalizamos el tipo de fecha a string (ISO) antes de pasarlo al estado.
                    let lastUsed: string | null = null;
                    if (statusData.connected === 'connected' && (statusData.lastUsed || statusData.connected)) {
                        const dateSource = statusData.lastUsed || new Date().toISOString();
                        if (dateSource instanceof Date) {
                            lastUsed = dateSource.toISOString();
                        } else if (typeof dateSource === 'string') {
                            lastUsed = dateSource;
                        } else {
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
    }, [facebook, gmail, drive, shopify, notion, calendar, outlook, slack]); 

    // Helper functions (Sin cambios)
    const getStatusClass = (status: Integration['status']) => {
        switch (status) {
            case 'connected': return styles.connected;
            case 'disconnected':
            case 'error':
            case 'pending': return styles.attention;
            default: return '';
        }
    };
    const getStatusText = (status: Integration['status']) => {
        switch (status) {
            case 'connected': return 'Connected';
            case 'disconnected': return 'Disconnected';
            case 'error': return 'Error';
            case 'pending': return 'Pending Setup';
            case 'loading': return 'Checking Status...';
            default: return '';
        }
    };
    const formatDate = (isoString: string | Date | null) => {
        if (!isoString) return 'N/A';
        const date = (isoString instanceof Date) ? isoString : new Date(isoString);
        return date.toLocaleString();
    };


    // Manejador de desconexión (Sin cambios)
    const handleDisconnect = async (id: string) => {
        if (!userId) return;

        if (window.confirm(`Are you sure you want to disconnect ${id}? This will remove all associated connection data.`)) {
            try {
                await fetch(`/api/integrations/${id}/disconnect?userId=${userId}`, { method: 'DELETE', });
                setSelectedIntegration(null);
            } catch (error) {
                console.error("Error disconnecting: " + id, error);
            }
            refetch(); // Vuelve a cargar el estado de todas las integraciones
        }
    };

    // ⭐ CAMBIO 2: Manejador de reconexión adaptado a la lógica del primer componente
    const handleReconnect = async (id: string) => {
        if (!userId) {
            console.warn("userId not available. Cannot initiate OAuth.");
            alert("User not authenticated. Cannot connect.");
            return;
        }

        try {
            setIsReconnecting(true);

            // ⭐ Lógica de Shopify de la primera versión (Redirige al backend con la tienda hardcodeada)
            if (id === 'shopify') {
                window.location.href = `/api/integrations/shopify/connect?userId=${userId}&shop=${SHOPIFY_SHOP_URL}`;
                return;
            }

            // Lógica específica para Notion (Sin cambios)
            if (id === 'notion') {
                const redirectUri = `${window.location.origin}/api/integrations/notion/callback`
                window.location.href = `https://api.notion.com/v1/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${userId}`.replace(/\s+/g, '');
                return;
            }

            // Lógica para Slack, Gmail, Drive, Calendar, Outlook, Meta (Sin cambios)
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

    // ⭐ CAMBIO 3: handleTestConnection adaptado a la lógica del primer componente
    const handleTestConnection = async (id: string) => {
        
        if (id !== 'gmail' && id !== 'notion' && id !== 'shopify' && id !== 'meta' && id !== 'drive') {
            alert(`Testing connection for ${integrations.find(int => int.id === id)?.name}... (Simulated Success!)`); 
            return
        }
        try {

            let reqData: Record<string, any> = { userId };
            if (id === 'shopify') {
                reqData.shop = SHOPIFY_SHOP_URL; // Usamos la URL hardcodeada
            }
            const response = await fetch(`/api/integrations/${id}/test`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(reqData),
            });

            const data = await response.json();
            if (response.ok) {
                alert(`Connection test successful! Connected to: ${data.email || id}`);
            } else {
                throw new Error(data.message || 'Connection test failed');
            }
        } catch (error) {
            console.error('Connection test error:', error);
            alert(`Connection test failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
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
                                            // ⭐ CAMBIO 4: Si es Shopify o cualquier otra, muestra la vista detallada
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                // Ya no redirigimos a la App Store desde aquí. Simplemente abrimos la vista detallada.
                                                setSelectedIntegration(integration);
                                            }}
                                        >
                                            {integration.status === 'pending' ? 'Complete Setup' : 'Reconnect'}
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

                        {/* Información adicional para Shopify (muestra la tienda hardcodeada) */}
                        {selectedIntegration.id === 'shopify' && shopify.connected === 'connected' && (
                            <p className={`${styles.connectionMeta} ${darkMode ? styles.dark : styles.light}`} style={{ marginBottom: '1rem', fontWeight: 'bold' }}>
                                Shop Connected: {SHOPIFY_SHOP_URL}
                            </p>
                        )}
                        {/* Información adicional para Slack (Sin cambios) */}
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

                            {/* LÓGICA DE RECONEXIÓN */}
                            {(selectedIntegration.status === 'disconnected' || selectedIntegration.status === 'error' || selectedIntegration.status === 'pending') && (
                                <>
                                    <button
                                        className={`${styles.button} ${styles.primary}`}
                                        onClick={() => handleReconnect(selectedIntegration.id)}
                                        disabled={isReconnecting} 
                                    >
                                        {isReconnecting ? 'Connecting...' : (selectedIntegration.status === 'pending' ? 'Complete Setup' : 'Reconnect')}
                                    </button>
                                </>
                            )}
                            {/* Botón Disconnect (siempre visible cuando está conectado) */}
                            {selectedIntegration.status === 'connected' && (
                                <>
                                    <button
                                        className={`${styles.button} ${styles.danger}`}
                                        onClick={() => handleDisconnect(selectedIntegration.id)}
                                    >
                                        Disconnect
                                    </button>
                                    <button
                                        className={`${styles.button} ${styles.secondary}`}
                                        onClick={() => handleTestConnection(selectedIntegration.id)}
                                    >
                                        Test Connection
                                    </button>
                                </>
                            )}
                            <a href="/dashboard/integrations" className={`${styles.button} ${styles.secondary}`} style={{ textDecoration: 'none', textAlign: 'center' }}>
                                Manage Integration
                            </a>
                        </div>
                    </div>
                )
            )}
        </div>
    );
}