'use client'

import React from 'react'

interface NodeLogoProps {
  className?: string;
}

export default function NodeLogo({ className = "" }: NodeLogoProps) {
  return (
    <div className={`node-logo-container ${className}`}>
      <span className="logo-main-text">Node</span>

      <span className="logo-dot-ai">
        
      </span>

      <style jsx>{`
        .node-logo-container {
          font-size: 1.5rem;
          font-weight: 600;
          /* inherit so the wordmark speaks the landing typeface set on its root
             (app/landing/landingFont.ts) instead of pinning the system stack */
          font-family: inherit;
          letter-spacing: -0.015em;
          display: inline-flex;
          align-items: baseline;
          cursor: pointer;
          white-space: nowrap;
          user-select: none;
        }

        .logo-main-text {
          color: #ffffff;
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

        .node-logo-container:hover .logo-dot-ai {
          animation-duration: 4s;
          filter: brightness(1.2);
        }

      `}</style>
    </div>
  )
}
