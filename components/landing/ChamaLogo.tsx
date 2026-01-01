'use client'

import React from 'react'

interface StorelyLogoProps {
    className?: string;
}

export default function StorelyLogo({ className = "" }: StorelyLogoProps) {
    return (
        <div className={`storely-logo-container ${className}`}>
            <span className="logo-main-text">Storely</span>
            
            <span className="logo-dot-ai">
                .ai
            </span>

            <style jsx>{`
                .storely-logo-container {
                    font-size: 2.4rem;
                    font-weight: 900;
                    font-family: 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', sans-serif;
                    letter-spacing: -1.5px; /* Más pegado, más moderno */
                    display: inline-flex;
                    align-items: baseline;
                    cursor: pointer;
                    /* Evitamos saltos de línea indeseados */
                    white-space: nowrap; 
                    user-select: none;
                }

                .logo-main-text {
                    color: #fff;
                    /* Sombra sutil para levantar el texto del fondo */
                    text-shadow: 0 2px 10px rgba(0,0,0,0.1); 
                }

                /* --- LA MAGIA DEL CAMALEÓN --- */
                .logo-dot-ai {
                    display: inline-block;
                    padding-right: 2px;
                    
                    /* 1. Definición del Gradiente Camaleónico (Color) */
                    /* Usamos un gradiente 300% más ancho para que al moverse se vea fluido */
                    /* Secuencia: Oro (Marca) -> Verde (Camaleón) -> Azul/Violeta (Tech/AI) -> Oro */
                    background-image: 
                        /* Capa Superior: Textura de escamas sutil (puntos de luz) */
                        radial-gradient(circle at center, rgba(255, 255, 255, 0.25) 0.5px, transparent 1.5px),
                        
                        /* Capa Inferior: El color mutante */
                        linear-gradient(
                            120deg, 
                            #FFD700 0%,    /* Gold */
                            #2E8B57 25%,   /* SeaGreen (Naturaleza) */
                            #00CED1 50%,   /* DarkTurquoise (Futuro) */
                            #9370DB 75%,   /* MediumPurple (Misterio/IA) */
                            #FFD700 100%   /* Vuelta al Gold */
                        );

                    /* 2. Configuración del tamaño */
                    /* El primer valor es para los puntos (escamas), el segundo para el color */
                    background-size: 4px 4px, 300% auto;

                    /* 3. Recorte al texto */
                    -webkit-background-clip: text;
                    background-clip: text;
                    
                    /* 4. Color transparente para ver el fondo */
                    -webkit-text-fill-color: transparent;
                    color: transparent;

                    /* 5. Animación */
                    animation: chameleon-shift 12s ease infinite;
                    
                    /* Mejora de renderizado en pantallas retina */
                    -webkit-font-smoothing: antialiased;
                }

                /* Definición de la animación de mutación */
                @keyframes chameleon-shift {
                    0% {
                        background-position: 0% 50%;
                    }
                    50% {
                        background-position: 100% 50%;
                    }
                    100% {
                        background-position: 0% 50%;
                    }
                }

                /* Efecto Hover: El camaleón reacciona (se acelera o brilla más) */
                .storely-logo-container:hover .logo-dot-ai {
                    animation-duration: 4s; /* Se agita/cambia más rápido al tocarlo */
                    filter: brightness(1.2);
                }
            `}</style>
        </div>
    )
}