import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from '@/styles/modals/DataChainingHelpModal.module.css';
import { 
  X, Link2, Sparkles, BrainCircuit, 
  ArrowRight, History, Fingerprint 
} from 'lucide-react';

interface DataChainingHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function DataChainingHelpModal({ isOpen, onClose }: DataChainingHelpModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  if (!isOpen || !mounted) return null;

  const modalContent = (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        
        {/* Header Minimalista */}
        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <BrainCircuit size={22} className="text-purple-400" />
            <h3 className={styles.title}>Arquitectura de Memoria</h3>
          </div>
          <button className={styles.closeBtn} onClick={onClose}>
            <X size={20} />
          </button>
        </header>

        {/* Body Narrativo */}
        <div className={styles.body}>
          
          {/* Hero: El Concepto */}
          <div className={styles.heroSection}>
            <h2 className={styles.heroTitle}>Da consciencia a tu Workflow.</h2>
            <p className={styles.heroText}>
              Por defecto, cada paso es una isla solitaria. No sabe lo que ocurrió antes.
              <br/>
              <strong>Tú debes construir los puentes.</strong> Al conectar datos, transformas una lista de tareas en una mente colectiva.
            </p>
          </div>

          {/* Visualización de la Acción (The "How-To") */}
          <div className={styles.visualGuide}>
            <div className={styles.visualGuideLabel}>Busca este interruptor en cada campo:</div>
            <div className={styles.fakeInterface}>
              <div className={styles.fakeInput}>
                <span className="text-gray-500">Escribir prompt...</span>
                <div className={styles.fakeLinkBtn}>
                  <Link2 size={12} />
                  <span>Conectar dato...</span>
                </div>
              </div>
            </div>
          </div>

          <div className={styles.divider} />

          {/* Features Grid (Apple Style) */}
          <div className={styles.featuresGrid}>
            
            {/* Feature 1: Continuidad */}
            <div className={styles.featureCard}>
              <div className={styles.iconCircle} style={{ background: 'rgba(59, 130, 246, 0.15)', color: '#60A5FA' }}>
                <Link2 size={18} />
              </div>
              <h4>El Hilo Conductor</h4>
              <p>Pasa el texto generado, una URL o un archivo del Paso 1 al Paso 2. Sin copiar y pegar manual.</p>
            </div>

            {/* Feature 2: Time Travel (Tu petición del Paso 4 -> 1) */}
            <div className={styles.featureCard}>
              <div className={styles.iconCircle} style={{ background: 'rgba(168, 85, 247, 0.15)', color: '#C084FC' }}>
                <History size={18} />
              </div>
              <h4>Acceso Total</h4>
              <p>¿Estás en el <strong>Paso 4</strong> pero necesitas un dato del <strong>Paso 1</strong>? Puedes hacerlo. La memoria es global, no solo secuencial.</p>
            </div>

            {/* Feature 3: Identidad */}
            <div className={styles.featureCard}>
              <div className={styles.iconCircle} style={{ background: 'rgba(236, 72, 153, 0.15)', color: '#F472B6' }}>
                <Fingerprint size={18} />
              </div>
              <h4>Precisión Quirúrgica</h4>
              <p>Usa IDs técnicos para conectar bases de datos o sistemas externos con exactitud milimétrica.</p>
            </div>

          </div>

          {/* Warning / Pro Tip */}
          <div className={styles.proTip}>
            <Sparkles size={16} className="text-yellow-400 shrink-0" />
            <p>
              <strong>Recuerda:</strong> Si no conectas manualmente los cables azulados <Link2 size={10} className="inline mx-1"/>, el siguiente paso estará ciego.
            </p>
          </div>

        </div>

        {/* Footer */}
        <footer className={styles.footer}>
          <button className={styles.btnPrimary} onClick={onClose}>
            Entendido, soy el arquitecto
          </button>
        </footer>

      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}