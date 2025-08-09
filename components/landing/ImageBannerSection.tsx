'use client'

import Image from 'next/image'

export default function ImageBannerSection() {
  return (
    <section className="image-banner-section">
      <div className="image-wrapper">
        <Image
          src="/images/banner-grande.png" // Asegúrate de que la ruta a tu imagen sea correcta
          alt="Banner principal"
          fill
          priority
          className="banner-image"
        />
      </div>

      <style jsx>{`
        .image-banner-section {
          width: 100%;
          /* El fondo negro de la sección se mezclará con el difuminado */
          background-color: #000; 
        }

        .image-wrapper {
          position: relative;
          width: 100%;
          /* Ajusta el aspect-ratio según el de tu imagen para evitar espacios vacíos */
          aspect-ratio: 16 / 9; 
        }
        
        /* Capa superpuesta para el efecto de difuminado */
        .image-wrapper::after {
          content: '';
          position: absolute;
          bottom: 0;
          left: 0;
          width: 100%;
          /* La altura del difuminado. Puedes ajustarla (ej. 50%) */
          height: 40%; 
          background: linear-gradient(
            to top,
            #000 10%, /* Comienza con negro sólido en la parte inferior */
            rgba(0, 0, 0, 0) 100% /* Se vuelve transparente hacia arriba */
          );
          pointer-events: none; /* Evita que la capa bloquee interacciones */
        }

        .banner-image {
          object-fit: cover;
        }
      `}</style>
    </section>
  )
}