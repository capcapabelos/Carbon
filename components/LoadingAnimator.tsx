// components/LoadingAnimator.tsx
import React from 'react';

// La interfaz ahora incluye las props de color
interface LoadingAnimatorProps {
  isDarkMode: boolean;
  lightColor: string;
  darkColor: string;
}

const LoadingAnimator: React.FC<LoadingAnimatorProps> = ({ isDarkMode, lightColor, darkColor }) => {
  // El color se elige dinámicamente desde las props
  const animatorColor = isDarkMode ? darkColor : lightColor;

  return (
    <div className="loading-container">
      <div className="loading-glow"></div>
      <div className="loading-ball"></div>

      <style jsx>{`
        .loading-container {
          display: flex;
          align-items: center;
          justify-content: center;
          position: relative;
          width: 60px;
          height: 60px;
        }

        .loading-ball {
          width: 24px;
          height: 24px;
          border-radius: 50%;
          background: radial-gradient(circle at 30% 30%, #FFFFFF, ${animatorColor});
          animation: pulse-ball 2s infinite ease-in-out;
        }

        .loading-glow {
          position: absolute;
          width: 100%;
          height: 100%;
          border-radius: 50%;
          background-color: ${animatorColor};
          animation: pulse-glow 2s infinite ease-in-out;
        }

        @keyframes pulse-ball {
          0%, 100% {
            transform: scale(1);
          }
          50% {
            transform: scale(0.9);
          }
        }

        @keyframes pulse-glow {
          0%, 100% {
            transform: scale(1);
            opacity: 0.2;
          }
          50% {
            transform: scale(1.6);
            opacity: 0;
          }
        }
      `}</style>
    </div>
  );
};

export default LoadingAnimator;