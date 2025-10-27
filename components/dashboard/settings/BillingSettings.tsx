'use client'; 
// ⚠️ ASUME: useUser de Clerk para autenticación, useDarkMode para el tema

import { useUser } from '@clerk/nextjs'; 
import { useDarkMode } from '@/context/DarkModeContext';
import { useState, useEffect, useCallback } from 'react';
// Asumo que tienes un archivo CSS/Módulos para los estilos
import styles from '@/components/dashboard/ui/BillingSettings.module.css'; 
// ❌ Se elimina la URL externa ya que no se usa el botón.
// const EXTERNAL_BILLING_URL = 'https://app.tudominio.com/billing'; 

export default function BillingSettings() {
    // Hooks de contexto/autenticación mantenidos, pero no usados en el renderizado
    const { user, isLoaded } = useUser(); 
    const { darkMode } = useDarkMode(); 

    // --- Renderizado Modificado ---

    // La clase para el contenedor podría depender de darkMode
    const containerClass = darkMode ? `${styles.container} ${styles.darkMode}` : styles.container;
    
    // ❌ Se elimina la función handleManageBilling

    return (
        // 🔑 CONTENEDOR
        <div className={containerClass}>
            
            {/* 🔑 TÍTULO */}
            <h3 className={styles.title}>Ajustes de Facturación</h3>
            
            <div className={styles.card}>
                <div className={styles.planHeader}>
                    <span className={styles.currentPlanTitle}>Tu Plan en Shopify:</span>
                    <h4 className={styles.planName}>Plan Conector (Gratuito)</h4>
                </div>

                <div className={styles.planDetails}>
                    <p className={styles.detailItem}>
                        <span className={styles.detailLabel}>Costo en Shopify Billing:</span>
                        <span className={styles.detailValue}>$0.00 / mes</span>
                    </p>
                    <p className={styles.detailDescription}>
                        Esta aplicación funciona como un **conector gratuito** para sincronizar tu tienda con nuestra plataforma de servicio principal.
                    </p>
                </div>

                <div className={styles.divider} />
                
                {/* 🔑 CUERPO SOLICITADO: Facturación Externa (Solo texto, sin botón) */}
                <h4 className={styles.externalBillingTitle}>
                    Gestión de Suscripción Principal
                </h4>
                <p className={styles.externalBillingDescription}>
                    Esperando apelacion en Shopify
                </p>
                
                {/* ❌ Se elimina el botón de redirección */}

            </div>
        </div>
    );
}

// ⚠️ Recordatorio: Los estilos en BillingSettings.module.css deben definir:
// .container, .darkMode, .title, .card, .planHeader, .currentPlanTitle, 
// .planName, .planDetails, .detailItem, .detailLabel, .detailValue, 
// .detailDescription, .divider, .externalBillingTitle, .externalBillingDescription.