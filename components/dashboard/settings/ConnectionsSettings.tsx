'use client';

import { useState, useEffect, useMemo } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import styles from '@/components/dashboard/ui/ConnectionsSettings.module.css';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import { IntegrationStatus } from '@/hooks/useIntegrationStatus';
import { toast } from 'sonner';

// Interfaz para los objetos de integración
interface Integration {
    id: string;
    name: string;
    description: string;
    logo: string;
    status: IntegrationStatus['connected'];
    lastSuccessfulConnection: string | Date | null;
    lastError?: string | null;
}

export default function ConnectionsSettings() {
    const { isLoaded, user } = useUser();
    const userId = user?.id;
    const { darkMode } = useDarkMode();

    // Hook de estado de integraciones
    const { gmail, shopify, facebook, notion, drive, outlook, calendar, slack, refetch } = useIntegrationStatus(userId ?? '');

    const [isReconnecting, setIsReconnecting] = useState(false);
    const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null);
    
    // URL de Shopify hardcodeada según lógica previa
    const SHOPIFY_SHOP_URL = 'prueba-storely.myshopify.com';

    // Memorización de datos iniciales
    const initialIntegrations: Integration[] = useMemo(() => ([
        { id: 'slack', name: 'Slack', description: 'Real-time synchronization for messages and notifications with your Slack workspace.', logo: '/logos/slack.png', status: slack.connected, lastSuccessfulConnection: '2025-06-05T11:00:00Z', lastError: slack.error },
        { id: 'shopify', name: 'Shopify', description: 'E-commerce integration for order and inventory management.', logo: '/logos/shopify-white.png', status: shopify.connected, lastSuccessfulConnection: '2025-06-04T10:30:00Z', lastError: shopify.error },
        { id: 'outlook', name: 'Outlook', description: 'Connect Microsoft 365 services for email and calendar data.', logo: '/logos/outlook.png', status: outlook.connected, lastSuccessfulConnection: outlook.connected === 'connected' ? new Date().toISOString() : null, lastError: outlook.error },
        { id: 'calendar', name: 'Google Calendar', description: 'Synchronization of events and availability from your Google Calendar.', logo: '/logos/calendar.png', status: calendar.connected, lastSuccessfulConnection: '2025-05-20T14:00:00Z', lastError: calendar.error },
        { id: 'meta', name: 'Meta', description: 'Centralized connection for Facebook Ads and Instagram Business accounts.', logo: '/logos/meta.png', status: facebook.connected, lastSuccessfulConnection: '2025-06-03T09:15:00Z', lastError: facebook.error },
        { id: 'gmail', name: 'Gmail', description: 'Email monitoring and interaction through your Google Mail account.', logo: '/logos/gmail.png', status: gmail.connected, lastSuccessfulConnection: gmail.connected === 'connected' ? new Date().toISOString() : null, lastError: gmail.error },
        { id: 'drive', name: 'Google Drive', description: 'Access, manage, and synchronize files and documents from Google Drive.', logo: '/logos/drive.png', status: drive.connected, lastSuccessfulConnection: '2025-06-02T13:00:00Z', lastError: drive.error },
        { id: 'notion', name: 'Notion', description: 'Database and page synchronization with your selected Notion workspace.', logo: '/logos/notion.png', status: notion.connected, lastSuccessfulConnection: '2025-05-15T09:00:00Z', lastError: notion.error },
    ]), [shopify, outlook, calendar, facebook, gmail, drive, notion, slack]); 

    const [integrations, setIntegrations] = useState<Integration[]>(initialIntegrations);

    // Sincronización del estado local
    useEffect(() => {
        setIntegrations(prevIntegrations => {
            const hookDataMap = new Map<string, any>([
                ['gmail', gmail], ['drive', drive], ['notion', notion], ['shopify', shopify],
                ['meta', facebook], ['calendar', calendar], ['outlook', outlook], ['slack', slack], 
            ]);

            return prevIntegrations.map(integration => {
                const statusData = hookDataMap.get(integration.id);
                if (statusData) {
                    let lastUsed: string | null = null;
                    if (statusData.connected === 'connected') {
                        const dateSource = statusData.lastUsed || new Date().toISOString();
                        lastUsed = dateSource instanceof Date ? dateSource.toISOString() : dateSource;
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

    // Helpers de UI
    const getStatusClass = (status: Integration['status']) => {
        switch (status) {
            case 'connected': return styles.connected;
            case 'disconnected': case 'error': case 'pending': return styles.attention;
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

    // --- Lógica de Acciones con Sonner Mejorada ---

    const handleDisconnect = (id: string) => {
        if (!userId) return;

        // ✨ MEJORA: Toast interactivo en lugar de window.confirm nativo
        toast(`Disconnect ${id}`, {
            description: `Are you sure you want to remove this connection?`,
            action: {
                label: 'Confirm',
                onClick: async () => {
                    const disconnectPromise = async () => {
                        const response = await fetch(`/api/integrations/${id}/disconnect?userId=${userId}`, { method: 'DELETE' });
                        if (!response.ok) throw new Error(`Failed to disconnect ${id}`);
                        await refetch();
                        setSelectedIntegration(null);
                        return id;
                    };

                    toast.promise(disconnectPromise(), {
                        loading: `Disconnecting ${id}...`,
                        success: (name) => `${name} disconnected successfully.`,
                        error: (err) => err.message,
                    });
                },
            },
            cancel: {
                label: 'Cancel',
                onClick: () => toast.dismiss(),
            },
        });
    };

    const handleReconnect = async (id: string) => {
        if (!userId) {
            toast.error("Authentication required.");
            return;
        }

        setIsReconnecting(true);
        try {
            if (id === 'shopify') {
                toast.loading("Redirecting to Shopify...", { id: 'reconnect-toast' });
                window.location.href = `/api/integrations/shopify/connect?userId=${userId}&shop=${SHOPIFY_SHOP_URL}`;
                return;
            }

            if (id === 'notion') {
                toast.loading("Connecting to Notion...", { id: 'reconnect-toast' });
                const redirectUri = `${window.location.origin}/api/integrations/notion/callback`;
                window.location.href = `https://api.notion.com/v1/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${userId}`.replace(/\s+/g, '');
                return;
            }

            const response = await fetch(`/api/integrations/${id}/connect`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId }),
            });

            if (!response.ok) throw new Error(`Error: ${response.status}`);

            const { authUrl } = await response.json();
            toast.success(`Opening ${id} login...`, { id: 'reconnect-toast' });
            window.location.href = authUrl;

        } catch (error) {
            toast.error(`Could not connect to ${id}.`, { id: 'reconnect-toast' });
            setIsReconnecting(false);
        }
    };

    const handleTestConnection = async (id: string) => {
        const testPromise = async () => {
            if (id !== 'gmail' && id !== 'notion' && id !== 'shopify' && id !== 'meta' && id !== 'drive') {
                await new Promise(res => setTimeout(res, 1000));
                return { email: 'Simulated User' };
            }

            let reqData: Record<string, any> = { userId };
            if (id === 'shopify') reqData.shop = SHOPIFY_SHOP_URL;

            const response = await fetch(`/api/integrations/${id}/test`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(reqData),
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Test failed');
            return data;
        };

        toast.promise(testPromise(), {
            loading: `Testing ${id}...`,
            success: (data) => `Success! Connected: ${data.email || id}`,
            error: (err) => `Error: ${err.message}`,
        });
    };

    return (
        <div className={`${styles.container} ${darkMode ? styles.dark : styles.light}`}>
            <h1 className={`${styles.title} ${darkMode ? styles.dark : styles.light}`}>Connections</h1>
            <p className={`${styles.description} ${darkMode ? styles.dark : styles.light}`}>
                Manage preferences and tokens for your active integrations.
            </p>

            <hr className={styles.horizontalRule} />

            {!selectedIntegration ? (
                <div className={`${styles.section} ${darkMode ? styles.dark : styles.light}`}>
                    <h2 className={`${styles.subTitle} ${darkMode ? styles.dark : styles.light}`}>Your Activated Integrations</h2>
                    <div className={styles.connectionsGrid}>
                        {integrations.map((integration) => (
                            <div
                                key={integration.id}
                                className={`${styles.connectionCard} ${darkMode ? styles.dark : styles.light}`}
                                onClick={() => setSelectedIntegration(integration)}
                            >
                                <div className={styles.connectionHeader}>
                                    <Image src={integration.logo} alt={integration.name} width={48} height={48} className={styles.connectionLogo} />
                                    <span className={styles.appName}>{integration.name}</span>
                                </div>
                                <div className={styles.connectionStatus}>
                                    <span className={`${styles.statusIndicator} ${getStatusClass(integration.status)}`}></span>
                                    <span className={`${styles.statusText} ${getStatusClass(integration.status)}`}>{getStatusText(integration.status)}</span>
                                </div>
                                <p className={`${styles.connectionMeta} ${darkMode ? styles.dark : styles.light}`}>
                                    {integration.description.length > 90 ? integration.description.substring(0, 90) + '...' : integration.description}
                                </p>
                                <div className={`${styles.cardActions} ${darkMode ? styles.dark : styles.light}`}>
                                    {integration.status === 'connected' ? (
                                        <button className={`${styles.button} ${styles.danger}`} onClick={(e) => { e.stopPropagation(); handleDisconnect(integration.id); }}>
                                            Disconnect
                                        </button>
                                    ) : (
                                        <button className={`${styles.button} ${styles.primary}`} onClick={(e) => { e.stopPropagation(); setSelectedIntegration(integration); }}>
                                            {integration.status === 'pending' ? 'Complete Setup' : 'Reconnect'}
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            ) : (
                <div className={`${styles.section} ${darkMode ? styles.dark : styles.light}`}>
                    <button className={`${styles.button} ${styles.secondary}`} onClick={() => setSelectedIntegration(null)} style={{ marginBottom: '1.5rem' }}>
                        ← Back to Connections
                    </button>
                    <div className={styles.connectionHeader}>
                        <Image src={selectedIntegration.logo} alt={selectedIntegration.name} width={64} height={64} className={styles.connectionLogo} />
                        <h2 className={`${styles.subTitle} ${darkMode ? styles.dark : styles.light}`}>{selectedIntegration.name}</h2>
                    </div>
                    
                    <div className={styles.connectionStatus} style={{ margin: '1.5rem 0' }}>
                        <span className={`${styles.statusIndicator} ${getStatusClass(selectedIntegration.status)}`}></span>
                        <span className={`${styles.statusText} ${getStatusClass(selectedIntegration.status)}`}>Status: {getStatusText(selectedIntegration.status)}</span>
                    </div>

                    <div className={`${styles.cardActions} ${darkMode ? styles.dark : styles.light}`} style={{ borderTop: 'none' }}>
                        {selectedIntegration.status === 'connected' ? (
                            <>
                                <button className={`${styles.button} ${styles.danger}`} onClick={() => handleDisconnect(selectedIntegration.id)}>
                                    Disconnect
                                </button>
                                <button className={`${styles.button} ${styles.secondary}`} onClick={() => handleTestConnection(selectedIntegration.id)}>
                                    Test Connection
                                </button>
                            </>
                        ) : (
                            <button className={`${styles.button} ${styles.primary}`} onClick={() => handleReconnect(selectedIntegration.id)} disabled={isReconnecting}>
                                {isReconnecting ? 'Connecting...' : 'Reconnect Now'}
                            </button>
                        )}
                        <a href="/dashboard/integrations" className={`${styles.button} ${styles.secondary}`} style={{ textDecoration: 'none', textAlign: 'center' }}>
                            Manage Integration
                        </a>
                    </div>
                </div>
            )}
        </div>
    );
}