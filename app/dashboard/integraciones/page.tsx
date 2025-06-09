import dynamic from 'next/dynamic';

const IntegracionesClient = dynamic(() => import('./IntegracionesClient'), {
  ssr: false, // 👈 esto evita que Next intente prerender y activa Client Side Rendering puro
});

export default function Page() {
  return <IntegracionesClient />;
}
