// ... (imports existentes)
'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import { useState, useEffect, useRef } from 'react'; // Importa useRef

import cardGridStyles from '@/styles/DashboardCardsGrid.module.css';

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
    role: 'Entrenadora Personal',
    tagline: 'Organiza tu día, potencia tu enfoque.',
    gradientStart: '#f83600',
    gradientEnd: '#f9d423',
    imageSrc: '/avatars/sofia-image.webp',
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
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);

  const [isMobileMode, setIsMobileMode] = useState(false);
  const carouselRef = useRef<HTMLDivElement>(null); // Referencia al contenedor del carrusel
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  // Efecto para detectar el tamaño de la pantalla
  useEffect(() => {
    const handleResize = () => {
      setIsMobileMode(window.innerWidth <= 767);
      // Re-evaluar el estado de las flechas al cambiar el tamaño de la pantalla
      if (carouselRef.current) {
        checkScrollButtons();
      }
    };

    handleResize(); // Establecer el estado inicial

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Efecto para cargar el nombre de usuario
  useEffect(() => {
    const loadUserName = async () => {
      if (isLoaded && user?.id) {
        try {
          const storeKey = 'blue';
          const response = await fetch(`/api/brain?userId=${user.id}&storeKey=${storeKey}`);
          const data = await response.json();

          if (response.ok) {
            const settingsItem = data.items.find(
              (item: any) => item.source === 'general-settings' && item.type === 'text'
            );
            if (settingsItem && settingsItem.content) {
              const parsedContent = JSON.parse(settingsItem.content);
              setDisplayedUserName(parsedContent.userName || user.fullName || user.firstName);
            } else {
              setDisplayedUserName(user.fullName || user.firstName);
            }
          } else {
            console.error('Error al cargar ajustes del usuario:', data?.error || 'Error desconocido');
            setDisplayedUserName(user.fullName || user.firstName);
          }
        } catch (error) {
          console.error('Error de red al cargar ajustes del usuario:', error);
          setDisplayedUserName(user.fullName || user.firstName);
        } finally {
          setLoadingUserName(false);
        }
      } else if (isLoaded && !user) {
        setLoadingUserName(false);
        setDisplayedUserName(null);
      }
    };

    loadUserName();
  }, [isLoaded, user]);

  // Efecto para modo oscuro
  useEffect(() => {
    if (typeof window !== 'undefined') {
      document.body.setAttribute('data-theme', darkMode ? 'dark' : 'light');
    }
  }, [darkMode]);

  // Función para verificar si se puede desplazar (y mostrar/ocultar flechas)
  const checkScrollButtons = () => {
    if (carouselRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = carouselRef.current;
      setCanScrollLeft(scrollLeft > 0);
      setCanScrollRight(scrollLeft + clientWidth < scrollWidth);
    }
  };

  // Efecto para verificar el estado de las flechas cuando el carrusel se renderiza o se desplaza
  useEffect(() => {
    if (isMobileMode && carouselRef.current) {
      checkScrollButtons(); // Comprobar al montar o cambiar a modo móvil
      carouselRef.current.addEventListener('scroll', checkScrollButtons);
      return () => {
        // Limpiar el listener al desmontar o salir del modo móvil
        if (carouselRef.current) {
          carouselRef.current.removeEventListener('scroll', checkScrollButtons);
        }
      };
    }
  }, [isMobileMode]);


  // Función para desplazar el carrusel
  const scrollCarousel = (direction: 'left' | 'right') => {
    if (carouselRef.current) {
      const scrollAmount = carouselRef.current.clientWidth; // Desplaza una "página" completa
      carouselRef.current.scrollBy({
        left: direction === 'left' ? -scrollAmount : scrollAmount,
        behavior: 'smooth',
      });
    }
  };

  const greetingText = loadingUserName
    ? 'Cargando...'
    : displayedUserName
    ? `Hola, ${displayedUserName}`
    : 'Desbloquea Tu Potencial';

  return (
    <div className={cardGridStyles.gridSection}>
      <h1 className={cardGridStyles.sectionTitle}>{greetingText}</h1>

      {/* Contenedor principal del carrusel/grid con flechas */}
      <div className={cardGridStyles.carouselWrapper}> {/* Nuevo contenedor para las flechas */}
        {isMobileMode && (
          <button
            className={`${cardGridStyles.carouselArrow} ${cardGridStyles.arrowLeft} ${!canScrollLeft ? cardGridStyles.arrowHidden : ''}`}
            onClick={() => scrollCarousel('left')}
            aria-label="Desplazar a la izquierda"
            disabled={!canScrollLeft}
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
              <path d="M15.41 16.59L10.83 12l4.58-4.59L14 6l-6 6 6 6z"/>
            </svg>
          </button>
        )}

        <div
          className={`${cardGridStyles.cardGrid} ${isMobileMode ? cardGridStyles.carouselMode : ''}`}
          ref={carouselRef} // Asigna la referencia al contenedor de las tarjetas
        >
          {cards.map((card) => {
            let currentCardImageWidth = 650;
            let currentCardImageHeight = 700;
            let currentCardImageBottom = -100;
            let currentTransformX = -50;

            if (card.name === 'sofia') {
              currentCardImageWidth = 660;
              currentCardImageHeight = 710;
              currentCardImageBottom = -90;
              currentTransformX = -50;
            } else if (card.name === 'mara') {
              currentCardImageWidth = 680;
              currentCardImageHeight = 730;
              currentCardImageBottom = -75;
              currentTransformX = -50;
            } else if (card.name === 'thalia') {
              currentCardImageWidth = 650;
              currentCardImageHeight = 700;
              currentCardImageBottom = -70;
              currentTransformX = -50;
            } else if (card.name === 'tariq') {
              currentCardImageWidth = 640;
              currentCardImageHeight = 690;
              currentCardImageBottom = -75;
              currentTransformX = -50;
            }

            return (
              <Link href={`/dashboard/${card.name}`} passHref key={card.name}>
                <div
                  className={cardGridStyles.cardStyled}
                  style={{
                    background: `linear-gradient(135deg, ${card.gradientStart}, ${card.gradientEnd})`,
                  }}
                  aria-label={`Ir al dashboard de ${card.label}`}
                  onMouseEnter={() => setHoveredCard(card.name)}
                  onMouseLeave={() => setHoveredCard(null)}
                >
                  <div className={cardGridStyles.cardHeader}>
                    <h3>{card.label}</h3>
                    <p>{card.role}</p>
                  </div>
                  <div
                    className={cardGridStyles.cardImage}
                    style={{
                      width: `${currentCardImageWidth}px`,
                      height: `${currentCardImageHeight}px`,
                      bottom: `${currentCardImageBottom}px`,
                      transform: `translateX(${currentTransformX}%)`,
                    }}
                  >
                    <Image
                      src={card.imageSrc}
                      alt={`${card.label} icon`}
                      width={currentCardImageWidth}
                      height={currentCardImageHeight}
                      className={cardGridStyles.agentImage}
                      priority
                    />
                  </div>
                  <div
                    className={`${cardGridStyles.arrowContainer} ${
                      hoveredCard === card.name ? cardGridStyles.arrowVisible : ''
                    }`}
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="white"
                      className={cardGridStyles.arrowIcon}
                    >
                      <path d="M16.172 11L10.808 5.636 12.222 4.222 20 12l-7.778 7.778-1.414-1.414L16.172 13H4v-2z" />
                    </svg>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>

        {isMobileMode && (
          <button
            className={`${cardGridStyles.carouselArrow} ${cardGridStyles.arrowRight} ${!canScrollRight ? cardGridStyles.arrowHidden : ''}`}
            onClick={() => scrollCarousel('right')}
            aria-label="Desplazar a la derecha"
            disabled={!canScrollRight}
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
              <path d="M8.59 16.59L13.17 12 8.59 7.41 10 6l6 6-6 6z"/>
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}