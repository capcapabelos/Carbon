import { useState, useEffect, useCallback } from 'react';

type IntegrationStatus = {
    connected: 'connected' | 'disconnected' | 'error' | 'pending';
    workspace?: string;
    lastUsed?: Date | null;
    isLoading: boolean;
    error?: string;
};


export function useIntegrationStatus(userId: string) {
    const [gmail, setGmail] = useState<IntegrationStatus>({ connected: 'disconnected', isLoading: true });
    const [shopify, setShopify] = useState<IntegrationStatus>({ connected: 'disconnected', isLoading: true });
    const [notion, setNotion] = useState<IntegrationStatus>({ connected: 'disconnected', isLoading: true });
    const [facebook, setFacebook] = useState<IntegrationStatus>({ connected: 'disconnected', isLoading: true });
    const [drive, setDrive] = useState<IntegrationStatus>({ connected: 'disconnected', isLoading: true });
    const [instagram, setInstagram] = useState<IntegrationStatus>({ connected: 'disconnected', isLoading: true });
    const [linkedin, setLinkedin] = useState<IntegrationStatus>({ connected: 'disconnected', isLoading: true });
    const [calendar, setCalendar] = useState<IntegrationStatus>({ connected: 'disconnected', isLoading: true });


    const [refreshCount, setRefreshCount] = useState(0); // Add refresh trigger

    const refetch = useCallback(() => {
        setRefreshCount(prev => prev + 1); // Increment to trigger useEffect
    }, []);

    useEffect(() => {
        if (!userId) return;

        const fetchStatus = async (service: string) => {
            try {
                const res = await fetch(`/api/integrations/${service}/status?userId=${userId}`);
                const data = await res.json();
                console.log(data)
                return {
                    connected: data.connected,
                    workspace: data.workspace || '',
                    lastUsed: data.lastUsed ? new Date(data.lastUsed) : null,
                    error: data.error,
                    isLoading: false
                };
            } catch (error) {
                console.error(`Error fetching ${service} status:`, error);
                return {
                    connected: 'error',
                    workspace: '',
                    lastUsed: null,
                    isLoading: false,
                    error: 'Unable to Connect'
                };
            }
        };

        const checkAllStatuses = async () => {
            const results = await Promise.all([
                fetchStatus('gmail').then(setGmail),
                fetchStatus('shopify').then(setShopify),
                fetchStatus('notion').then(setNotion),
                fetchStatus('facebook').then(setFacebook),
                fetchStatus('drive').then(setDrive),
                fetchStatus('linkedin').then(setLinkedin),
                fetchStatus('calendar').then(setCalendar),
                fetchStatus('instagram').then(setInstagram)
            ]);
        };

        checkAllStatuses();
    }, [userId, refreshCount]);

    return { gmail, shopify, notion, facebook, drive, instagram, calendar, linkedin, refetch };
}