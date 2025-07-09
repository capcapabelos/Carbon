// app/(shop)/dashboard/shop/page.tsx
'use client'; // Si usas hooks o interactividad en el cliente

import { useLanguage } from '@/context/LanguageContext';

export default function ShopHomePage() {
  const { t } = useLanguage();
  return (
    <div>
      <h1>{t('shop.productsPageTitle') || 'Página de Productos'}</h1>
      <p>{t('shop.productsPageContent') || 'Aquí verás todos nuestros productos.'}</p>
      {/* Añade tu contenido real de la página de productos aquí */}
    </div>
  );
}