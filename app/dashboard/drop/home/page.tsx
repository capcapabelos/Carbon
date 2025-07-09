'use client';

import { useLanguage } from '@/context/LanguageContext'; // Asegúrate de que esta ruta sea correcta
import styles from '@/styles/ProductDatabasePage.module.css'; // Importa el CSS Module

export default function ProductDatabasePage() {
  const { t } = useLanguage();

  return (
    <div className={styles.container}>
      {/* Título Principal */}
      <h1 className={styles.title}>
        {t('productDatabase.title') || 'Base de Datos de Productos'}
      </h1>

      {/* Descripción Introductoria */}
      <p className={styles.introText}>
        {t('productDatabase.introDescription') || 'Esta sección es el punto de partida esencial para cualquier dropshipper que busque identificar productos con potencial.'}
      </p>

      {/* Sección: Vasta Biblioteca de Productos */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('productDatabase.libraryTitle') || 'Vasta Biblioteca de Productos'}
        </h2>
        <p className={styles.sectionContent}>
          {t('productDatabase.libraryDescription') || 'Ofrece acceso a una vasta biblioteca de millones de productos, lo que permite a los usuarios evaluar oportunidades en diversos nichos y mercados.'}
        </p>
      </div>

      {/* Sección: Ingresos en Tiempo Real y Transparencia */}
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('productDatabase.revenueTitle') || 'Ingresos en Tiempo Real y Transparencia'}
        </h2>
        <p className={styles.sectionContent}>
          {t('productDatabase.revenueDescription') || (
            <>
              Una de sus funcionalidades más valiosas es la capacidad de ver qué productos vende una tienda y cuántos ingresos están generando <span className={styles.highlight}>en tiempo real</span>. Esta transparencia en los datos de ingresos es crucial para validar la demanda y el potencial de un producto antes de invertir tiempo y recursos.
            </>
          )}
        </p>
      </div>
    </div>
  );
}