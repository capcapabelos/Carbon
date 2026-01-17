'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import { useState, useEffect, useRef } from 'react';
import cardGridStyles from '@/styles/DashboardCardsGrid.module.css';

interface AgentCard {
  name: string;
  label: string;
  role: string;
  tagline: string;
  gradientStart: string;
  gradientEnd: string;
  imageSrc: string;
  imageOffset?: string; // Ajuste vertical opcional para la imagen
}

const cards: AgentCard[] = [
  {
    name: 'sofia',
    label: 'Sofía',
    role: 'Entrenadora Personal',
    tagline: 'Organiza tu día, potencia tu enfoque.',
    gradientStart: '#f83600',
    gradientEnd: '#f9d423',
    imageSrc: '/avatars/sofia-image.webp',
    imageOffset: '-80px', // Subimos la imagen de Sofía (menos negativo = más arriba)
  },
  {
    name: 'echo',
    label: 'Echo',
    role: 'Compañero Creativo',
    tagline: 'Inspira ideas, desata tu imaginación.',
    gradientStart: '#0A4A0A',
    gradientEnd: '#6DD86D',
    imageSrc: '/avatars/echo-image.webp',
  },
  {
    name: 'ciro',
    label: 'Ciro',
    role: 'Entrenadora Personal',
    tagline: 'Tu aliado para una vida equilibrada.',
    gradientStart: '#00c6ff',
    gradientEnd: '#0072ff',
    imageSrc: '/avatars/ciro-image.webp',
  },
  {
    name: 'tariq',
    label: 'Tariq',
    role: 'Entrenadora Personal',
    tagline: 'Optimiza tus inversiones y ahorros.',
    gradientStart: '#E1AC11',
    gradientEnd: '#835315',
    imageSrc: '/avatars/tariq-image.webp',
  },
  {
    name: 'mara',
    label: 'Mara',
    role: 'Entrenadora Personal',
    tagline: 'Define metas, celebra victorias.',
    gradientStart: '#007f8c',
    gradientEnd: '#00c6a5',
    imageSrc: '/avatars/mara-image.webp',
  },
  {
    name: 'thalia',
    label: 'Thalia',
    role: 'Entrenadora Personal',
    tagline: 'Adquiere nuevas habilidades, expande tu mente.',
    gradientStart: '#7f00ff',
    gradientEnd: '#e100ff',
    imageSrc: '/avatars/thalia-image.webp',
  },
];

export default function DashboardHome() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const [displayedUserName, setDisplayedUserName] = useState<string | null>(null);
  const [loadingUserName, setLoadingUserName] = useState(true);
  
  // Estado para el hover (opcional, ya que CSS maneja casi todo, pero útil si quieres lógica extra)
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);

  // Estados responsivos y scroll
  const [isMobileMode, setIsMobileMode] = useState(false);
  const carouselRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  // Detectar móvil
  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth <= 767;
      setIsMobileMode(mobile);
      if (carouselRef.current) checkScrollButtons();
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Cargar usuario
  useEffect(() => {
    const loadUserName = async () => {
      if (isLoaded && user?.id) {
        try {
            // Aquí iría tu lógica de fetch /api/brain si la necesitas
            // Por simplicidad en el componente visual, usamos el fallback
            setDisplayedUserName(user.firstName || user.fullName);
        } catch (error) {
          console.error(error);
        } finally {
          setLoadingUserName(false);
        }
      } else if (isLoaded && !user) {
        setLoadingUserName(false);
      }
    };
    loadUserName();
  }, [isLoaded, user]);

  // Tema oscuro
  useEffect(() => {
    if (typeof window !== 'undefined') {
      document.body.setAttribute('data-theme', darkMode ? 'dark' : 'light');
    }
  }, [darkMode]);

  // Lógica de flechas del carrusel
  const checkScrollButtons = () => {
    if (carouselRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = carouselRef.current;
      setCanScrollLeft(scrollLeft > 1);
      setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 1);
    }
  };

  useEffect(() => {
    const el = carouselRef.current;
    if (isMobileMode && el) {
      el.addEventListener('scroll', checkScrollButtons);
      checkScrollButtons(); 
      return () => el.removeEventListener('scroll', checkScrollButtons);
    }
  }, [isMobileMode]);

  const scrollCarousel = (direction: 'left' | 'right') => {
    if (carouselRef.current) {
      const cardWidth = 320; // Aproximado
      const scrollAmount = direction === 'left' ? -cardWidth : cardWidth;
      carouselRef.current.scrollBy({ left: scrollAmount, behavior: 'smooth' });
    }
  };

  const greetingText = loadingUserName
    ? 'Cargando...'
    : displayedUserName
    ? `Hola, ${displayedUserName}`
    : 'Bienvenido';

  return (
    <div className={cardGridStyles.gridSection}>
      <div className={cardGridStyles.headerContainer}>
        <h1 className={cardGridStyles.sectionTitle}>{greetingText}</h1>
        <p className={cardGridStyles.sectionSubtitle}>Selecciona tu asistente</p>
      </div>

      <div className={cardGridStyles.carouselWrapper}>
        {/* Flechas de navegación (Solo móvil) */}
        {isMobileMode && (
          <>
            <button
              className={`${cardGridStyles.navButton} ${cardGridStyles.navLeft} ${!canScrollLeft ? cardGridStyles.hidden : ''}`}
              onClick={() => scrollCarousel('left')}
              aria-label="Anterior"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
            </button>
            <button
              className={`${cardGridStyles.navButton} ${cardGridStyles.navRight} ${!canScrollRight ? cardGridStyles.hidden : ''}`}
              onClick={() => scrollCarousel('right')}
              aria-label="Siguiente"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
            </button>
          </>
        )}

        {/* GRID DE TARJETAS */}
        <div className={cardGridStyles.cardGrid} ref={carouselRef}>
          {cards.map((card) => {
            return (
              <Link href={`/dashboard/${card.name}`} key={card.name} className={cardGridStyles.cardLink}>
                <div
                  className={cardGridStyles.bentoCard}
                  onMouseEnter={() => setHoveredCard(card.name)}
                  onMouseLeave={() => setHoveredCard(null)}
                  style={{
                    // Variables CSS para los colores de sombras y brillos
                    '--card-gradient-start': card.gradientStart,
                    '--card-gradient-end': card.gradientEnd,
                    '--card-image-offset': card.imageOffset || '-120px', // Valor por defecto
                  } as React.CSSProperties}
                >
                  {/* Fondo Gradiente */}
                  <div className={cardGridStyles.cardBackground} />
                  
                  {/* Contenido de Texto e Icono */}
                  <div className={cardGridStyles.cardContent}>
                    <div className={cardGridStyles.textContent}>
                      <h3>{card.label}</h3>
                      <span className={cardGridStyles.roleTag}>{card.role}</span>
                    </div>

                    <div className={cardGridStyles.iconWrapper}>
                        <svg className={cardGridStyles.arrowIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                            <path d="M5 12h14M12 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                    </div>
                  </div>

                  {/* Imagen del Agente */}
                  <div className={cardGridStyles.imageContainer}>
                    <Image
                      src={card.imageSrc}
                      alt={card.label}
                      
                      // 1. Dimensiones base altas para asegurar nitidez
                      width={1200}
                      height={1200}
                      
                      // 2. Desactiva la optimización automática de Next.js
                      // Esto sirve la imagen original sin compresión extra.
                      unoptimized={true}
                      
                      className={cardGridStyles.agentImage}
                      priority
                    />
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}