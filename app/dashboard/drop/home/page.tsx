// app/dashboard/drop/home/page.tsx

'use client'; 

import { useLanguage } from '@/context/LanguageContext';
import styles from '@/styles/ProductDatabasePage.module.css';
import { useEffect, useState } from 'react';

// Define la interfaz para tus productos
interface Product {
  id: number;
  name: string;
  price: number | null;
  image_url: string; // La URL original (ej. https://books.toscrape.com/media/...)
  source_url: string;
  ratingStars: number | null;
}

export default function ProductDatabasePage() {
  const { t } = useLanguage();

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchProducts = async () => {
      try {
        setLoading(true);
        const response = await fetch('/api/products');
        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data: Product[] = await response.json();
        setProducts(data);
      } catch (err: any) {
        setError(err.message);
        console.error("Error fetching products:", err);
      } finally {
        setLoading(false);
      }
    };

    fetchProducts();
  }, []);

  const handleScrape = async () => {
    try {
      setLoading(true);
      const response = await fetch('/api/scrape');
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(`HTTP error! status: ${response.status} - ${errorData.message || 'Unknown error'}`);
      }
      const result = await response.json();
      alert(`Scraping exitoso: ${result.count} productos procesados.`);
      
      const updatedResponse = await fetch('/api/products');
      const updatedData: Product[] = await updatedResponse.json();
      setProducts(updatedData);

    } catch (err: any) {
      alert(`Error durante el scraping: ${err.message}`);
      console.error("Error scraping:", err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={styles.container}>
      <h1 className={styles.title}>
        {t('productDatabase.title') || 'Base de Datos de Productos'}
      </h1>

      <p className={styles.introText}>
        {t('productDatabase.introDescription') || 'Esta sección es el punto de partida esencial para cualquier dropshipper que busque identificar productos con potencial.'}
      </p>

      <button onClick={handleScrape} disabled={loading} className={styles.scrapeButton}>
        {loading ? 'Cargando/Scraping...' : 'Iniciar Scraping (DEBUG)'}
      </button>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>
          {t('productDatabase.libraryTitle') || 'Vasta Biblioteca de Productos'}
        </h2>
        <p className={styles.sectionContent}>
          {t('productDatabase.libraryDescription') || 'Ofrece acceso a una vasta biblioteca de millones de productos, lo que permite a los usuarios evaluar oportunidades en diversos nichos y mercados.'}
        </p>

        {loading && <p>Cargando productos...</p>}
        {error && <p className={styles.errorText}>Error: {error}</p>}

        {!loading && products.length === 0 && !error && (
          <p>No hay productos en la base de datos. Inicia un scraping.</p>
        )}

        {!loading && products.length > 0 && (
          <div className={styles.productsGrid}>
            {products.map((product) => {
              // >>>>> CAMBIO CLAVE AQUÍ: Quitar 'http://' o 'https://' <<<<<
              const cleanedImageUrl = product.image_url 
                ? product.image_url.replace(/^https?:\/\//, '') // Elimina 'http://' o 'https://'
                : ''; 
              const proxyImageUrl = `/api/image-proxy/${cleanedImageUrl}`;
              // <<<<< FIN CAMBIO >>>>>

              return (
                <div key={product.id} className={styles.productCard}>
                  <img 
                    src={proxyImageUrl} 
                    alt={product.name} 
                    className={styles.productImage} 
                  />
                  <h3 className={styles.productName}>{product.name}</h3>
                  <p className={styles.productPrice}>
                    {product.price !== null ? `$${product.price.toFixed(2)}` : 'N/A'}
                  </p>
                  {product.ratingStars !== null && (
                    <p className={styles.productRating}>
                      Valoración: {product.ratingStars} estrellas
                    </p>
                  )}
                  <a href={product.source_url} target="_blank" rel="noopener noreferrer" className={styles.productLink}>
                    Ver Fuente
                  </a>
                </div>
              );
            })}
          </div>
        )}
      </div>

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