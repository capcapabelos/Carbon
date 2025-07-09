'use client';

import { useLanguage } from '@/context/LanguageContext'; // Asegúrate de que esta ruta sea correcta
import styles from '@/styles/PortfolioPage.module.css'; // Importa el CSS Module

export default function PortfolioPage() {
  const { t } = useLanguage();

  return (
    <div className={styles.portfolioContainer}>
      {/* Título de la Sección */}
      <h1 className={styles.title}>
        {t('portfolio.title') || 'Tu Portafolio de Productos'}
      </h1>

      {/* Descripción General */}
      <p className={styles.introDescription}>
        {t('portfolio.introDescription') || 'El Portafolio es una característica distintiva diseñada para simplificar la identificación de productos con alto potencial.'}
      </p>

      {/* Sección: Productos Seleccionados Semanalmente */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('portfolio.weeklySelectionTitle') || 'Selección de Expertos Semanal'}
        </h2>
        <p className={styles.sectionContent}>
          {t('portfolio.weeklySelectionDescription') || 'Cada semana, hasta 40 productos seleccionados a mano por nuestros especialistas son añadidos directamente a tu portafolio. Esta función es ideal si dispones de poco tiempo para una investigación exhaustiva, ya que automatiza gran parte del proceso de descubrimiento por ti.'}
        </p>
      </div>

      {/* Sección: Inteligencia Detrás de la Selección */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('portfolio.algorithmTitle') || 'Inteligencia de Última Generación'}
        </h2>
        <p className={styles.sectionContent}>
          {t('portfolio.algorithmDescription') || 'La selección de productos en tu Portafolio no es aleatoria. Se basa en complejos algoritmos de última generación que procesan millones de productos diariamente para detectar tendencias y cambios de popularidad en diversas plataformas y canales de venta.'}
        </p>
      </div>

      {/* Sección: Verificación Humana y Insights */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('portfolio.humanReviewTitle') || 'Revisión Manual y Amplios Insights'}
        </h2>
        <p className={styles.sectionContent}>
          {t('portfolio.humanReviewDescription') || 'Además del análisis algorítmico, cada producto recomendado es revisado manualmente por nuestros especialistas para asegurar que cumple con las características esperadas de un producto con potencial. Cada recomendación viene acompañada de amplios insights que te proporcionan una base sólida para el éxito como dropshipper.'}
        </p>
      </div>

      {/* Sección: Accesibilidad Móvil */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('portfolio.mobileAccessTitle') || 'Acceso Móvil'}
        </h2>
        <p className={styles.sectionContent}>
          {t('portfolio.mobileAccessDescription') || 'La accesibilidad móvil de tu portafolio te permite mantenerte informado sobre nuevas oportunidades de productos incluso sobre la marcha, directamente desde tu dispositivo.'}
        </p>
      </div>
    </div>
  );
}