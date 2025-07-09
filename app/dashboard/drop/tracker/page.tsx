'use client';

import { useLanguage } from '@/context/LanguageContext'; // Asegúrate de que esta ruta sea correcta
import styles from '@/styles/SalesTrackerPage.module.css'; // Importa el CSS Module

export default function SalesTrackerPage() {
  const { t } = useLanguage();

  return (
    <div className={styles.container}>
      {/* Título Principal */}
      <h1 className={styles.title}>
        {t('salesTracker.title') || 'Rastreador de Ventas'}
      </h1>

      {/* Descripción Introductoria */}
      <p className={styles.introText}>
        {t('salesTracker.introDescription') || 'El Rastreador de Ventas es una herramienta dinámica que permite el monitoreo en tiempo real del rendimiento de ventas de múltiples tiendas.'}
      </p>

      {/* Sección: Monitoreo de Tiendas y Productos */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('salesTracker.monitoringTitle') || 'Monitoreo Detallado de Tiendas y Productos'}
        </h2>
        <p className={styles.sectionContent}>
          {t('salesTracker.monitoringDescription') || 'Los usuarios tienen la capacidad de añadir tiendas y productos de Shopify para rastrear su rendimiento a lo largo del tiempo, obteniendo una visión clara de la evolución de sus ventas.'}
        </p>
      </div>

      {/* Sección: Detección de Oportunidades y Tendencias */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('salesTracker.opportunityTitle') || 'Detección de Oportunidades y Tendencias Emergentes'}
        </h2>
        <p className={styles.sectionContent}>
          {t('salesTracker.opportunityDescription') || (
            <>
              Esta función es vital para monitorear ventas y <span className={styles.highlight}>detectar la próxima gran oportunidad antes que otros</span>. Facilita el seguimiento continuo de la competencia y la identificación de tendencias emergentes en el mercado.
            </>
          )}
        </p>
      </div>
    </div>
  );
}