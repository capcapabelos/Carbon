'use client'

import React from 'react'

interface ChamaLogoProps {
    className?: string;
}

export default function ChamaLogo({ className = "" }: ChamaLogoProps) {
    return (
        <div className={`chama-logo-container ${className}`}>
            <span className="logo-main-text">Chama</span>
            
            <span className="logo-dot-ai">
                AI
            </span>

            <style jsx>{`
                .chama-logo-container {
                    font-size: 1.5rem;
                    font-weight: 800;
                    font-family: 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', sans-serif;
                    letter-spacing: -0.5px;
                    display: inline-flex;
                    align-items: baseline;
                    cursor: pointer;
                    white-space: nowrap; 
                    user-select: none;
                }

                .logo-main-text {
                    color: var(--text-color-primary, #1a202c);
                    transition: color var(--transition-ease, 0.3s ease);
                }

                /* --- EFECTO CAMALEÓN EN .ai --- */
                .logo-dot-ai {
                    display: inline-block;
                    padding-right: 2px;
                    
                    /* Gradiente Camaleónico */
                    background-image: 
                        radial-gradient(circle at center, rgba(255, 255, 255, 0.25) 0.5px, transparent 1.5px),
                        linear-gradient(
                            120deg, 
                            #FFD700 0%,
                            #2E8B57 25%,
                            #00CED1 50%,
                            #9370DB 75%,
                            #FFD700 100%
                        );

                    background-size: 4px 4px, 300% auto;

                    -webkit-background-clip: text;
                    background-clip: text;
                    
                    -webkit-text-fill-color: transparent;
                    color: transparent;

                    animation: chameleon-shift 12s ease infinite;
                    
                    -webkit-font-smoothing: antialiased;
                }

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

                .chama-logo-container:hover .logo-dot-ai {
                    animation-duration: 4s;
                    filter: brightness(1.2);
                }

                /* Soporte Dark Mode */
                :global(body[data-theme='dark']) .logo-main-text {
                    color: var(--text-color-primary, #e2e8f0);
                }
            `}</style>
        </div>
    )
}