// app/dashboard/drop/layout.tsx

'use client'; // Necesario si ShopLayout usa hooks de cliente como usePathname o useEffect

import ShopLayout from '@/components/dashboard/ShopLayout'; // <<-- AJUSTA ESTA RUTA SI TU ARCHIVO ShopLayout.tsx ESTÁ EN OTRO LUGAR
                                                 // Por ejemplo: '../ShopLayout' si está en el mismo nivel
                                                 // o '../../components/ShopLayout' si es más profundo

export default function DropDashboardDropLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // Aquí usamos el componente ShopLayout importado correctamente.
    // Envuelve a 'children', que será el contenido de tus páginas (como home/page.tsx)
    <ShopLayout>
      {children}
    </ShopLayout>
  );
}