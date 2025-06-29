'use client';

import React, { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import styles from '@/components/dashboard/ui/GeneralSettings.module.css';
import { useUser } from '@clerk/nextjs';
import { motion, useAnimationControls } from 'framer-motion';
import { useInView } from 'react-intersection-observer';

const GeneralSettings = () => {
  const { darkMode } = useDarkMode(); // toggleDarkMode ya no es necesario aquí si no se manipula el tema desde este componente.
  const { language, setLanguage, t, translationsLoaded } = useLanguage();
  const { user, isLoaded } = useUser();

  const controls = useAnimationControls();
  const { ref, inView } = useInView({
    triggerOnce: true,
    threshold: 0.1,
  });

  useEffect(() => {
    if (inView) {
      controls.start('visible');
    }
  }, [controls, inView]);

  const [storeKey, setStoreKey] = useState('blue');

  const [userName, setUserName] = useState(user?.fullName || user?.firstName || '');
  const [userRole, setUserRole] = useState('owner');
  const [userIndustry, setUserIndustry] = useState('');

  const [workspaceName, setWorkspaceName] = useState('Mi Tienda Online SaaS');
  const [timezone, setTimezone] = useState('Europe/London (GMT+01:00)');
  // interfaceTheme y setInterfaceTheme ya no son necesarios si no hay un selector de tema aquí.
  // const [interfaceTheme, setInterfaceTheme] = useState(darkMode ? 'Dark' : 'Light'); 

  const [message, setMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // El useEffect que sincronizaba interfaceTheme con darkMode ya no es necesario.
  // useEffect(() => {
  //   setInterfaceTheme(darkMode ? 'Dark' : 'Light');
  // }, [darkMode]);

  // Actualiza userName si el usuario de Clerk cambia o se carga
  useEffect(() => {
    if (isLoaded && user) {
      setUserName(user.fullName || user.firstName || '');
    }
  }, [isLoaded, user]);

  // Lógica para cargar ajustes del usuario desde la API.
  useEffect(() => {
    const loadUserSettings = async () => {
      if (isLoaded && user?.id) {
        try {
          const response = await fetch(`/api/brain?userId=${user.id}&storeKey=${storeKey}`);
          const data = await response.json();

          if (response.ok) {
            const settingsItem = data.items.find(
              (item: any) => item.source === 'general-settings' && item.type === 'text'
            );
            if (settingsItem && settingsItem.content) {
              const parsedContent = JSON.parse(settingsItem.content);
              setWorkspaceName(parsedContent.workspaceName || 'Mi Tienda Online SaaS');
              setUserName(parsedContent.userName || user?.fullName || user?.firstName || '');
              setUserRole(parsedContent.userRole || 'owner');
              setUserIndustry(parsedContent.userIndustry || '');
              setTimezone(parsedContent.timezone || 'Europe/London (GMT+01:00)');
              setLanguage(parsedContent.language || 'es');

              // La lógica para cargar y sincronizar el tema de interfaz ya no es necesaria aquí.
              // const loadedTheme = parsedContent.interfaceTheme;
              // if (loadedTheme) {
              //   if ((loadedTheme === 'Dark' && !darkMode) || (loadedTheme === 'Light' && darkMode)) {
              //     toggleDarkMode();
              //   }
              // }
            }
          } else {
            console.error('Error loading user settings:', data?.error || 'Unknown error');
          }
        } catch (error) {
          console.error('Network error loading user settings:', error);
        }
      }
    };
    // Las dependencias 'darkMode' y 'toggleDarkMode' ya no son necesarias.
    // Esto previene re-ejecuciones de la carga de ajustes cuando el modo oscuro cambia.
    loadUserSettings();
  }, [isLoaded, user?.id, storeKey, setLanguage]); 

  const handleLanguageChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setLanguage(e.target.value);
  };

  // handleInterfaceThemeChange y su lógica ya no son necesarios.
  // const handleInterfaceThemeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
  //   const newTheme = e.target.value;
  //   setInterfaceTheme(newTheme);
  //   if ((newTheme === 'Dark' && !darkMode) || (newTheme === 'Light' && darkMode)) {
  //     toggleDarkMode();
  //   }
  // };

  const handleSaveChanges = async () => {
    setIsSaving(true);
    setMessage('');

    if (!isLoaded || !user?.id) {
      setMessage(t('generalSettings.errorMessage') + ' Usuario no autenticado o ID no disponible.');
      setIsSaving(false);
      console.error('Error: User not loaded or user.id is null/undefined.');
      return;
    }

    const settingsData = {
      workspaceName,
      userName,
      userRole,
      userIndustry,
      language,
      timezone,
      // interfaceTheme ya no se guarda desde aquí si no se selecciona en el UI.
      // Si el tema debe guardarse, debería obtenerse directamente de `darkMode`
      // o desde el contexto de DarkModeContext si es que hay un lugar para cambiarlo
      // en otra parte de la aplicación.
      // interfaceTheme: darkMode ? 'Dark' : 'Light', // Opcional: guardar el estado actual del darkMode global
    };

    try {
      const response = await fetch('/api/brain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: user.id,
          storeKey,
          title: `User Settings for ${user.id}`,
          content: JSON.stringify(settingsData),
          category: 'settings',
          type: 'text',
          source: 'general-settings',
        }),
      });

      const data = await response.json();

      if (response.ok) {
        setMessage(t('generalSettings.successMessage'));
        console.log('Settings saved:', data.item);
      } else {
        setMessage(`${t('generalSettings.errorMessage')} ${data?.error || 'Desconocido'}`);
        console.error('Error al guardar ajustes:', data?.error || 'Desconocido');
      }
    } catch (error) {
      setMessage(t('generalSettings.errorMessage') + ' Error de red o del servidor.');
      console.error('Error en la llamada a la API:', error);
    } finally {
      setIsSaving(false);
    }
  };

  if (!translationsLoaded || !isLoaded) {
    return (
      <div className={`${styles.container} ${darkMode ? styles.dark : styles.light}`} style={{ textAlign: 'center', padding: '2rem' }}>
        Cargando ajustes y datos de usuario...
      </div>
    );
  }

  if (!user) {
    return (
      <div className={`${styles.container} ${darkMode ? styles.dark : styles.light}`} style={{ textAlign: 'center', padding: '2rem' }}>
        {t('generalSettings.errorMessage')} Por favor, inicia sesión para acceder a los ajustes.
      </div>
    );
  }

  return (
    <motion.div
      ref={ref}
      className={`${styles.container} ${darkMode ? styles.dark : styles.light}`}
      variants={{
        hidden: { opacity: 0, y: 50 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.6, ease: 'easeOut' } },
      }}
      initial="hidden"
      animate={controls}
    >
      <h1 className={`${styles.title} ${darkMode ? styles.dark : styles.light}`}>
        {t('generalSettings.title')}
      </h1>
      <p className={`${styles.description} ${darkMode ? styles.dark : styles.light}`}>
        {t('generalSettings.description')}
      </p>

      <div className="space-y-6">
        <div className={styles.formGroup}>
          <label htmlFor="userName" className={`${styles.label} ${darkMode ? styles.dark : styles.light}`}>
            {t('generalSettings.userNameLabel') || 'Tu Nombre Completo'}
          </label>
          <input
            type="text"
            id="userName"
            className={`${styles.input} ${darkMode ? styles.dark : styles.light}`}
            value={userName}
            onChange={(e) => setUserName(e.target.value)}
            placeholder={user?.fullName || ''}
          />
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="userRole" className={`${styles.label} ${darkMode ? styles.dark : styles.light}`}>
            {t('generalSettings.userRoleLabel') || 'Tu Rol en la Empresa'}
          </label>
          <input
            type="text"
            id="userRole"
            className={`${styles.input} ${darkMode ? styles.dark : styles.light}`}
            value={userRole}
            onChange={(e) => setUserRole(e.target.value)}
            placeholder="Ej: Owner, Marketing Manager, Developer"
          />
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="userIndustry" className={`${styles.label} ${darkMode ? styles.dark : styles.light}`}>
            {t('generalSettings.userIndustryLabel') || 'Industria de tu Negocio'}
          </label>
          <input
            type="text"
            id="userIndustry"
            className={`${styles.input} ${darkMode ? styles.dark : styles.light}`}
            value={userIndustry}
            onChange={(e) => setUserIndustry(e.target.value)}
            placeholder="Ej: Moda, Tecnología, Alimentación"
          />
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="workspaceName" className={`${styles.label} ${darkMode ? styles.dark : styles.light}`}>
            {t('generalSettings.workspaceNameLabel')}
          </label>
          <input
            type="text"
            id="workspaceName"
            className={`${styles.input} ${darkMode ? styles.dark : styles.light}`}
            value={workspaceName}
            onChange={(e) => setWorkspaceName(e.target.value)}
          />
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="language" className={`${styles.label} ${darkMode ? styles.dark : styles.light}`}>
            {t('generalSettings.languageLabel')}
          </label>
          <select
            id="language"
            className={`${styles.select} ${darkMode ? styles.dark : styles.light}`}
            value={language}
            onChange={handleLanguageChange}
          >
            <option value="es">Español (ES)</option>
            <option value="en">English (US)</option>
          </select>
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="timezone" className={`${styles.label} ${darkMode ? styles.dark : styles.light}`}>
            {t('generalSettings.timezoneLabel')}
          </label>
          <select
            id="timezone"
            className={`${styles.select} ${darkMode ? styles.dark : styles.light}`}
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
          >
            <option>Europe/London (GMT+01:00)</option>
            <option>America/New_York (GMT-04:00)</option>
          </select>
        </div>

        {/* La sección de Tema de Interfaz ha sido eliminada */}
        
      </div>

      {message && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.3 }}
          className={`mt-6 p-3 rounded-md text-center ${message.includes('Error') ? 'bg-red-600' : 'bg-green-600'} text-white`}
        >
          {message}
        </motion.div>
      )}

      <div className={styles.buttonContainer}>
        <button
          type="button"
          className={`${styles.button} ${styles.secondaryButton} ${darkMode ? styles.dark : styles.light}`}
          onClick={() => {
            setMessage('');
            const storedLanguage = localStorage.getItem('userLanguage');
            if (storedLanguage) {
              setLanguage(storedLanguage);
            }
            // setInterfaceTheme(darkMode ? 'Dark' : 'Light'); // Ya no es necesario
          }}
        >
          {t('generalSettings.cancel')}
        </button>
        <button
          type="button"
          className={`${styles.button} ${styles.primaryButton}`}
          onClick={handleSaveChanges}
          disabled={isSaving}
        >
          {isSaving ? t('generalSettings.saving') : t('generalSettings.saveChanges')}
        </button>
      </div>
    </motion.div>
  );
};

export default GeneralSettings;