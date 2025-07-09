// app/dashboard/drop/home/page.tsx

'use client';

import { useLanguage } from '@/context/LanguageContext';
import styles from '@/styles/ProductDatabasePage.module.css'; // Asegúrate de que esta ruta sea correcta
import { useEffect, useState } from 'react'; // Importa useState y useEffect

// Define la interfaz para tus productos
interface Product {
  id: number;
  name: string;
  price: number | null; // El precio ahora puede ser un número o null
  image_url: string;
  source_url: string;
}

export default function ProductDatabasePage() {
  const { t } = useLanguage();

  // Declaraciones de estado para productos, carga y errores
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // useEffect para cargar los productos cuando el componente se monta
  useEffect(() => {
    const fetchProducts = async () => {
      try {
        setLoading(true); // Indica que la carga está en progreso
        const response = await fetch('/api/products'); // Llama a tu API Route para obtener productos
        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data: Product[] = await response.json();
        setProducts(data); // Actualiza el estado con los productos obtenidos
      } catch (err: any) {
        setError(err.message); // Captura y muestra cualquier error
        console.error("Error fetching products:", err);
      } finally {
        setLoading(false); // La carga ha terminado, con o sin error
      }
    };

    fetchProducts();
  }, []); // El array vacío asegura que se ejecuta solo una vez al montar

  // Función para activar el scraping
  const handleScrape = async () => {
    try {
      setLoading(true); // Indica que el scraping está en progreso
      const response = await fetch('/api/scrape'); // Llama a tu API Route de scraping
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(`HTTP error! status: ${response.status} - ${errorData.message || 'Unknown error'}`);
      }
      const result = await response.json();
      alert(`Scraping exitoso: ${result.count} productos procesados.`);
      
      // Vuelve a cargar los productos después de un scraping exitoso para actualizar la lista
      const updatedResponse = await fetch('/api/products');
      const updatedData: Product[] = await updatedResponse.json();
      setProducts(updatedData);

    } catch (err: any) {
      alert(`Error durante el scraping: ${err.message}`);
      console.error("Error scraping:", err);
      setError(err.message); // También actualiza el estado de error para mostrar en la UI
    } finally {
      setLoading(false); // El scraping ha terminado
    }
  };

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

      {/* Botón para iniciar el scraping - TEMPORAL PARA PRUEBAS */}
      <button onClick={handleScrape} disabled={loading} className={styles.scrapeButton}>
        {loading ? 'Cargando/Scraping...' : 'Iniciar Scraping (DEBUG)'}
      </button>

      {/* Sección: Vasta Biblioteca de Productos */}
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
              // >>>>>>>>>>>>>>>>> CONSOLE.LOG PARA DEPURACIÓN <<<<<<<<<<<<<<<<<
              console.log('Debugging product.price:', {
                id: product.id,
                name: product.name,
                price: product.price,
                typeOfPrice: typeof product.price
              });
              // <<<<<<<<<<<<<<<<<

              return (
                <div key={product.id} className={styles.productCard}>
                  <img src={product.image_url} alt={product.name} className={styles.productImage} />
                  <h3 className={styles.productName}>{product.name}</h3>
                  <p className={styles.productPrice}>
                    {/* Lógica para mostrar el precio, manejando 'null' */}
                    {product.price !== null ? `$${product.price.toFixed(2)}` : 'N/A'}
                  </p>
                  <a href={product.source_url} target="_blank" rel="noopener noreferrer" className={styles.productLink}>
                    Ver Fuente
                  </a>
                </div>
              );
            })}
          </div>
        )}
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