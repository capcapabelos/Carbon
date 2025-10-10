'use client';

import { useState, useEffect } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import styles from '@/components/dashboard/ui/ConnectionsSettings.module.css'; // Adjust path if needed
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';

// Define an interface for your integration objects for better type safety
interface Integration {
    id: string;
    name: string;
    description: string;
    logo: string;
    status: 'connected' | 'disconnected' | 'error' | 'pending' | 'loading';
    // FIX: Permitimos que sea un string ISO (almacenado) o un objeto Date (si viene del hook) o null.
    lastSuccessfulConnection: string | Date | null;
    lastError?: string | null;
}

export default function ConnectionsSettings() {
    const { isLoaded, user } = useUser();
    const userId = user?.id;
    const { darkMode } = useDarkMode();
    
    // 🔑 CAMBIO 1: Reemplazar 'linkedin' por 'outlook'
    const { gmail, shopify, facebook, notion, drive, instagram, outlook, calendar, refetch } = useIntegrationStatus(userId ?? '');

    const [isReconnecting, setIsReconnecting] = useState(false);
    // 🔑 NUEVO ESTADO: Para capturar el dominio de la tienda del input
    const [shopifyShopDomain, setShopifyShopDomain] = useState('');
    const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null);

    // Datos iniciales (usados si el hook no carga inmediatamente)
    // 🔑 CAMBIO 2: Reemplazar la entrada de LinkedIn por Outlook
    const initialIntegrations: Integration[] = [
        { id: 'shopify', name: 'Shopify', description: '', logo: '/logos/shopify-white.png', status: shopify.connected, lastSuccessfulConnection: '2025-06-04T10:30:00Z', lastError: null },
        { id: 'outlook', name: 'Outlook (Mail & Calendar)', description: 'Connect Microsoft 365 services, including email and calendar.', logo: '/logos/outlook.png', status: outlook?.connected, lastSuccessfulConnection: null, lastError: null }, // Nuevo ítem Outlook
        { id: 'calendar', name: 'Google Calendar', description: '', logo: '/logos/calendar.png', status: calendar.connected, lastSuccessfulConnection: '2025-05-20T14:00:00Z', lastError: calendar.error },
        { id: 'facebook', name: 'Facebook Ads', description: '', logo: '/logos/facebook.png', status: facebook.connected, lastSuccessfulConnection: '2025-06-03T09:15:00Z', lastError: null },
        { id: 'instagram', name: 'Instagram Business', description: '', logo: '/logos/instagram.png', status: instagram.connected, lastSuccessfulConnection: '2025-06-01T11:00:00Z', lastError: 'Invalid API Key' },
        { id: 'gmail', name: 'Gmail', description: '', logo: '/logos/gmail.png', status: gmail.connected, lastSuccessfulConnection: gmail.connected ? new Date().toISOString() : null, lastError: null },
        { id: 'drive', name: 'Google Drive', description: '', logo: '/logos/drive.png', status: drive.connected, lastSuccessfulConnection: '2025-06-02T13:00:00Z', lastError: null },
        { id: 'notion', name: 'Notion', description: '', logo: '/logos/notion.png', status: notion.connected, lastSuccessfulConnection: '2025-05-15T09:00:00Z', lastError: null },
    ];

    const [integrations, setIntegrations] = useState<Integration[]>(initialIntegrations);

    // Efecto para actualizar el estado local con los datos del hook
    useEffect(() => {
        setIntegrations(prevIntegrations =>
            prevIntegrations.map(integration => {
                const statusData = 
                    integration.id === 'gmail' ? gmail :
                    integration.id === 'drive' ? drive :
                    integration.id === 'instagram' ? instagram :
                    integration.id === 'notion' ? notion :
                    integration.id === 'shopify' ? shopify :
                    integration.id === 'facebook' ? facebook :
                    integration.id === 'calendar' ? calendar :
                    integration.id === 'outlook' ? outlook : null; // 🔑 CAMBIO 3a: Usar 'outlook'

                if (statusData) {
                    
                    // CORRECCIÓN: Normalizamos el tipo de fecha a string (ISO) antes de pasarlo al estado.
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
                        // Usamos la variable 'lastUsed' normalizada (string | null)
                        lastSuccessfulConnection: lastUsed,
                        lastError: statusData.error,
                    };
                }
                return integration;
            })
        );
    }, [facebook, gmail, drive, shopify, notion, instagram, calendar, outlook]); // 🔑 CAMBIO 3b: Dependencia en 'outlook'

    // Helper function to get status CSS class (se mantiene igual)
    const getStatusClass = (status: Integration['status']) => {
        switch (status) {
            case 'connected':
                return styles.connected;
            case 'disconnected':
                return styles.disconnected;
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

        if (window.confirm('Are you sure you want to disconnect this integration?')) {
            try {
                // 🔑 CLAVE: La ruta de desconexión funcionará para Outlook
                await fetch(`/api/integrations/${id}/disconnect?userId=${userId}`, { method: 'DELETE', });
                setSelectedIntegration(null); 
                setShopifyShopDomain(''); // Limpiar el dominio tras desconexión de Shopify
            } catch (error) {
                console.error("Error disconnecting: " + id, error);
            }
            refetch(); // Vuelve a cargar el estado de todas las integraciones
        }
    };

    // Manejador de reconexión
    const handleReconnect = async (id: string) => {
        if (!userId) {
            console.warn("userId not available. Cannot initiate OAuth.");
            alert("User not authenticated. Cannot connect.");
            return;
        }

        try {
            setIsReconnecting(true);

            if (id === 'shopify') {
                // Lógica específica de Shopify (requiere input de dominio)
                if (!shopifyShopDomain) {
                    alert('Please enter the Shopify store domain (e.g., your-store.myshopify.com) before connecting.');
                    setIsReconnecting(false);
                    return;
                }
                window.location.href = `/api/integrations/shopify/connect?userId=${userId}&shop=${shopifyShopDomain}`; 
                return;
            }

            // Lógica específica para Notion (construye la URL manualmente)
            if (id === 'notion') {
                const redirectUri = `${window.location.origin}/api/integrations/notion/callback`
                window.location.href = `https://api.notion.com/v1/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${userId}`.replace(/\s+/g, '');
                return;
            }

            // Lógica para otras integraciones (Gmail, Drive, Calendar, OUTLOOK, etc.) que usan POST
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

    // Handler for testing connection (se mantiene igual)
    const handleTestConnection = async (id: string) => {
        if (!userId) return;

        try {
            let reqData: Record<string, any> = { userId };
            if (id === 'shopify') {
                // Se asume que 'shop' existe en el estado del hook para Shopify si está conectado.
                reqData.shop = (shopify as any).shop || 'default-shop.myshopify.com'; 
            }
            const response = await fetch(`/api/integrations/${id}/test`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(reqData),
            });

            const data = await response.json();
            if (response.ok) {
                alert(`Connection test successful! Connected to: ${data.email || data.shop || id}`);
            } else {
                throw new Error(data.message || 'Connection test failed');
            }
        } catch (error) {
            console.error('Connection test error:', error);
            alert(`Connection test failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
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
                    <h2 className={`${styles.subTitle} ${darkMode ? styles.dark : styles.light}`}>Your Activated Integrations</h2>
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
                                    <span>Last Connected:</span> {formatDate(integration.lastSuccessfulConnection)}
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
                                            onClick={(e) => { e.stopPropagation(); setSelectedIntegration(integration); }} // Muestra la vista detallada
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
                            
                            {/* Información adicional para Shopify */}
                            {selectedIntegration.id === 'shopify' && (shopify as any).shop && (
                                <p className={`${styles.connectionMeta} ${darkMode ? styles.dark : styles.light}`} style={{ marginBottom: '1rem', fontWeight: 'bold' }}>
                                    Shop Connected: {(shopify as any).shop}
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
                            
                            {/* 🔑 NUEVA LÓGICA DE RECONEXIÓN CON INPUT PARA SHOPIFY */}
                            {(selectedIntegration.status === 'disconnected' || selectedIntegration.status === 'error' || selectedIntegration.status === 'pending') && (
                                <>  
                                    {/* El campo de texto solo aparece para Shopify en estado desconectado/error/pending */}
                                    {selectedIntegration.id === 'shopify' && (
                                        <input
                                            type="text"
                                            placeholder="tienda-nueva.myshopify.com"
                                            value={shopifyShopDomain}
                                            onChange={(e) => setShopifyShopDomain(e.target.value)}
                                            // Asume que 'styles.shopifyInput' es un estilo de input adecuado, si no, usa un estilo inline
                                            className={styles.shopifyInput || styles.inputField} 
                                            style={{ marginBottom: '10px', padding: '10px', width: '100%', borderRadius: '5px', border: `1px solid ${darkMode ? '#444' : '#ccc'}` }}
                                        />
                                    )}
                                    <button
                                        className={`${styles.button} ${styles.primary}`}
                                        onClick={() => handleReconnect(selectedIntegration.id)}
                                        disabled={isReconnecting}
                                    >
                                        {isReconnecting ? 'Connecting...' : (selectedIntegration.status === 'pending' ? 'Complete Setup' : 'Reconnect')}
                                    </button>
                                </>
                            )}
                            {/* Botón Disconnect siempre visible cuando está conectado */}
                            {selectedIntegration.status === 'connected' && (
                                <>
                                    <button
                                        className={`${styles.button} ${styles.danger}`}
                                        onClick={() => handleDisconnect(selectedIntegration.id)}
                                    >
                                        Disconnect
                                    </button>
                                </>
                            )}
                            {/* Se mantiene la lógica de acción para el botón de reconexión/completar setup en el if de arriba */}
                        </div>
                    </div>
                )
            )}
        </div>
    );
}