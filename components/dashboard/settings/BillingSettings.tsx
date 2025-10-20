'use client';
// ⚠️ ASUME: useUser de Clerk para autenticación, useDarkMode para el tema
import { useUser } from '@clerk/nextjs'; 
import { useDarkMode } from '@/context/DarkModeContext';
import { useState, useEffect, useCallback } from 'react';
import styles from '@/components/dashboard/ui/BillingSettings.module.css'; 

// Definición de tipos para el plan
interface PlanData {
    id?: string;
    name: string;
    cost: string;
    features: string[];
    isTest: boolean;
}

export default function BillingSettings() {
    // 🔑 CLAVE: Obtener el ID del usuario autenticado (necesario para buscar el token en Supabase)
    const { user, isLoaded } = useUser();
    const userId = user?.id; 
    
    const { darkMode } = useDarkMode();
    
    // Estado para la información del plan
    const [currentPlan, setCurrentPlan] = useState<PlanData | null>(null); 
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [buttonLoading, setButtonLoading] = useState(false);
    
    // Uso interno de la aplicación (Métricas de tu DB, PERMITIDO por Shopify)
    const [appUsage] = useState({
        aiTokens: { used: 150000, limit: 'Unlimited' },
        activeAssistants: { used: 7, limit: 10 },
    });

    // Función para obtener el plan actual desde el backend
    const fetchCurrentPlan = useCallback(async () => {
        // Detener si Clerk no ha cargado o el userId no está disponible
        if (!isLoaded || !userId) {
            setLoading(false);
            return; 
        }

        setLoading(true);
        setError(null);
        try {
            // 🔑 Llamada al backend con el userId
            const response = await fetch(`/api/shopify/billing/get-plan?userId=${userId}`);
            
            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || 'Error desconocido al verificar el plan.');
            }

            const data = await response.json();
            
            // Asigna el plan real o el fallback 'Basic/Trial'
            setCurrentPlan(data.planData); 

        } catch (err: any) {
            console.error('Error fetching plan:', err);
            setError(err.message.includes('unauthorized') 
                     ? 'Tienda Shopify no conectada o autorización inválida. Reinstale la app.' 
                     : err.message || 'No se pudo cargar la información del plan.'
            );
            setCurrentPlan(null);
        } finally {
            setLoading(false);
        }
    }, [userId, isLoaded]); 

    useEffect(() => {
        fetchCurrentPlan();
    }, [fetchCurrentPlan]);

    // Función para iniciar el flujo de cambio de plan/suscripción
    const handlePlanChange = async () => {
        if (!userId) {
            alert('Error: User ID no disponible para iniciar el pago.');
            return;
        }
        
        setButtonLoading(true);
        
        // 💡 Ajusta estos valores al plan que deseas que el usuario compre
        const planToSubscribe = 'Premium Plan'; 
        const priceToSubscribe = 49.99; 

        try {
            // 🔑 Llamada a la mutación de suscripción con el userId
            const response = await fetch('/api/shopify/billing/create-subscription', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    userId: userId, 
                    planName: planToSubscribe, 
                    planPrice: priceToSubscribe, 
                }),
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || 'Error de servidor al iniciar cobro.');
            }

            const data = await response.json();
            const confirmationUrl = data.confirmationUrl;

            // **PASO CRÍTICO: Redirección Obligatoria a Shopify**
            if (confirmationUrl) {
                // Redirecciona al checkout oficial de Shopify
                window.location.href = confirmationUrl; 
            } else {
                alert('Error: No se recibió la URL de confirmación de Shopify.');
            }

        } catch (error: any) {
            console.error('Error al cambiar de plan:', error);
            alert(`Hubo un problema: ${error.message}. Revisa la consola.`);
            setButtonLoading(false);
        }
    };

    // --- Renderizado ---
    
    if (!isLoaded || loading) {
        return (
            <div className={styles.container}>
                <p className={styles.description}>Cargando información de Shopify... Por favor, espera.</p>
            </div>
        );
    }

    // Fallback si no hay plan activo (o aún está cargando)
    const activePlan: PlanData = currentPlan || { 
        name: 'Basic/Trial', 
        cost: 'Gratuito', 
        features: ['10,000 AI tokens', '1 active assistant', 'Basic support'],
        isTest: false,
    };
    
    const buttonText = (activePlan.name !== 'Basic/Trial' && activePlan.name !== 'Free Trial') ? 
        `Gestionar Suscripción` : 
        'Activar Plan Premium';

    return (
        <div className={styles.container}>
            <h3 className={styles.title}>Ajustes de Facturación (Shopify Billing)</h3>
            <p className={styles.description}>
                Gestiona tu plan y revisa tu estado de uso. La facturación, pagos y facturas son 
                administrados exclusivamente por **Shopify**.
            </p>

            {/* Tu Plan Actual (Muestra datos reales de Shopify) */}
            <div className={styles.section}>
                <h4 className={styles.subTitle}>Tu Plan Actual</h4>
                
                {error && <p className={styles.errorText}>**Error:** {error}</p>}

                <p className={styles.text}>Plan Activo: <strong>{activePlan.name}</strong></p>
                <p className={styles.text}>Coste: **{activePlan.cost}**</p>
                <p className={styles.text}>Características Principales: {activePlan.features.join(', ')}</p>
                {activePlan.isTest && <p className={styles.warningText}>**Modo de Prueba (Test):** Esta suscripción es de prueba y no genera cargos.</p>}
                
                <div style={{ marginTop: '1rem' }}>
                    <p className={styles.text}><strong>Límites y Consumo del Servicio:</strong></p>
                    <p className={styles.text}>Tokens de IA Usados: {appUsage.aiTokens.used} {appUsage.aiTokens.limit !== 'Unlimited' && `de ${appUsage.aiTokens.limit}`}</p>
                    <p className={styles.text}>Asistentes Activos: {appUsage.activeAssistants.used} de {appUsage.activeAssistants.limit}</p>
                    <div className={styles.usageGraphPlaceholder}>
                        <span className={styles.text}>[Gráficos de Uso]</span>
                    </div>
                </div>
                
                <button 
                    className={`${styles.button} ${styles.primary}`} 
                    style={{ marginTop: '1.5rem' }}
                    onClick={handlePlanChange}
                    disabled={buttonLoading}
                >
                    {buttonLoading ? 'Redirigiendo...' : buttonText}
                </button>
            </div>

            {/* 🛑 Sección que instruye al usuario sobre pagos (OBLIGATORIO) */}
            <div className={`${styles.section} ${styles.infoSection}`}>
                <h4 className={styles.subTitle}>Información de Pago y Facturación</h4>
                <p className={styles.text}>
                    Para **actualizar tu método de pago**, **cambiar tu dirección de facturación** o **descargar facturas/recibos**, 
                    por favor accede a la sección de **Facturación** en tu **Panel de Administración de Shopify**.
                </p>
            </div>

        </div>
    );
}