'use client';

import { useState, useEffect, useMemo } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import styles from '@/components/dashboard/ui/ConnectionsSettings.module.css';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import { IntegrationStatus } from '@/hooks/useIntegrationStatus';
import { toast } from 'sonner';

/**
 * COMPONENTE DE CONFIGURACIÓN DE CONEXIONES
 * Gestiona la visibilidad y estado de todas las integraciones de la startup.
 * Rutas actualizadas a la estructura: /api/integrations/[id]/connect y /api/integrations/[id]/disconnect
 */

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

    // Hook unificado que ahora maneja el objeto 'microsoft' en lugar de 'outlook'
    const { gmail, shopify, facebook, notion, drive, microsoft, calendar, slack, refetch } = useIntegrationStatus(userId ?? '');

    const [isReconnecting, setIsReconnecting] = useState(false);
    const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null);
    
    const SHOPIFY_SHOP_URL = 'prueba-storely.myshopify.com';

    // Memorización de las tarjetas de integración
    const initialIntegrations: Integration[] = useMemo(() => ([
        { id: 'slack', name: 'Slack', description: 'Sincronización de mensajes y notificaciones en tiempo real.', logo: '/logos/slack.png', status: slack.connected, lastSuccessfulConnection: '2025-06-05T11:00:00Z', lastError: slack.error },
        { id: 'shopify', name: 'Shopify', description: 'Gestión de pedidos e inventario de tu tienda online.', logo: '/logos/shopify-white.png', status: shopify.connected, lastSuccessfulConnection: '2025-06-04T10:30:00Z', lastError: shopify.error },
        // Mapeo unificado de Microsoft (Teams + Outlook + Calendar)
        { id: 'microsoft', name: 'Microsoft 365', description: 'Automatización total de Teams, Outlook, Calendario y Tareas.', logo: '/logos/microsoft.png', status: microsoft.connected, lastSuccessfulConnection: microsoft.connected === 'connected' ? new Date().toISOString() : null, lastError: microsoft.error },
        { id: 'calendar', name: 'Google Calendar', description: 'Sincronización de eventos y disponibilidad de Google.', logo: '/logos/calendar.png', status: calendar.connected, lastSuccessfulConnection: '2025-05-20T14:00:00Z', lastError: calendar.error },
        { id: 'meta', name: 'Meta', description: 'Conexión con Facebook Ads e Instagram Business.', logo: '/logos/meta.png', status: facebook.connected, lastSuccessfulConnection: '2025-06-03T09:15:00Z', lastError: facebook.error },
        { id: 'gmail', name: 'Gmail', description: 'Monitorización y envío de correos mediante IA.', logo: '/logos/gmail.png', status: gmail.connected, lastSuccessfulConnection: gmail.connected === 'connected' ? new Date().toISOString() : null, lastError: gmail.error },
        { id: 'drive', name: 'Google Drive', description: 'Gestión de documentos y archivos en la nube.', logo: '/logos/drive.png', status: drive.connected, lastSuccessfulConnection: '2025-06-02T13:00:00Z', lastError: drive.error },
        { id: 'notion', name: 'Notion', description: 'Sincronización de bases de datos y páginas de Notion.', logo: '/logos/notion.png', status: notion.connected, lastSuccessfulConnection: '2025-05-15T09:00:00Z', lastError: notion.error },
    ]), [shopify, microsoft, calendar, facebook, gmail, drive, notion, slack]); 

    const [integrations, setIntegrations] = useState<Integration[]>(initialIntegrations);

    // Actualización del estado visual cuando cambian los datos del hook
    useEffect(() => {
        setIntegrations(prevIntegrations => {
            const hookDataMap = new Map<string, any>([
                ['gmail', gmail], ['drive', drive], ['notion', notion], ['shopify', shopify],
                ['meta', facebook], ['calendar', calendar], ['microsoft', microsoft], ['slack', slack], 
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
    }, [facebook, gmail, drive, shopify, notion, calendar, microsoft, slack]); 

    // --- MANEJO DE DESCONEXIÓN ---
    const handleDisconnect = (id: string) => {
        if (!userId) return;

        toast(`Desconectar ${id}`, {
            description: `¿Estás seguro de que quieres eliminar esta conexión? Se perderán las automatizaciones activas.`,
            action: {
                label: 'Confirmar',
                onClick: async () => {
                    const disconnectPromise = async () => {
                        // Llama a /api/integrations/microsoft/disconnect para el caso de Microsoft
                        const response = await fetch(`/api/integrations/${id}/disconnect?userId=${userId}`, { 
                            method: 'DELETE' 
                        });
                        if (!response.ok) throw new Error(`Error HTTP: ${response.status} al desconectar.`);
                        await refetch();
                        setSelectedIntegration(null);
                        return id;
                    };

                    toast.promise(disconnectPromise(), {
                        loading: `Cerrando conexión con ${id}...`,
                        success: (name) => `${name} desconectado con éxito.`,
                        error: (err) => `Error: ${err.message}`,
                    });
                },
            },
            cancel: { label: 'Cancelar', onClick: () => toast.dismiss() },
        });
    };

    // --- MANEJO DE RECONEXIÓN (CONNECT) ---
    const handleReconnect = async (id: string) => {
        if (!userId) {
            toast.error("Debes estar autenticado.");
            return;
        }

        setIsReconnecting(true);
        try {
            // Lógica especial para Shopify por parámetros de URL
            if (id === 'shopify') {
                window.location.href = `/api/integrations/shopify/connect?userId=${userId}&shop=${SHOPIFY_SHOP_URL}`;
                return;
            }

            // Lógica unificada para Microsoft y el resto que usan POST
            // Ahora apunta correctamente a la subcarpeta /connect (Ej: /api/integrations/microsoft/connect)
            const response = await fetch(`/api/integrations/${id}/connect`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId }),
            });

            if (!response.ok) throw new Error(`Endpoint /api/integrations/${id}/connect no encontrado (404).`);

            const { authUrl } = await response.json();
            toast.success(`Redirigiendo a la validación de ${id}...`);
            window.location.href = authUrl;

        } catch (error) {
            console.error("Connection Error:", error);
            toast.error(error instanceof Error ? error.message : "Error al intentar conectar.");
            setIsReconnecting(false);
        }
    };

    // Helpers de Renderizado
    const getStatusClass = (status: Integration['status']) => {
        switch (status) {
            case 'connected': return styles.connected;
            case 'disconnected': case 'error': case 'pending': return styles.attention;
            default: return '';
        }
    };

    const getStatusText = (status: Integration['status']) => {
        switch (status) {
            case 'connected': return 'Conectado';
            case 'disconnected': return 'Desconectado';
            case 'error': return 'Error';
            case 'pending': return 'Pendiente';
            case 'loading': return 'Cargando...';
            default: return 'Estado Desconocido';
        }
    };

    return (
        <div className={`${styles.container} ${darkMode ? styles.dark : styles.light}`}>
            <h1 className={styles.title}>Conexiones del Sistema</h1>
            <p className={styles.description}>
                Gestiona tus tokens de acceso y permisos de API para habilitar la automatización empresarial.
            </p>

            <hr className={styles.horizontalRule} />

            {!selectedIntegration ? (
                <div className={styles.section}>
                    <h2 className={styles.subTitle}>Tus Integraciones Activas</h2>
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
                                <p className={styles.connectionMeta}>
                                    {integration.description}
                                </p>
                                <div className={styles.cardActions}>
                                    {integration.status === 'connected' ? (
                                        <button className={`${styles.button} ${styles.danger}`} onClick={(e) => { e.stopPropagation(); handleDisconnect(integration.id); }}>
                                            Desconectar
                                        </button>
                                    ) : (
                                        <button className={`${styles.button} ${styles.primary}`} onClick={(e) => { e.stopPropagation(); setSelectedIntegration(integration); }}>
                                            {integration.status === 'pending' ? 'Configurar' : 'Reconectar'}
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            ) : (
                <div className={styles.section}>
                    <button className={`${styles.button} ${styles.secondary}`} onClick={() => setSelectedIntegration(null)} style={{ marginBottom: '1.5rem' }}>
                        ← Volver a la lista
                    </button>
                    <div className={styles.connectionHeader}>
                        <Image src={selectedIntegration.logo} alt={selectedIntegration.name} width={64} height={64} className={styles.connectionLogo} />
                        <h2 className={styles.subTitle}>{selectedIntegration.name}</h2>
                    </div>
                    
                    <div className={styles.connectionStatus} style={{ margin: '1.5rem 0' }}>
                        <span className={`${styles.statusIndicator} ${getStatusClass(selectedIntegration.status)}`}></span>
                        <span className={`${styles.statusText}`}>Estado actual: <strong>{getStatusText(selectedIntegration.status)}</strong></span>
                    </div>

                    <div className={styles.cardActions} style={{ borderTop: 'none' }}>
                        {selectedIntegration.status === 'connected' ? (
                            <button className={`${styles.button} ${styles.danger}`} onClick={() => handleDisconnect(selectedIntegration.id)}>
                                Desconectar ahora
                            </button>
                        ) : (
                            <button className={`${styles.button} ${styles.primary}`} onClick={() => handleReconnect(selectedIntegration.id)} disabled={isReconnecting}>
                                {isReconnecting ? 'Conectando...' : 'Establecer Conexión'}
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}