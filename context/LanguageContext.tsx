'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

// Define el tipo para las traducciones
type Translations = {
  [key: string]: any; // Permite objetos anidados
};

type LanguageContextType = {
  language: string;
  setLanguage: (lang: string) => void;
  t: (key: string, variables?: Record<string, string | number>) => string; // Función de traducción
  translationsLoaded: boolean; // Para saber si las traducciones están cargadas
};

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState('es'); // Idioma por defecto
  const [translations, setTranslations] = useState<Translations>({});
  const [translationsLoaded, setTranslationsLoaded] = useState(false);

  // Carga el idioma guardado al iniciar.
  // typeof navigator !== 'undefined' para asegurar que corre solo en el cliente.
  useEffect(() => {
    const storedLang = localStorage.getItem('userLanguage');
    const initialLang = storedLang || (typeof navigator !== 'undefined' ? navigator.language.split('-')[0] : 'es') || 'es';
    setLanguageState(initialLang);
  }, []);

  // Carga las traducciones cuando cambia el idioma
  useEffect(() => {
    const loadTranslations = async () => {
      setTranslationsLoaded(false);
      try {
        const response = await fetch(`/locales/${language}.json`);
        if (!response.ok) {
          // Puedes dejar este warning si te ayuda a saber si un idioma no se cargó
          console.warn(`No translations found for ${language}, falling back to 'es'.`);
          const fallbackResponse = await fetch('/locales/es.json');
          const fallbackData = await fallbackResponse.json();
          setTranslations(fallbackData);
          setLanguageState('es');
        } else {
          const data = await response.json();
          setTranslations(data);
        }
      } catch (error) {
        console.error('Error loading translations:', error);
        try {
          const fallbackResponse = await fetch('/locales/es.json');
          const fallbackData = await fallbackResponse.json();
          setTranslations(fallbackData);
          setLanguageState('es');
        } catch (fallbackError) {
          console.error('Failed to load fallback translations:', fallbackError);
        }
      } finally {
        setTranslationsLoaded(true);
      }
    };

    loadTranslations();
  }, [language]);

  const setLanguage = useCallback((lang: string) => {
    setLanguageState(lang);
    localStorage.setItem('userLanguage', lang);
  }, []);

  // Función de traducción
  const t = useCallback((key: string, variables?: Record<string, string | number>): string => {
    // Aquí puedes comentar o eliminar los console.log de depuración si ya no los necesitas.
    // console.log(`[DEBUG] Intentando traducir clave: "${key}"`);
    // console.log('[DEBUG] Objeto de traducciones actual:', translations);

    const keys = key.split('.');
    let translatedText: any = translations;
    for (const k of keys) {
      if (translatedText && typeof translatedText === 'object' && k in translatedText) {
        translatedText = translatedText[k];
      } else {
        // --- CAMBIO CLAVE AQUÍ: Hemos eliminado la condición `translationsLoaded`
        // --- y el `console.warn` para no mostrar avisos cuando no se encuentra una clave.
        return key; // Retorna la clave si no se encuentra la traducción
      }
    }

    if (typeof translatedText === 'string') {
      if (variables) {
        for (const varKey in variables) {
          translatedText = translatedText.replace(`{${varKey}}`, String(variables[varKey]));
        }
      }
      return translatedText;
    }

    return key;
  }, [translations]); // Quitamos translationsLoaded de las dependencias si no se usa para el warning.

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t, translationsLoaded }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
}