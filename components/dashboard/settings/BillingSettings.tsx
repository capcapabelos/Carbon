'use client'; 
// ⚠️ ASUME: useUser de Clerk para autenticación, useDarkMode para el tema
// Se mantienen las importaciones que no rompen el componente, aunque su lógica interna se elimina.
import { useUser } from '@clerk/nextjs'; 
import { useDarkMode } from '@/context/DarkModeContext';
import { useState, useEffect, useCallback } from 'react';
// Asumo que tienes un archivo CSS/Módulos para los estilos
import styles from '@/components/dashboard/ui/BillingSettings.module.css'; 

// ❌ Se elimina la interfaz PlanData ya que no se usa

export default function BillingSettings() {
    // ❌ Se eliminan todos los estados y hooks relacionados con la lógica de facturación anterior.
    // const { user, isLoaded } = useUser(); 
    // const userId = user?.id; 
    // const { darkMode } = useDarkMode(); 
    // const [currentPlan, setCurrentPlan] = useState<PlanData | null>(null); 
    // const [loading, setLoading] = useState(true);
    // const [error, setError] = useState<string | null>(null);
    // const [buttonLoading, setButtonLoading] = useState(false);
    // const [appUsage] = useState({...});

    // ❌ Se eliminan las funciones fetchCurrentPlan, handlePlanChange y los useEffect.
    
    // --- Renderizado Modificado ---

    // Usamos useDarkMode solo para el classname principal si lo necesitamos, aunque en este estado
    // de "espera de apelación" no es crítico. Se mantiene para evitar errores de lint/context si es necesario.
    const { darkMode } = useDarkMode(); 

    // ❌ Se elimina todo el renderizado condicional de carga y los fallbacks.

    return (
        // 🔑 CONTENEDOR MANTENIDO para estilos base (tema oscuro/claro)
        <div className={styles.container}>
            
            {/* 🔑 TÍTULO MANTENIDO */}
            <h3 className={styles.title}>Ajustes de Facturación</h3>
            
            {/* 🔑 CUERPO SOLICITADO */}
            <p className={styles.description} style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '1.2rem', marginTop: '30px' }}>
                Esperando apelación en Shopify.
            </p>

            {/* ❌ Se elimina todo el contenido de la sección de plan y límites */}

        </div>
    );
}