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

// --- MODIFICACIÓN 1: Actualizar la Interfaz AllIntegrationData ---
interface AllIntegrationData {
    gmail: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    shopify: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    notion: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    facebook: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    drive: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    instagram: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    outlook: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string }; // ¡NUEVO!
    calendar: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
}
// ------------------------------------------------------------------


export function useIntegrationStatus(userId: string) {
    // --- MODIFICACIÓN 2: Reemplazar el estado de 'linkedin' por 'outlook' ---
    const [gmail, setGmail] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [shopify, setShopify] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [notion, setNotion] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [facebook, setFacebook] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [drive, setDrive] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [instagram, setInstagram] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [outlook, setOutlook] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true }); // ¡NUEVO ESTADO!
    const [calendar, setCalendar] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    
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
            setInstagram({ connected: 'disconnected', isLoading: false });
            setOutlook({ connected: 'disconnected', isLoading: false }); // ¡Actualización!
            setCalendar({ connected: 'disconnected', isLoading: false });
            return;
        }

        const fetchAllIntegrationStatuses = async () => {
            // Primero, establece todos los estados a 'loading'
            setGmail(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setShopify(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setNotion(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setFacebook(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setDrive(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setInstagram(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setOutlook(prev => ({ ...prev, connected: 'loading', isLoading: true })); // ¡Actualización!
            setCalendar(prev => ({ ...prev, connected: 'loading', isLoading: true }));

            try {
                const res = await fetch(`/api/integrations/status/all?userId=${userId}`);
                if (!res.ok) {
                    throw new Error(`HTTP error! status: ${res.status}`);
                }
                const data: AllIntegrationData = await res.json();

                // --- MODIFICACIÓN 3: Lógica de actualización de estados ---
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
                setInstagram({
                    connected: data.instagram.connected as IntegrationStatus['connected'],
                    lastUsed: data.instagram.lastUsed ? new Date(data.instagram.lastUsed) : null,
                    error: data.instagram.error || null,
                    isLoading: false
                });
                
                // Actualización para Outlook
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

            } catch (error: any) {
                console.error('Error fetching all integration statuses:', error);
                
                // Si hay un error, actualiza todos los estados a 'error'
                const errorStatus: IntegrationStatus = { connected: 'error', isLoading: false, error: error.message || 'Error fetching status' };
                
                setGmail(errorStatus);
                setShopify(errorStatus);
                setNotion(errorStatus);
                setFacebook(errorStatus);
                setDrive(errorStatus);
                setInstagram(errorStatus);
                setOutlook(errorStatus); // ¡Actualización!
                setCalendar(errorStatus);
            }
        };

        fetchAllIntegrationStatuses();
    }, [userId, refreshCount]);

    // --- MODIFICACIÓN 4: Actualizar el return del hook ---
    return { gmail, shopify, notion, facebook, drive, instagram, calendar, outlook, refetch };
}