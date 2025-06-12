'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';

// Importar Embla Carousel
import useEmblaCarousel from 'embla-carousel-react';
import { useCallback } from 'react';

// Importar los estilos del carrusel para estas cards
import carouselStyles from '@/styles/DashboardCardsCarousel.module.css';
// Importar los estilos generales del dashboard para el CTA
import dashboardStyles from '@/styles/dashboard.module.css';


interface AgentCard {
  name: string;
  label: string;
  role: string;
  tagline: string;
  // Propiedades para los degradados, se usarán directamente en el estilo inline
  // Esto está bien si quieres que los gradientes de las tarjetas sean fijos y no dependan del dark/light mode
  gradientStart: string;
  gradientEnd: string;
  imageSrc: string;
}

const cards: AgentCard[] = [
  {
    name: 'sofia',
    label: 'Sofía',
    role: 'AI Marketer',
    tagline: 'Ignites campaigns, drives growth.',
    gradientStart: '#f83600', // Red-Orange
    gradientEnd: '#f9d423',
    imageSrc: '/images/agents/sofia-icon.png',
  },
  {
    name: 'echo',
    label: 'Echo',
    role: 'Data Analyst',
    tagline: 'Uncovers insights from complex data.',
    gradientStart: '#0A4A0A', // Verde Oscuro
    gradientEnd: '#6DD86D', // Verde Claro
    imageSrc: '/images/agents/echo-icon.png',
  },
  {
    name: 'ciro',
    label: 'Ciro',
    role: 'SEO Assistant',
    tagline: 'Optimizes content for search success.',
    gradientStart: '#00c6ff', // Azul Claro
    gradientEnd: '#0072ff', // Azul Oscuro
    imageSrc: '/images/agents/ciro-icon.png',
  },
  {
    name: 'tariq',
    label: 'Tariq',
    role: 'Customer Support',
    tagline: 'Provides instant, intelligent assistance.',
    gradientStart: '#FFA500', // Naranja
    gradientEnd: '#FFD700', // Amarillo
    imageSrc: '/images/agents/tariq-icon.png',
  },
  {
    name: 'mara',
    label: 'Mara',
    role: 'Copywriter',
    tagline: 'Crafts compelling, engaging narratives.',
    gradientStart: '#1cd8d2', // Verde Azulado
    gradientEnd: '#93edc7', // Verde Claro
    imageSrc: '/images/agents/mara-icon.png',
  },
  {
    name: 'thalia',
    label: 'Thalia',
    role: 'Ops Manager',
    tagline: 'Streamlines operations, boosts efficiency.',
    gradientStart: '#7f00ff', // Púrpura
    gradientEnd: '#e100ff', // Magenta
    imageSrc: '/images/agents/thalia-icon.png',
  },
];

export default function DashboardHome() {
  const { darkMode } = useDarkMode(); // Sigue siendo útil para aplicar la clase 'dark-mode' al body

  const [emblaRef, emblaApi] = useEmblaCarousel({ loop: true, slidesToScroll: 1 });

  const scrollPrev = useCallback(() => emblaApi?.scrollPrev(), [emblaApi]);
  const scrollNext = useCallback(() => emblaApi?.scrollNext(), [emblaApi]);

  // ELIMINAR estas variables, los estilos ahora se manejan con CSS Modules y variables CSS
  // const sectionBgColor = darkMode ? '#121212' : '#ffffff';
  // const ctaBgColor = darkMode ? '#1A1A1A' : '#f0f4f8';
  // const ctaTextColor = darkMode ? '#f4f4f5' : '#333';

  return (
    <div
      className={carouselStyles.carouselSection}
      // ELIMINAR style={{ backgroundColor: sectionBgColor }}
      // El color de fondo principal de la sección ahora es gestionado por el body
      // o un contenedor superior que usa las variables globales.
    >
      <h1 className={carouselStyles.sectionTitle}>
        Unlock Your Potential
      </h1>

      <div className={carouselStyles.embla}>
        <div className={carouselStyles.viewport} ref={emblaRef}>
          <div className={carouselStyles.container}>
            {cards.map((card) => (
              <div className={carouselStyles.slide} key={card.name}>
                <Link href={`/dashboard/${card.name}`} passHref>
                  <div
                    className={carouselStyles.card}
                    // APLICAR el gradiente fijo para cada tarjeta individualmente con style inline
                    style={{ background: `linear-gradient(135deg, ${card.gradientStart}, ${card.gradientEnd})` }}
                    aria-label={`Go to ${card.label}'s dashboard`}
                  >
                    <div className={carouselStyles.cardHeader}>
                      <h3>{card.label}</h3>
                      <p>{card.role}</p>
                      <p className={carouselStyles.tagline}>{card.tagline}</p>
                    </div>
                    <div className={carouselStyles.cardImage}>
                      <Image
                        src={card.imageSrc}
                        alt={`${card.label} icon`}
                        width={80}
                        height={80}
                        className={carouselStyles.agentImage}
                        priority
                      />
                    </div>
                  </div>
                </Link>
              </div>
            ))}
          </div>
        </div>

        {/* Botones de navegación */}
        <button className={carouselStyles.prev} onClick={scrollPrev}>‹</button>
        <button className={carouselStyles.next} onClick={scrollNext}>›</button>
      </div>

      {/* Sección de Call to Action */}
      <div
        className={dashboardStyles.callToActionSection}
        // ELIMINAR los estilos inline, ahora se manejan por dashboard.module.css y variables globales
        style={{
           marginTop: '3rem', // Mantener si necesitas un margen superior fijo desde el componente
           marginBottom: '2rem', // Mantener si necesitas un margen inferior fijo desde el componente
           marginLeft: 'auto', // Para centrar el CTA
           marginRight: 'auto', // Para centrar el CTA
        }}
      >
        <p>
          Explore how each AI agent can transform your workflows and drive unprecedented results.
        </p>
      </div>
    </div>
  );
}