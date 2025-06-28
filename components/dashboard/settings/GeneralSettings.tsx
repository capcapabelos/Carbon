'use client';

import React, { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import styles from '@/components/dashboard/ui/GeneralSettings.module.css';
import { useUser } from '@clerk/nextjs';
import { motion, useAnimationControls } from 'framer-motion';
import { useInView } from 'react-intersection-observer';

const GeneralSettings = () => {
  const { darkMode, toggleDarkMode } = useDarkMode();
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

  // ✅ CAMBIO 1: storeKey inicializado a 'blue'
  const [storeKey, setStoreKey] = useState('blue');

  // Nuevos estados para información personal del usuario
  const [userName, setUserName] = useState(user?.fullName || user?.firstName || ''); // Desde Clerk
  const [userRole, setUserRole] = useState('owner'); // Valor por defecto o cargado
  const [userIndustry, setUserIndustry] = useState(''); // Valor por defecto o cargado

  const [workspaceName, setWorkspaceName] = useState('Mi Tienda Online SaaS');
  const [timezone, setTimezone] = useState('Europe/London (GMT+01:00)');
  const [interfaceTheme, setInterfaceTheme] = useState(darkMode ? 'Dark' : 'Light');

  const [message, setMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setInterfaceTheme(darkMode ? 'Dark' : 'Light');
  }, [darkMode]);

  // Actualiza userName si el usuario de Clerk cambia o se carga
  useEffect(() => {
    if (isLoaded && user) {
      setUserName(user.fullName || user.firstName || '');
      // Aquí podrías cargar userRole y userIndustry si los tuvieras guardados previamente
      // en el brain, similar a como carga los otros settings.
    }
  }, [isLoaded, user]);


  useEffect(() => {
    // Lógica para cargar ajustes del usuario (si los hubiera en el backend, vinculados al userId)
    // Ahora cargaría todos los campos (workspaceName, userName, userRole, userIndustry, etc.)
    // de un único item con source = 'general-settings'
    const loadUserSettings = async () => {
      if (isLoaded && user?.id) {
        try {
          const response = await fetch(`/api/brain?userId=${user.id}&storeKey=${storeKey}`);
          if (response.ok) {
            const data = await response.json();
            const settingsItem = data.items.find((item: any) => item.source === 'general-settings' && item.type === 'text');
            if (settingsItem && settingsItem.content) {
              const parsedContent = JSON.parse(settingsItem.content);
              setWorkspaceName(parsedContent.workspaceName || 'Mi Tienda Online SaaS');
              setUserName(parsedContent.userName || user?.fullName || user?.firstName || '');
              setUserRole(parsedContent.userRole || 'owner');
              setUserIndustry(parsedContent.userIndustry || '');
              setTimezone(parsedContent.timezone || 'Europe/London (GMT+01:00)');
              setLanguage(parsedContent.language || 'es'); // Asumiendo que el contexto de idioma tiene un setLanguage
              setInterfaceTheme(parsedContent.interfaceTheme || (darkMode ? 'Dark' : 'Light'));
              if ((parsedContent.interfaceTheme === 'Dark' && !darkMode) || (parsedContent.interfaceTheme === 'Light' && darkMode)) {
                toggleDarkMode(); // Asegura que el tema visual se sincronice con el cargado
              }
            }
          } else {
            console.error('Error loading user settings:', data.error);
          }
        } catch (error) {
          console.error('Network error loading user settings:', error);
        }
      }
    };
    loadUserSettings();
  }, [isLoaded, user?.id, storeKey, darkMode, toggleDarkMode, setLanguage]); // Asegúrate de incluir todas las dependencias necesarias


  const handleLanguageChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newLanguage = e.target.value;
    setLanguage(newLanguage);
  };

  const handleInterfaceThemeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newTheme = e.target.value;
    setInterfaceTheme(newTheme);
    if ((newTheme === 'Dark' && !darkMode) || (newTheme === 'Light' && darkMode)) {
      toggleDarkMode();
    }
  };

  const handleSaveChanges = async () => {
    setIsSaving(true);
    setMessage('');

    if (!isLoaded || !user || !user.id) {
      setMessage(t('generalSettings.errorMessage') + ' Usuario no autenticado o ID no disponible.');
      setIsSaving(false);
      console.error('Error: User not loaded or user.id is null/undefined.');
      return;
    }

    // ✅ CAMBIO 3: Incluir todos los nuevos campos en settingsData
    const settingsData = {
      workspaceName,
      userName, // Nuevo
      userRole, // Nuevo
      userIndustry, // Nuevo
      language,
      timezone,
      interfaceTheme,
    };

    const contentToSave = JSON.stringify(settingsData);
    // Un título que sea único y descriptivo para el "item" en el brain
    const titleToSave = `User Settings for ${user.id}`;
    const categoryToSave = 'settings';
    const typeToSave = 'text';
    const sourceToSave = 'general-settings'; // ✅ Asegura que el 'source' sea consistente

    try {
      // ✅ CAMBIO 4: Apuntar a la ruta correcta /api/brain
      const response = await fetch('/api/brain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          userId: user.id,
          storeKey, // Ahora es 'blue'
          title: titleToSave,
          content: contentToSave,
          category: categoryToSave,
          type: typeToSave,
          source: sourceToSave, // ✅ Usar el source definido
        }),
      });

      const data = await response.json();

      if (response.ok) {
        setMessage(t('generalSettings.successMessage'));
        console.log('Ajustes guardados en el Brain AI:', data.item);
        // Opcional: Recargar la página o actualizar el estado global si es necesario
      } else {
        setMessage(`${t('generalSettings.errorMessage')} ${data.error || 'Desconocido'}`);
        console.error('Error al guardar ajustes:', data.error);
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
      <div className={`${styles.container} ${darkMode ? styles.dark : styles.light}`} style={{textAlign: 'center', padding: '2rem'}}>
        Cargando ajustes y datos de usuario...
      </div>
    );
  }

  if (!user) {
    return (
      <div className={`${styles.container} ${darkMode ? styles.dark : styles.light}`} style={{textAlign: 'center', padding: '2rem'}}>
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
        {/* NUEVO: Campo para Nombre del Usuario */}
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
            placeholder={user?.fullName || ''} // Sugerir el nombre de Clerk
          />
        </div>

        {/* NUEVO: Campo para Rol del Usuario */}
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

        {/* NUEVO: Campo para Industria del Usuario */}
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

        {/* Existing fields below */}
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

        <div className={styles.formGroup}>
          <label htmlFor="interfaceTheme" className={`${styles.label} ${darkMode ? styles.dark : styles.light}`}>
            {t('generalSettings.interfaceThemeLabel')}
          </label>
          <select
            id="interfaceTheme"
            className={`${styles.select} ${darkMode ? styles.dark : styles.light}`}
            value={interfaceTheme}
            onChange={handleInterfaceThemeChange}
          >
            <option value="Dark">Dark</option>
            <option value="Light">Light</option>
          </select>
        </div>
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
            setInterfaceTheme(darkMode ? 'Dark' : 'Light');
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