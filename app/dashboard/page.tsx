'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import { useState, useEffect } from 'react';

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
    role: 'Entrenadora Personal', // Se mantiene el rol de Mara
    tagline: 'Organiza tu día, potencia tu enfoque.', // Tagline original de Sofía (aunque oculto por CSS)
    gradientStart: '#f83600', // Colores originales de Sofía
    gradientEnd: '#f9d423', // Colores originales de Sofía
    imageSrc: '/avatars/sofia-image.png',
  },
  {
    name: 'echo',
    label: 'Echo',
    role: 'Compañero Creativo',
    tagline: 'Inspira ideas, desata tu imaginación.',
    gradientStart: '#0A4A0A', // Verde Oscuro
    gradientEnd: '#6DD86D', // Verde Claro
    imageSrc: '/avatars/echo-image.png',
  },
  {
    name: 'ciro',
    label: 'Ciro',
    role: 'Entrenadora Personal', // Se mantiene el rol de Mara
    tagline: 'Tu aliado para una vida equilibrada.', // Tagline original de Ciro (aunque oculto por CSS)
    gradientStart: '#00c6ff', // Colores originales de Ciro
    gradientEnd: '#0072ff', // Colores originales de Ciro
    imageSrc: '/avatars/ciro-image.png',
  },
  {
    name: 'tariq',
    label: 'Tariq',
    role: 'Entrenadora Personal', // Se mantiene el rol de Mara
    tagline: 'Optimiza tus inversiones y ahorros.', // Tagline original de Tariq (aunque oculto por CSS)
    gradientStart: '#FFA500', // Colores originales de Tariq
    gradientEnd: '#FFD700', // Colores originales de Tariq
    imageSrc: '/avatars/tariq-image.png',
  },
  {
    name: 'mara',
    label: 'Mara',
    role: 'Entrenadora Personal',
    tagline: 'Define metas, celebra victorias.',
    gradientStart: '#1cd8d2', // Verde Azulado
    gradientEnd: '#93edc7', // Verde Claro
    imageSrc: '/avatars/mara-image.png',
  },
  {
    name: 'thalia',
    label: 'Thalia',
    role: 'Entrenadora Personal', // Se mantiene el rol de Mara
    tagline: 'Adquiere nuevas habilidades, expande tu mente.', // Tagline original de Thalia (aunque oculto por CSS)
    gradientStart: '#7f00ff', // Colores originales de Thalia
    gradientEnd: '#e100ff', // Colores originales de Thalia
    imageSrc: '/avatars/thalia-image.png',
  },
];

export default function DashboardHome() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const [displayedUserName, setDisplayedUserName] = useState<string | null>(null);
  const [loadingUserName, setLoadingUserName] = useState(true);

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

  useEffect(() => {
    if (typeof window !== 'undefined') {
      document.body.setAttribute('data-theme', darkMode ? 'dark' : 'light');
    }
  }, [darkMode]);

  const greetingText = loadingUserName
    ? 'Cargando...'
    : displayedUserName
    ? `Hola, ${displayedUserName}`
    : 'Desbloquea Tu Potencial';

  return (
    <div className={cardGridStyles.gridSection}>
      <h1 className={cardGridStyles.sectionTitle}>
        {greetingText}
      </h1>

      <div className={cardGridStyles.cardGrid}>
        {cards.map((card) => (
          <Link href={`/dashboard/${card.name}`} passHref key={card.name}>
            <div
              className={cardGridStyles.card}
              style={{ background: `linear-gradient(135deg, ${card.gradientStart}, ${card.gradientEnd})` }}
              aria-label={`Ir al dashboard de ${card.label}`}
            >
              <div className={cardGridStyles.cardHeader}>
                <h3>{card.label}</h3>
                <p>{card.role}</p>
                {/* ELIMINADO: <p className={cardGridStyles.tagline}>{card.tagline}</p> */}
              </div>
              <div className={cardGridStyles.cardImage}>
                <Image
                  src={card.imageSrc}
                  alt={`${card.label} icon`}
                  width={500} 
                  height={500} 
                  className={cardGridStyles.agentImage}
                  priority
                />
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}