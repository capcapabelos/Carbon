'use client';

import { useLanguage } from '@/context/LanguageContext'; // Asegúrate de que esta ruta sea correcta
import styles from '@/styles/CompetitorResearchPage.module.css'; // Importa el CSS Module

export default function CompetitorResearchPage() {
  const { t } = useLanguage();

  return (
    <div className={styles.container}>
      {/* Título Principal */}
      <h1 className={styles.title}>
        {t('competitorResearch.title') || 'Investigación de Competidores'}
      </h1>

      {/* Descripción Introductoria */}
      <p className={styles.introText}>
        {t('competitorResearch.introDescription') || 'Esta herramienta es fundamental para entender el panorama competitivo. Ayuda a encontrar y monitorear tiendas para obtener insights valiosos sobre sus estrategias operativas y de marketing.'}
      </p>

      {/* Sección: Búsquedas Específicas y Descubrimiento */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('competitorResearch.specificSearchesTitle') || 'Búsquedas Específicas y Descubrimiento de Tiendas'}
        </h2>
        <p className={styles.sectionContent}>
          {t('competitorResearch.specificSearchesDescription') || 'Permite realizar búsquedas muy específicas en millones de listados de productos para descubrir qué tiendas venden los productos que se están investigando. Así, puedes identificar rápidamente a tus principales competidores.'}
        </p>
      </div>

      {/* Sección: Estrategias, Precios y Aplicaciones */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('competitorResearch.strategiesAppsTitle') || 'Análisis de Estrategias, Precios y Aplicaciones'}
        </h2>
        <p className={styles.sectionContent}>
          {t('competitorResearch.strategiesAppsDescription') || (
            <>
              Los usuarios pueden aprender sobre las estrategias de los competidores, incluyendo sus productos más vendidos, precios y tácticas de marketing. Un aspecto particularmente útil es la capacidad de <span className={styles.highlight}>identificar las aplicaciones que utilizan los competidores</span>, lo que puede revelar herramientas o estrategias de optimización de tiendas clave.
            </>
          )}
        </p>
      </div>

      {/* Sección: Mantenerse a la Vanguardia */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('competitorResearch.stayAheadTitle') || 'Mantén tu Negocio a la Vanguardia'}
        </h2>
        <p className={styles.sectionContent}>
          {t('competitorResearch.stayAheadDescription') || 'El objetivo principal de esta herramienta es ayudarte a mantener tu negocio millas por delante de otros vendedores. Al observar de cerca el rendimiento de ventas de la competencia y detectar cambios en el mercado antes que otros, puedes ajustar proactivamente tus propias estrategias para mantener una ventaja competitiva duradera.'}
        </p>
      </div>
    </div>
  );
}