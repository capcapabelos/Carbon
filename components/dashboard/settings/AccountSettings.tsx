'use client';

import { useDarkMode } from '@/context/DarkModeContext';
import styles from '@/components/dashboard/ui/AccountSettings.module.css';
import { useState, useEffect } from 'react';
import { useAuth, useUser } from '@clerk/nextjs';
import { motion, useAnimation } from 'framer-motion';
import { useInView } from 'react-intersection-observer';

export default function AccountSettings() {
  const { darkMode } = useDarkMode();
  const { userId } = useAuth();
  const { user } = useUser();

  const [fullName, setFullName] = useState('');
  const [storeName, setStoreName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('owner');
  const [industry, setIndustry] = useState('');
  const [customDomain, setCustomDomain] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [isPasswordChanging, setIsPasswordChanging] = useState(false);
  const [isDomainSaving, setIsDomainSaving] = useState(false);

  // --- Integración Framer Motion ---
  const controls = useAnimation();
  const { ref, inView } = useInView({
    triggerOnce: true,
    threshold: 0.1,
  });

  useEffect(() => {
    if (inView) {
      controls.start('visible');
    }
  }, [controls, inView]);
  // --- Fin Integración Framer Motion ---


  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);

    if (!userId) {
      console.error('❌ No se encontró el userId de Clerk. No se pueden guardar los ajustes de la cuenta.');
      setIsSaving(false);
      return;
    }

    const content = `Full name: ${fullName || '—'}\nStore name: ${storeName || '—'}\nEmail: ${email || '—'}\nRole: ${role}\nIndustry: ${industry || '—'}`;
    const title = `Full name: ${fullName || '—'}, Role: ${role}, Industry: ${industry || '—'}`;

    try {
      // Ruta de API actualizada a /api/brain
      await fetch('/api/brain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: userId,
          storeKey: 'blue', // ¡Cambiado a 'blue' por defecto!
          type: 'text',
          title,
          content,
          fileUrl: null,
          source: 'account-settings',
          category: 'profile',
        }),
      });
      console.log('✅ Ajustes de cuenta guardados exitosamente en la card blue.');
      // Opcional: Añadir un mensaje de éxito al usuario
    } catch (err) {
      console.error('❌ Error al guardar la información de la cuenta:', err);
      // Opcional: Añadir un mensaje de error al usuario
    } finally {
      setIsSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsPasswordChanging(true);

    if (!user) {
      console.error('❌ Objeto de usuario no encontrado. No se puede iniciar el cambio de contraseña.');
      setIsPasswordChanging(false);
      return;
    }

    try {
      console.log('🔗 Redirigiendo al perfil de usuario de Clerk para el cambio de contraseña...');
      // Redirige a tu ruta interna del perfil de usuario
      window.location.assign('/user-profile');
      console.log('✅ Redirección a /user-profile iniciada.');
    } catch (err) {
      console.error('❌ Error durante la redirección para el cambio de contraseña:', err);
    } finally {
      // Como estamos redirigiendo fuera de este componente, no necesitamos establecer
      // isPasswordChanging(false) inmediatamente aquí.
    }
  };

  const handleSaveDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsDomainSaving(true);

    if (!userId) {
      console.error('❌ No se encontró el userId de Clerk. No se puede guardar el dominio personalizado.');
      setIsDomainSaving(false);
      return;
    }

    const content = `Custom Domain: ${customDomain || '—'}`;
    const title = `User Domain: ${customDomain || '—'}`;

    try {
      // Ruta de API actualizada a /api/brain
      await fetch('/api/brain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: userId,
          storeKey: 'blue', // ¡Cambiado a 'blue' por defecto!
          type: 'text',
          title,
          content,
          fileUrl: null,
          source: 'account-settings',
          category: 'domain',
        }),
      });
      console.log('✅ Dominio personalizado guardado exitosamente en la card blue.');
    } catch (err) {
      console.error('❌ Error al guardar el dominio personalizado:', err);
    } finally {
      setIsDomainSaving(false);
    }
  };

  return (
    <motion.div
      ref={ref}
      className={`${styles.container} ${darkMode ? styles.dark : ''}`}
      variants={{
        hidden: { opacity: 0, y: 50 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.6, ease: 'easeOut' } },
      }}
      initial="hidden"
      animate={controls}
    >
      {/* Sección de Ajustes de Cuenta */}
      <h3 className={styles.title}>Cuenta</h3>
      <p className={styles.description}>
        Gestiona tu identidad, información de la tienda y configuración del negocio para personalizar tus asistentes de IA.
      </p>

      <form className={styles.form} onSubmit={handleSaveProfile}>
        <div className={styles.field}>
          <label htmlFor="fullName">Nombre Completo</label>
          <input
            id="fullName"
            placeholder="Ej. Clara Gómez"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="storeName">Nombre de la Tienda o Marca</label>
          <input
            id="storeName"
            placeholder="Ej. Lunática Shop"
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="email">Correo Electrónico</label>
          <input
            id="email"
            type="email"
            placeholder="tu@email.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="role">Tu Rol</label>
          <select id="role" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="owner">Propietario</option>
            <option value="marketing">Marketing</option>
            <option value="designer">Diseñador</option>
            <option value="support">Soporte</option>
          </select>
        </div>

        <div className={styles.field}>
          <label htmlFor="industry">Industria</label>
          <input
            id="industry"
            placeholder="Ej. moda, tecnología..."
            value={industry}
            onChange={(e) => setIndustry(e.target.value)}
          />
        </div>

        <div className={styles.actions}>
          <button type="submit" disabled={isSaving || !userId} style={{ opacity: isSaving || !userId ? 0.6 : 1 }}>
            {isSaving ? 'Guardando...' : 'Guardar Cambios'}
          </button>
        </div>
      </form>

      {/* Separador */}
      <div style={{ borderTop: `1px solid ${darkMode ? '#333' : '#eee'}`, margin: '40px 0' }} />

      {/* Sección de Cambio de Contraseña */}
      <h3 className={styles.title}>Contraseña y Seguridad</h3>
      <p className={styles.description}>
        Actualiza tu contraseña para mantener tu cuenta segura.
      </p>

      <form className={styles.form} onSubmit={handleChangePassword}>
        <div className={styles.field}>
          <button type="submit" disabled={isPasswordChanging || !user} style={{ opacity: isPasswordChanging || !user ? 0.6 : 1 }}>
            {isPasswordChanging ? 'Redirigiendo...' : 'Cambiar Contraseña vía Clerk'}
          </button>
        </div>
        <p className={styles.note}>
          Al hacer clic en "Cambiar Contraseña vía Clerk" serás dirigido a tu perfil de usuario para actualizar tus credenciales.
        </p>
      </form>

      {/* Separador */}
      <div style={{ borderTop: `1px solid ${darkMode ? '#333' : '#eee'}`, margin: '40px 0' }} />

      {/* Sección de Dominio Personalizado */}
      <h3 className={styles.title}>Dominio Personalizado</h3>
      <p className={styles.description}>
        Añade tu dominio personalizado para personalizar el punto de acceso de tu asistente de IA.
      </p>

      <form className={styles.form} onSubmit={handleSaveDomain}>
        <div className={styles.field}>
          <label htmlFor="customDomain">Tu Dominio</label>
          <input
            id="customDomain"
            type="text"
            placeholder="Ej. miempresa.com"
            value={customDomain}
            onChange={(e) => setCustomDomain(e.target.value)}
          />
        </div>

        <div className={styles.actions}>
          <button type="submit" disabled={isDomainSaving || !userId} style={{ opacity: isDomainSaving || !userId ? 0.6 : 1 }}>
            {isDomainSaving ? 'Guardando Dominio...' : 'Guardar Dominio'}
          </button>
        </div>
        <p className={styles.note}>
          Después de guardar, asegúrate de que la configuración de tu DNS esté correctamente configurada para apuntar a nuestros servidores. Consulta nuestra documentación para más detalles.
        </p>
      </form>
    </motion.div>
  );
}
