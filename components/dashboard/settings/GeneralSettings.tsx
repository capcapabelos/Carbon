'use client';

import React, { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import styles from '@/components/dashboard/ui/GeneralSettings.module.css';
import { useUser } from '@clerk/nextjs';
import { motion, useAnimationControls } from 'framer-motion';
import { useInView } from 'react-intersection-observer';

const GeneralSettings = () => {
  const { darkMode } = useDarkMode();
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

  const [storeKey] = useState('blue');

  const [userName, setUserName] = useState('');
  const [userRole, setUserRole] = useState('');
  const [userIndustry, setUserIndustry] = useState('');

  const [workspaceName, setWorkspaceName] = useState('');
  const [timezone, setTimezone] = useState('Europe/London (GMT+01:00)');
  const [message, setMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // --- Lógica de los Placeholders Animados ---
  const nameExamples = ['William', 'Jeff', 'Maria'];
  const roleExamples = ['Owner', 'CEO', 'Marketing Manager'];
  const industryExamples = ['Moda', 'Tecnología', 'Restaurante'];
  const businessExamples = ['La Dolce Vita', 'Pizzeria Bellagio', 'Coffee & Canvas', 'Boutique Le Rêve'];

  const [animatedName, setAnimatedName] = useState('');
  const [animatedRole, setAnimatedRole] = useState('');
  const [animatedIndustry, setAnimatedIndustry] = useState('');
  const [animatedBusinessName, setAnimatedBusinessName] = useState('');
  
  const [nameIndex, setNameIndex] = useState(0);
  const [roleIndex, setRoleIndex] = useState(0);
  const [industryIndex, setIndustryIndex] = useState(0);
  const [businessNameIndex, setBusinessNameIndex] = useState(0);

  // UseEffect para el placeholder de 'What's your name?'
  useEffect(() => {
    if (!userName) {
      const currentText = nameExamples[nameIndex];
      let charIndex = 0;
      const typingInterval = setInterval(() => {
        if (charIndex <= currentText.length) {
          setAnimatedName(currentText.substring(0, charIndex));
          charIndex += 1;
        } else {
          clearInterval(typingInterval);
          const timeout = setTimeout(() => {
            setAnimatedName('');
            setNameIndex((prevIndex) => (prevIndex + 1) % nameExamples.length);
          }, 2000);
          return () => clearTimeout(timeout);
        }
      }, 100);
      return () => clearInterval(typingInterval);
    }
  }, [userName, nameIndex]);

  // UseEffect para el placeholder de 'What's your role?'
  useEffect(() => {
    if (!userRole) {
      const currentText = roleExamples[roleIndex];
      let charIndex = 0;
      const typingInterval = setInterval(() => {
        if (charIndex <= currentText.length) {
          setAnimatedRole(currentText.substring(0, charIndex));
          charIndex += 1;
        } else {
          clearInterval(typingInterval);
          const timeout = setTimeout(() => {
            setAnimatedRole('');
            setRoleIndex((prevIndex) => (prevIndex + 1) % roleExamples.length);
          }, 2000);
          return () => clearTimeout(timeout);
        }
      }, 100);
      return () => clearInterval(typingInterval);
    }
  }, [userRole, roleIndex]);

  // UseEffect para el placeholder de 'Industry'
  useEffect(() => {
    if (!userIndustry) {
      const currentText = industryExamples[industryIndex];
      let charIndex = 0;
      const typingInterval = setInterval(() => {
        if (charIndex <= currentText.length) {
          setAnimatedIndustry(currentText.substring(0, charIndex));
          charIndex += 1;
        } else {
          clearInterval(typingInterval);
          const timeout = setTimeout(() => {
            setAnimatedIndustry('');
            setIndustryIndex((prevIndex) => (prevIndex + 1) % industryExamples.length);
          }, 2000);
          return () => clearTimeout(timeout);
        }
      }, 100);
      return () => clearInterval(typingInterval);
    }
  }, [userIndustry, industryIndex]);

  // UseEffect para el placeholder de 'Business Name'
  useEffect(() => {
    if (!workspaceName) {
      const currentText = businessExamples[businessNameIndex];
      let charIndex = 0;
      const typingInterval = setInterval(() => {
        if (charIndex <= currentText.length) {
          setAnimatedBusinessName(currentText.substring(0, charIndex));
          charIndex += 1;
        } else {
          clearInterval(typingInterval);
          const timeout = setTimeout(() => {
            setAnimatedBusinessName('');
            setBusinessNameIndex((prevIndex) => (prevIndex + 1) % businessExamples.length);
          }, 2000);
          return () => clearTimeout(timeout);
        }
      }, 100);
      return () => clearInterval(typingInterval);
    }
  }, [workspaceName, businessNameIndex]);

  // --- Fin de la Lógica de Placeholders ---
  
  // Lógica para cargar ajustes del usuario desde la API.
  useEffect(() => {
    const loadUserSettings = async () => {
      if (isLoaded && user?.id) {
        try {
          const response = await fetch(`/api/brain?userId=${user.id}&storeKey=${storeKey}`);
          const data = await response.json();

          if (response.ok) {
            // Corrección del error de tipo de TypeScript
            const settingsItem = data.items.find((item: { source: string; type: string; content?: string }) =>
              item.source === 'general-settings' && item.type === 'text'
            );

            if (settingsItem && settingsItem.content) {
              const parsedContent = JSON.parse(settingsItem.content);
              setWorkspaceName(parsedContent.workspaceName || '');
              setUserName(parsedContent.userName || '');
              setUserRole(parsedContent.userRole || '');
              setUserIndustry(parsedContent.userIndustry || '');
              setTimezone(parsedContent.timezone || 'Europe/London (GMT+01:00)');
              setLanguage(parsedContent.language || 'es');
            }
          } else {
            console.error('Error loading user settings:', data?.error || 'Unknown error');
          }
        } catch (error) {
          console.error('Network error loading user settings:', error);
        }
      }
    };
    loadUserSettings();
  }, [isLoaded, user?.id, storeKey, setLanguage]);
//@ts-ignore

  const handleLanguageChange = (e) => {
    setLanguage(e.target.value);
  };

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
        {/* Input de Nombre con placeholder animado */}
        <div className={styles.formGroup}>
          <label htmlFor="userName" className={`${styles.label} ${darkMode ? styles.dark : styles.light}`}>
            {t("What's your name?") || 'Tu Nombre Completo'}
          </label>
          <div className={styles.inputContainer}>
            {!userName && (
              <motion.div
                className={`${styles.animatedPlaceholder} ${darkMode ? styles.dark : styles.light}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.5 }}
              >
                {animatedName}
              </motion.div>
            )}
            <input
              type="text"
              id="userName"
              className={`${styles.input} ${darkMode ? styles.dark : styles.light}`}
              value={userName}
              onChange={(e) => setUserName(e.target.value)}
              placeholder=""
            />
          </div>
        </div>

        {/* Input de Rol con placeholder animado */}
        <div className={styles.formGroup}>
          <label htmlFor="userRole" className={`${styles.label} ${darkMode ? styles.dark : styles.light}`}>
            {t("What's your role?") || 'Tu Rol en la Empresa'}
          </label>
          <div className={styles.inputContainer}>
            {!userRole && (
              <motion.div
                className={`${styles.animatedPlaceholder} ${darkMode ? styles.dark : styles.light}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.5 }}
              >
                {animatedRole}
              </motion.div>
            )}
            <input
              type="text"
              id="userRole"
              className={`${styles.input} ${darkMode ? styles.dark : styles.light}`}
              value={userRole}
              onChange={(e) => setUserRole(e.target.value)}
              placeholder=""
            />
          </div>
        </div>

        {/* Input de Industria con placeholder animado */}
        <div className={styles.formGroup}>
          <label htmlFor="userIndustry" className={`${styles.label} ${darkMode ? styles.dark : styles.light}`}>
            {t('Industry') || 'Industria de tu Negocio'}
          </label>
          <div className={styles.inputContainer}>
            {!userIndustry && (
              <motion.div
                className={`${styles.animatedPlaceholder} ${darkMode ? styles.dark : styles.light}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.5 }}
              >
                {animatedIndustry}
              </motion.div>
            )}
            <input
              type="text"
              id="userIndustry"
              className={`${styles.input} ${darkMode ? styles.dark : styles.light}`}
              value={userIndustry}
              onChange={(e) => setUserIndustry(e.target.value)}
              placeholder=""
            />
          </div>
        </div>

        {/* Input de Business Name con placeholder animado */}
        <div className={styles.formGroup}>
          <label htmlFor="workspaceName" className={`${styles.label} ${darkMode ? styles.dark : styles.light}`}>
            {t('Business Name')}
          </label>
          <div className={styles.inputContainer}>
            {!workspaceName && (
              <motion.div
                className={`${styles.animatedPlaceholder} ${darkMode ? styles.dark : styles.light}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.5 }}
              >
                {animatedBusinessName}
              </motion.div>
            )}
            <input
              type="text"
              id="workspaceName"
              className={`${styles.input} ${darkMode ? styles.dark : styles.light}`}
              value={workspaceName}
              onChange={(e) => setWorkspaceName(e.target.value)}
              placeholder=""
            />
          </div>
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