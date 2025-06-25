// hooks/useIntegrationStatus.ts
import { useState, useEffect, useCallback } from 'react';

// Define el tipo para el estado de una sola integración
export type IntegrationStatus = {
    connected: 'connected' | 'disconnected' | 'error' | 'pending' | 'loading';
    workspace?: string;
    lastUsed?: Date | null;
    isLoading: boolean;
    error?: string | null; // <--- CAMBIO AQUÍ: Añadir '| null'
};

// Interfaz para la respuesta esperada del nuevo endpoint /api/integrations/status/all
// Las claves deben coincidir con tus 'id' de integración
interface AllIntegrationData {
    gmail: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    shopify: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    notion: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    facebook: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    drive: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    instagram: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    linkedin: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    calendar: { connected: string; lastUsed: string | null; expiresAt: string | null; error?: string };
    // ¡IMPORTANTE! Si tienes más integraciones, añádelas aquí para TypeScript
}


export function useIntegrationStatus(userId: string) {
    // Mantener los useState individuales como los tienes actualmente
    const [gmail, setGmail] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [shopify, setShopify] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [notion, setNotion] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [facebook, setFacebook] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [drive, setDrive] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [instagram, setInstagram] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [linkedin, setLinkedin] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });
    const [calendar, setCalendar] = useState<IntegrationStatus>({ connected: 'pending', isLoading: true });

    const [refreshCount, setRefreshCount] = useState(0); // Para forzar el refresco

    const refetch = useCallback(() => {
        setRefreshCount(prev => prev + 1); // Incrementa para disparar el useEffect
    }, []);

    useEffect(() => {
        if (!userId) {
            // Si no hay userId, establece todos los estados a 'disconnected' y no 'isLoading'
            setGmail({ connected: 'disconnected', isLoading: false });
            setShopify({ connected: 'disconnected', isLoading: false });
            setNotion({ connected: 'disconnected', isLoading: false });
            setFacebook({ connected: 'disconnected', isLoading: false });
            setDrive({ connected: 'disconnected', isLoading: false });
            setInstagram({ connected: 'disconnected', isLoading: false });
            setLinkedin({ connected: 'disconnected', isLoading: false });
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
            setLinkedin(prev => ({ ...prev, connected: 'loading', isLoading: true }));
            setCalendar(prev => ({ ...prev, connected: 'loading', isLoading: true }));

            try {
                // Realiza una única petición al nuevo endpoint consolidado
                const res = await fetch(`/api/integrations/status/all?userId=${userId}`);
                if (!res.ok) {
                    throw new Error(`HTTP error! status: ${res.status}`);
                }
                const data: AllIntegrationData = await res.json(); // La respuesta esperada del backend

                // Actualiza cada estado individualmente con los datos de la respuesta consolidada
                // Se asume que 'data' siempre contendrá claves para todas las integraciones en 'AllIntegrationData'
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
                setLinkedin({
                    connected: data.linkedin.connected as IntegrationStatus['connected'],
                    lastUsed: data.linkedin.lastUsed ? new Date(data.linkedin.lastUsed) : null,
                    error: data.linkedin.error || null,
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
                setGmail(prev => ({ ...prev, connected: 'error', isLoading: false, error: error.message || 'Error fetching status' }));
                setShopify(prev => ({ ...prev, connected: 'error', isLoading: false, error: error.message || 'Error fetching status' }));
                setNotion(prev => ({ ...prev, connected: 'error', isLoading: false, error: error.message || 'Error fetching status' }));
                setFacebook(prev => ({ ...prev, connected: 'error', isLoading: false, error: error.message || 'Error fetching status' }));
                setDrive(prev => ({ ...prev, connected: 'error', isLoading: false, error: error.message || 'Error fetching status' }));
                setInstagram(prev => ({ ...prev, connected: 'error', isLoading: false, error: error.message || 'Error fetching status' }));
                setLinkedin(prev => ({ ...prev, connected: 'error', isLoading: false, error: error.message || 'Error fetching status' }));
                setCalendar(prev => ({ ...prev, connected: 'error', isLoading: false, error: error.message || 'Error fetching status' }));
            }
        };

        fetchAllIntegrationStatuses();
    }, [userId, refreshCount]); // Las dependencias son userId y refreshCount

    // Devuelve los estados individuales y la función de refetch
    return { gmail, shopify, notion, facebook, drive, instagram, calendar, linkedin, refetch };
}