'use client';

import { motion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { Coffee, Target, Zap, ArrowLeft, Calendar } from 'lucide-react';
import styles from '@/styles/DailyStatus.module.css';

export default function DailyStatusPage() {
    const router = useRouter();

    // Animaciones para los elementos
    const containerVariants = {
        hidden: { opacity: 0 },
        visible: {
            opacity: 1,
            transition: { staggerChildren: 0.15 }
        }
    };

    const itemVariants = {
        hidden: { y: 20, opacity: 0 },
        visible: { y: 0, opacity: 1 }
    };

    return (
        <div className={styles.mainContainer}>
            <motion.div 
                className={styles.contentCard}
                variants={containerVariants}
                initial="hidden"
                animate="visible"
            >
                {/* Botón Volver */}
                <motion.button 
                    onClick={() => router.back()}
                    className={styles.backButton}
                    whileHover={{ x: -5 }}
                >
                    <ArrowLeft size={20} />
                    <span>Volver al Dashboard</span>
                </motion.button>

                {/* Encabezado Visual */}
                <motion.div variants={itemVariants} className={styles.iconWrapper}>
                    <div className={styles.halo}></div>
                    <Coffee className={styles.mainIcon} size={48} />
                </motion.div>

                <motion.h1 variants={itemVariants} className={styles.title}>
                    Tu equipo estratégico está procesando...
                </motion.h1>
                
                <motion.p variants={itemVariants} className={styles.subtitle}>
                    Has completado todas tus interacciones por ahora. Mis algoritmos están analizando tus respuestas para calibrar los próximos pasos de tu negocio.
                </motion.p>

                <hr className={styles.divider} />

                {/* Grid de Estado */}
                <div className={styles.statusGrid}>
                    <motion.div variants={itemVariants} className={styles.statusItem}>
                        <Target className={styles.statusIcon} />
                        <h3>Perfilado</h3>
                        <p>Mapa de negocio actualizado al 85%</p>
                    </motion.div>

                    <motion.div variants={itemVariants} className={styles.statusItem}>
                        <Zap className={styles.statusIcon} />
                        <h3>Insights</h3>
                        <p>Próxima idea disruptiva en camino</p>
                    </motion.div>

                    <motion.div variants={itemVariants} className={styles.statusItem}>
                        <Calendar className={styles.statusIcon} />
                        <h3>Siguiente sesión</h3>
                        <p>Vuelve en unas horas para nuevos retos</p>
                    </motion.div>
                </div>

                {/* Footer / CTA */}
                <motion.div variants={itemVariants} className={styles.footer}>
                    <p>Mientras tanto, puedes revisar tu historial de hechos o seguir operando tu negocio con los insights actuales.</p>
                    <button 
                        onClick={() => router.push('/dashboard/brain')}
                        className={styles.primaryButton}
                    >
                        Revisar mi Base de Conocimiento
                    </button>
                </motion.div>
            </motion.div>
        </div>
    );
}