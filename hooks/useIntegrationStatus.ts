// hooks/useIntegrationStatus.ts

import { useState, useEffect, useCallback } from 'react';

// Define el tipo para el estado de una sola integración
export type IntegrationStatus = {
    connected: 'connected' | 'disconnected' | 'error' | 'pending' | 'loading';
    workspace?: string;
    lastUsed?: Date | null;
    isLoading: boolean;
    error?: string | null;
};

// --- MODIFICACIÓN 1: Actualizar la Interfaz AllIntegrationData (Slack AÑADIDO) ---
interface AllIntegrationData {
    gmail: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    shopify: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    notion: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    facebook: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    drive: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    outlook: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    calendar: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    slack: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string }; // 🆕 AÑADIDO: Slack
}
// ------------------------------------------------------------------


export function useIntegrationStatus(userId: string) {
    // --- MODIFICACIÓN 2: Añadir el estado de 'slack' ---
    const [gmail, setGmail] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [shopify, setShopify] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [notion, setNotion] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [facebook, setFacebook] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [drive, setDrive] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [outlook, setOutlook] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [calendar, setCalendar] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [slack, setSlack] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true }); // 🆕 AÑADIDO

    const [refreshCount, setRefreshCount] = useState(0);

    const refetch = useCallback(() => {
        setRefreshCount(prev => prev + 1);
    }, []);

    useEffect(() => {
        if (!userId) {
            // Si no hay userId, establece todos los estados a 'disconnected'
            setGmail({ connected: 'disconnected', isLoading: false });
            setShopify({ connected: 'disconnected', isLoading: false });
            setNotion({ connected: 'disconnected', isLoading: false });
            setFacebook({ connected: 'disconnected', isLoading: false });
            setDrive({ connected: 'disconnected', isLoading: false });
            setOutlook({ connected: 'disconnected', isLoading: false });
            setCalendar({ connected: 'disconnected', isLoading: false });
            setSlack({ connected: 'disconnected', isLoading: false }); // 🆕 AÑADIDO
            return;
        }

        const fetchAllIntegrationStatuses = async () => {
            // Primero, establece todos los estados a 'loading'
            setGmail(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setShopify(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setNotion(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setFacebook(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setDrive(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setOutlook(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setCalendar(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setSlack(prev => ({ ...prev, connected: 'loading', isLoading: true })); // 🆕 AÑADIDO

            try {
                const res = await fetch(`/api/integrations/status/all?userId=${userId}`);
                if (!res.ok) {
                    throw new Error(`HTTP error! status: ${res.status}`);
                }
                // El tipo `AllIntegrationData` ya incluye 'slack'
                const data: AllIntegrationData = await res.json();

                // --- MODIFICACIÓN 3: Lógica de actualización de estados (Slack AÑADIDO) ---
                setGmail({
                    connected: data.gmail.connected as IntegrationStatus['connected'],
                    lastUsed: data.gmail.lastUsed ? new Date(data.gmail.lastUsed) : null,
                    error: data.gmail.error || null,
                    isLoading: false
                });
                setShopify({
                    connected: data.shopify.connected as IntegrationStatus['connected'],
                    lastUsed: data.shopify.lastUsed ? new Date(data.shopify.lastUsed) : null,
                    error: data.shopify.error || null,
                    isLoading: false
                });
                setNotion({
                    connected: data.notion.connected as IntegrationStatus['connected'],
                    lastUsed: data.notion.lastUsed ? new Date(data.notion.lastUsed) : null,
                    error: data.notion.error || null,
                    isLoading: false
                });
                setFacebook({
                    connected: data.facebook.connected as IntegrationStatus['connected'],
                    lastUsed: data.facebook.lastUsed ? new Date(data.facebook.lastUsed) : null,
                    error: data.facebook.error || null,
                    isLoading: false
                });
                setDrive({
                    connected: data.drive.connected as IntegrationStatus['connected'],
                    lastUsed: data.drive.lastUsed ? new Date(data.drive.lastUsed) : null,
                    error: data.drive.error || null,
                    isLoading: false
                });

                setOutlook({
                    connected: data.outlook.connected as IntegrationStatus['connected'],
                    lastUsed: data.outlook.lastUsed ? new Date(data.outlook.lastUsed) : null,
                    error: data.outlook.error || null,
                    isLoading: false
                });

                setCalendar({
                    connected: data.calendar.connected as IntegrationStatus['connected'],
                    lastUsed: data.calendar.lastUsed ? new Date(data.calendar.lastUsed) : null,
                    error: data.calendar.error || null,
                    isLoading: false
                });

                // 🆕 Actualización para Slack
                setSlack({
                    connected: data.slack.connected as IntegrationStatus['connected'],
                    lastUsed: data.slack.lastUsed ? new Date(data.slack.lastUsed) : null,
                    error: data.slack.error || null,
                    isLoading: false
                });

            } catch (error: any) {
                console.error('Error fetching all integration statuses:', error);

                // Si hay un error, actualiza todos los estados a 'error'
                const errorStatus: IntegrationStatus = { connected: 'error', isLoading: false, error: error.message || 'Error fetching status' };

                setGmail(errorStatus);
                setShopify(errorStatus);
                setNotion(errorStatus);
                setFacebook(errorStatus);
                setDrive(errorStatus);
                setOutlook(errorStatus);
                setCalendar(errorStatus);
                setSlack(errorStatus); // 🆕 AÑADIDO
            }
        };

        fetchAllIntegrationStatuses();
    }, [userId, refreshCount]);

    // --- MODIFICACIÓN 4: Actualizar el return del hook (Slack AÑADIDO) ---
    return { gmail, shopify, notion, facebook, drive, calendar, outlook, slack, refetch };
}