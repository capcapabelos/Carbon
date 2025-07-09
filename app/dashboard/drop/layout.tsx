// app/dashboard/drop/home/layout.tsx
import ShopLayout from '@/components/dashboard/ShopLayout'; // Importamos el componente de diseño
import React from 'react';

export default function ShopLayoutWrapper({ children }: { children: React.ReactNode }) {
  return <ShopLayout>{children}</ShopLayout>; // Aquí le decimos a Next.js que use ShopLayout
}