// @/app/dashboard/page.tsx (o donde esté tu componente DashboardHome)
'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext'; // Asegúrate de que este context establece data-theme

// Importar Embla Carousel
import useEmblaCarousel from 'embla-carousel-react';
import { useCallback, useEffect } from 'react'; // Agregamos useEffect si necesitamos algo en el cliente para el tema

// Importar los estilos del carrusel para estas cards
import carouselStyles from '@/styles/DashboardCardsCarousel.module.css'; // Asumo que existe
// Importar los estilos generales del dashboard para el CTA
import dashboardStyles from '@/styles/dashboard.module.css';


interface AgentCard {
  name: string;
  label: string;
  role: string;
  tagline: string;
  gradientStart: string;
  gradientEnd: string;
  imageSrc: string;
}

const cards: AgentCard[] = [
  {
    name: 'sofia',
    label: 'Sofía',
    role: 'Asistente de Productividad',
    tagline: 'Organiza tu día, potencia tu enfoque.',
    gradientStart: '#f83600', // Red-Orange
    gradientEnd: '#f9d423',
    imageSrc: '/images/agents/sofia-icon.png',
  },
  {
    name: 'echo',
    label: 'Echo',
    role: 'Compañero Creativo',
    tagline: 'Inspira ideas, desata tu imaginación.',
    gradientStart: '#0A4A0A', // Verde Oscuro
    gradientEnd: '#6DD86D', // Verde Claro
    imageSrc: '/images/agents/echo-icon.png',
  },
  {
    name: 'ciro',
    label: 'Ciro',
    role: 'Guía de Bienestar',
    tagline: 'Tu aliado para una vida equilibrada.',
    gradientStart: '#00c6ff', // Azul Claro
    gradientEnd: '#0072ff', // Azul Oscuro
    imageSrc: '/images/agents/ciro-icon.png',
  },
  {
    name: 'tariq',
    label: 'Tariq',
    role: 'Estratega Financiero',
    tagline: 'Optimiza tus inversiones y ahorros.',
    gradientStart: '#FFA500', // Naranja
    gradientEnd: '#FFD700', // Amarillo
    imageSrc: '/images/agents/tariq-icon.png',
  },
  {
    name: 'mara',
    label: 'Mara',
    role: 'Entrenadora Personal',
    tagline: 'Define metas, celebra victorias.',
    gradientStart: '#1cd8d2', // Verde Azulado
    gradientEnd: '#93edc7', // Verde Claro
    imageSrc: '/images/agents/mara-icon.png',
  },
  {
    name: 'thalia',
    label: 'Thalia',
    role: 'Mentor de Aprendizaje',
    tagline: 'Adquiere nuevas habilidades, expande tu mente.',
    gradientStart: '#7f00ff', // Púrpura
    gradientEnd: '#e100ff', // Magenta
    imageSrc: '/images/agents/thalia-icon.png',
  },
];

export default function DashboardHome() {
  const { darkMode } = useDarkMode(); // Obtiene el estado del dark mode

  // Opcional: Asegurarse de que el atributo data-theme se aplica correctamente en el cliente
  // Aunque es mejor que esto lo maneje directamente el DarkModeContext
  useEffect(() => {
    if (typeof window !== 'undefined') {
      document.body.setAttribute('data-theme', darkMode ? 'dark' : 'light');
    }
  }, [darkMode]);

  const [emblaRef, emblaApi] = useEmblaCarousel({ loop: true, slidesToScroll: 1 });

  const scrollPrev = useCallback(() => emblaApi?.scrollPrev(), [emblaApi]);
  const scrollNext = useCallback(() => emblaApi?.scrollNext(), [emblaApi]);

  return (
    <div
      className={carouselStyles.carouselSection}
      // No necesitas style={{ backgroundColor: sectionBgColor }} aquí
      // ya que el color de fondo principal de la sección y el body se manejan por globals.css
    >
      <h1 className={carouselStyles.sectionTitle}>
        Desbloquea Tu Potencial
      </h1>

      <div className={carouselStyles.embla}>
        <div className={carouselStyles.viewport} ref={emblaRef}>
          <div className={carouselStyles.container}>
            {cards.map((card) => (
              <div className={carouselStyles.slide} key={card.name}>
                <Link href={`/dashboard/${card.name}`} passHref>
                  <div
                    className={carouselStyles.card}
                    // Aplicar el gradiente fijo para cada tarjeta individualmente con style inline
                    style={{ background: `linear-gradient(135deg, ${card.gradientStart}, ${card.gradientEnd})` }}
                    aria-label={`Ir al dashboard de ${card.label}`}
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
        <button className={carouselStyles.prev} onClick={scrollPrev} aria-label="Anterior">‹</button>
        <button className={carouselStyles.next} onClick={scrollNext} aria-label="Siguiente">›</button>
      </div>

      {/* Sección de Call to Action */}
      <div
        className={dashboardStyles.callToActionSection}
        // ELIMINAR los estilos inline aquí, ya se manejan por dashboard.module.css y variables globales
        // style={{
        //    marginTop: '3rem', // Mantener si necesitas un margen superior fijo desde el componente
        //    marginBottom: '2rem', // Mantener si necesitas un margen inferior fijo desde el componente
        //    marginLeft: 'auto', // Para centrar el CTA
        //    marginRight: 'auto', // Para centrar el CTA
        // }}
      >
        <p>
          "Explora un nuevo universo de posibilidades con nuestros asistentes <br /> impulsados por <strong style={{ fontWeight: 'inherit' }}>Inteligencia Artificial Avanzada</strong>. <br /> Cada uno diseñado para potenciar tu vida personal y profesional."
        </p>
      </div>
    </div>
  );
}