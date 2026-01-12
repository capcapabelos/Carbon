import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from '@/styles/modals/DataChainingHelpModal.module.css';
import { 
  X, Link2, Sparkles, History, 
  Zap, Fingerprint, CheckCircle2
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
            <Zap size={22} className="text-purple-400" />
            <h3 className={styles.title}>Conexión de Datos</h3>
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

          {/* NUEVO: Ejemplo Visual Antes/Después */}
          <div className={styles.comparisonSection}>
            <div className={styles.comparisonCard}>
              <div className={styles.comparisonBadge} style={{ background: 'rgba(239, 68, 68, 0.2)', color: '#ef4444' }}>
                <X size={12} /> Sin Conexión
              </div>
              <div className={styles.stepExample}>
                <div className={styles.stepLabel}>Paso 1: Crear evento</div>
                <div className={styles.stepOutput}>
                  <CheckCircle2 size={12} className="text-green-400" />
                  <span>→ URL: calendar.google.com/xyz</span>
                </div>
              </div>
              <div className={styles.stepArrow}>↓</div>
              <div className={styles.stepExample}>
                <div className={styles.stepLabel}>Paso 2: Enviar email</div>
                <div className={styles.stepInput}>
                  <span className="text-gray-500 text-xs">body: </span>
                  <span className="text-red-400 text-xs">"¿Dónde está la URL?"</span>
                  <span className="text-xs text-gray-600 ml-2">← Manual 😓</span>
                </div>
              </div>
            </div>

            <div className={styles.comparisonCard}>
              <div className={styles.comparisonBadge} style={{ background: 'rgba(16, 185, 129, 0.2)', color: '#10b981' }}>
                <CheckCircle2 size={12} /> Con Conexión
              </div>
              <div className={styles.stepExample}>
                <div className={styles.stepLabel}>Paso 1: Crear evento</div>
                <div className={styles.stepOutput}>
                  <CheckCircle2 size={12} className="text-green-400" />
                  <span>→ URL: calendar.google.com/xyz</span>
                </div>
              </div>
              <div className={styles.stepArrow}>↓</div>
              <div className={styles.stepExample}>
                <div className={styles.stepLabel}>Paso 2: Enviar email</div>
                <div className={styles.stepInput}>
                  <span className="text-gray-500 text-xs">body: </span>
                  <div className={styles.connectionChipPreview}>
                    <Sparkles size={10} className="text-purple-400" />
                    <span className="text-xs">Paso 1 / URL</span>
                  </div>
                  <span className="text-xs text-green-400 ml-2">← Auto ✨</span>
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
              <p>Pasa texto, URLs o archivos del Paso 1 al Paso 2. Sin copiar y pegar manual.</p>
            </div>

            {/* Feature 2: Time Travel - MEJORADO */}
            <div className={styles.featureCard}>
              <div className={styles.iconCircle} style={{ background: 'rgba(168, 85, 247, 0.15)', color: '#C084FC' }}>
                <History size={18} />
              </div>
              <h4>Memoria No-Lineal</h4>
              <p>
                <strong>Ejemplo real:</strong> Generas un reporte en el Paso 1, 
                y en el Paso 5 necesitas adjuntarlo a un email.{' '}
                <span className="text-purple-400">Conectas Paso 5 → Paso 1 directamente.</span>
              </p>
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

          {/* NUEVA SECCIÓN: Casos de Uso */}
          <div className={styles.useCasesSection}>
            <h3 className={styles.sectionTitle}>¿Cuándo usar conexiones?</h3>
            <div className={styles.useCasesList}>
              <div className={styles.useCase}>
                <div className={styles.useCaseIcon}>📧</div>
                <div>
                  <strong>Emails con contexto:</strong> Incluir enlaces o IDs generados en pasos anteriores
                </div>
              </div>
              <div className={styles.useCase}>
                <div className={styles.useCaseIcon}>📊</div>
                <div>
                  <strong>Reportes encadenados:</strong> Usar datos de búsquedas para crear gráficas o análisis
                </div>
              </div>
              <div className={styles.useCase}>
                <div className={styles.useCaseIcon}>🔗</div>
                <div>
                  <strong>Flujos multi-app:</strong> Pasar IDs entre Asana, Slack, Google Drive, Gmail, etc.
                </div>
              </div>
            </div>
          </div>

          {/* Warning / Pro Tip - MEJORADO */}
          <div className={styles.proTip}>
            <Sparkles size={16} className="text-yellow-400 shrink-0" />
            <p>
              <strong>Importante:</strong> La conexión NO es automática. Si ves el botón{' '}
              <span className={styles.inlineBtn}>
                <Link2 size={10} className="mx-1"/>
                Conectar dato...
              </span>{' '}
              y no lo usas, el siguiente paso NO tendrá acceso a los datos previos.
            </p>
          </div>

        </div>

        {/* Footer */}
        <footer className={styles.footer}>
          <button className={styles.btnPrimary} onClick={onClose}>
            Entendido
          </button>
        </footer>

      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}