'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs'; // Necesitamos el hook useUser para obtener el userId
import { useState, useEffect, useCallback } from 'react'; // Importamos useState y useEffect
import useEmblaCarousel from 'embla-carousel-react';

import carouselStyles from '@/styles/DashboardCardsCarousel.module.css';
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
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser(); // Hook de Clerk para el usuario
  const [displayedUserName, setDisplayedUserName] = useState<string | null>(null); // Estado para guardar el nombre del usuario
  const [loadingUserName, setLoadingUserName] = useState(true); // Estado para controlar la carga del nombre

  // Lógica para cargar el nombre del usuario desde el 'brain'
  useEffect(() => {
    const loadUserName = async () => {
      if (isLoaded && user?.id) {
        try {
          // Asegúrate de usar el mismo storeKey que en GeneralSettings
          const storeKey = 'blue'; 
          const response = await fetch(`/api/brain?userId=${user.id}&storeKey=${storeKey}`);
          const data = await response.json();

          if (response.ok) {
            const settingsItem = data.items.find(
              (item: any) => item.source === 'general-settings' && item.type === 'text'
            );
            if (settingsItem && settingsItem.content) {
              const parsedContent = JSON.parse(settingsItem.content);
              // Usamos el userName guardado, o si no existe, el fullName/firstName de Clerk
              setDisplayedUserName(parsedContent.userName || user.fullName || user.firstName);
            } else {
              // Si no hay configuraciones guardadas, usamos el nombre de Clerk
              setDisplayedUserName(user.fullName || user.firstName);
            }
          } else {
            console.error('Error al cargar ajustes del usuario:', data?.error || 'Error desconocido');
            // En caso de error, mostramos el nombre de Clerk como fallback
            setDisplayedUserName(user.fullName || user.firstName);
          }
        } catch (error) {
          console.error('Error de red al cargar ajustes del usuario:', error);
          // En caso de error de red, mostramos el nombre de Clerk como fallback
          setDisplayedUserName(user.fullName || user.firstName);
        } finally {
          setLoadingUserName(false); // La carga ha terminado
        }
      } else if (isLoaded && !user) {
        // Si no hay usuario logueado, terminamos la carga y no mostramos un nombre específico
        setLoadingUserName(false);
        setDisplayedUserName(null); // O podrías poner un valor por defecto como 'Usuario'
      }
    };

    loadUserName();
  }, [isLoaded, user]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      document.body.setAttribute('data-theme', darkMode ? 'dark' : 'light');
    }
  }, [darkMode]);

  const [emblaRef, emblaApi] = useEmblaCarousel({ loop: true, slidesToScroll: 1 });

  const scrollPrev = useCallback(() => emblaApi?.scrollPrev(), [emblaApi]);
  const scrollNext = useCallback(() => emblaApi?.scrollNext(), [emblaApi]);

  const greetingText = loadingUserName
    ? 'Cargando...' // Muestra un mensaje de carga
    : displayedUserName
    ? `Hola, ${displayedUserName}` // Si hay nombre, lo usa
    : 'Desbloquea Tu Potencial'; // Si no hay nombre (ni de Clerk, ni guardado), el texto por defecto

  return (
    <div className={carouselStyles.carouselSection}>
      <h1 className={carouselStyles.sectionTitle}>
        {greetingText}
      </h1>

      <div className={carouselStyles.embla}>
        <div className={carouselStyles.viewport} ref={emblaRef}>
          <div className={carouselStyles.container}>
            {cards.map((card) => (
              <div className={carouselStyles.slide} key={card.name}>
                <Link href={`/dashboard/${card.name}`} passHref>
                  <div
                    className={carouselStyles.card}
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

        <button className={carouselStyles.prev} onClick={scrollPrev} aria-label="Anterior">‹</button>
        <button className={carouselStyles.next} onClick={scrollNext} aria-label="Siguiente">›</button>
      </div>

      <div className={dashboardStyles.callToActionSection}>
        <p>
          "Explora un nuevo universo de posibilidades con nuestros asistentes <br /> impulsados por <strong style={{ fontWeight: 'inherit' }}>Inteligencia Artificial Avanzada</strong>. <br /> Cada uno diseñado para potenciar tu vida personal y profesional."
        </p>
      </div>
    </div>
  );
}