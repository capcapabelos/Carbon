'use client'; // Marca este componente como un Client Component

import React, { useState } from 'react';
import styles from '@/styles/Suggestions.module.css'; // Importa el módulo CSS

// Define la interfaz para los datos del formulario de sugerencias
interface SuggestionFormData {
  name: string;
  email: string;
  category: string; // Añadimos categoría para el ejemplo
  suggestion: string;
}

// Interfaz para una sugerencia existente (ejemplo)
interface ExistingSuggestion {
  id: string;
  category: string;
  content: string;
  status: 'Pendiente' | 'En Progreso' | 'Completado';
  votes: number;
  comments: number;
}

export default function SuggestionsPage() {
  const [formData, setFormData] = useState<SuggestionFormData>({
    name: '',
    email: '',
    category: 'feature', // Valor por defecto
    suggestion: '',
  });
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);

  // Datos de ejemplo para sugerencias existentes (en una aplicación real vendrían de una API)
  const [existingSuggestions, setExistingSuggestions] = useState<ExistingSuggestion[]>([
    {
      id: '1',
      category: 'Nueva Función',
      content: 'Me gustaría una integración con Google Calendar para gestionar eventos.',
      status: 'Pendiente',
      votes: 45,
      comments: 12,
    },
    {
      id: '2',
      category: 'Mejora UI/UX',
      content: 'El menú de navegación podría ser más intuitivo en dispositivos móviles.',
      status: 'En Progreso',
      votes: 30,
      comments: 8,
    },
    {
      id: '3',
      category: 'Integración',
      content: 'Sería genial tener soporte para la importación de datos desde Notion.',
      status: 'Completado',
      votes: 60,
      comments: 20,
    },
    {
      id: '4',
      category: 'Rendimiento',
      content: 'La carga inicial de la aplicación es un poco lenta, ¿se puede optimizar?',
      status: 'Pendiente',
      votes: 22,
      comments: 5,
    },
  ]);

  // Maneja los cambios en los campos del formulario
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData((prevData) => ({
      ...prevData,
      [name]: value,
    }));
  };

  // Maneja el envío del formulario
  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitMessage(null);

    // Validación básica
    if (!formData.suggestion.trim()) {
      setSubmitMessage('Por favor, escribe tu sugerencia antes de enviarla.');
      setIsSubmitting(false);
      return;
    }

    try {
      // ESTA ES LA PARTE CLAVE: La llamada fetch real a tu API de backend
      const response = await fetch('/api/suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Ha ocurrido un error inesperado.');
      }

      setSubmitMessage('¡Gracias por tu sugerencia! La hemos recibido.');
      setFormData({ name: '', email: '', category: 'feature', suggestion: '' }); // Limpiar el formulario

      // Opcional: Añadir la sugerencia a la lista de sugerencias existentes para mostrarla
      // Esto sería más robusto si lo trajeras del backend después de una confirmación
      setExistingSuggestions((prev) => [
        {
          id: String(prev.length + 1), // ID simple para el ejemplo
          category: formData.category === 'feature' ? 'Nueva Función' : formData.category === 'bug' ? 'Error/Bug' : 'Mejora UI/UX',
          content: formData.suggestion,
          status: 'Pendiente',
          votes: 0,
          comments: 0,
        },
        ...prev, // Añade la nueva sugerencia al principio
      ]);

    } catch (error: any) {
      console.error('Error al enviar la sugerencia:', error);
      setSubmitMessage(`Error al enviar la sugerencia: ${error.message || 'Error de red o del servidor. Inténtalo de nuevo más tarde.'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    // El contenedor principal ahora usa una clase del módulo CSS
    <div className={styles.suggestionsContainer}>
      <h1 className={styles.title}>Envíanos tu Sugerencia</h1>
      <p className={styles.description}>
        ¡Nos encantaría escuchar tus ideas para mejorar! Tu opinión nos ayuda a construir una mejor experiencia para todos.
      </p>

      {submitMessage && (
        <div className={`${styles.submitMessage} ${submitMessage.includes('Error') ? styles.errorMessage : styles.successMessage}`}>
          {submitMessage}
        </div>
      )}

      <form onSubmit={handleSubmit} className={styles.form}>
        <div className={styles.formGroup}>
          <label htmlFor="name" className={styles.label}>
            Tu Nombre (opcional)
          </label>
          <input
            type="text"
            id="name"
            name="name"
            value={formData.name}
            onChange={handleChange}
            className={styles.input} // Clase del módulo CSS
            placeholder="Ej: Juan Pérez"
          />
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="email" className={styles.label}>
            Tu Correo Electrónico (opcional)
          </label>
          <input
            type="email"
            id="email"
            name="email"
            value={formData.email}
            onChange={handleChange}
            className={styles.input} // Clase del módulo CSS
            placeholder="Ej: tu.email@ejemplo.com"
          />
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="category" className={styles.label}>
            Tipo de Sugerencia <span className={styles.required}>*</span>
          </label>
          <select
            id="category"
            name="category"
            value={formData.category}
            onChange={handleChange}
            className={styles.select} // Clase del módulo CSS
            required
          >
            <option value="feature">Nueva Función</option>
            <option value="improvement">Mejora UI/UX</option>
            <option value="bug">Error / Bug</option>
            <option value="integration">Integración</option>
            <option value="other">Otro</option>
          </select>
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="suggestion" className={styles.label}>
            Tu Sugerencia <span className={styles.required}>*</span>
          </label>
          <textarea
            id="suggestion"
            name="suggestion"
            value={formData.suggestion}
            onChange={handleChange}
            rows={5}
            required
            className={styles.textarea} // Clase del módulo CSS
            placeholder="Describe tu idea en detalle..."
          ></textarea>
        </div>

        <button
          type="submit"
          disabled={isSubmitting || !formData.suggestion.trim()}
          className={styles.submitButton} // Clase del módulo CSS
        >
          {isSubmitting ? 'Enviando...' : 'Enviar Sugerencia'}
        </button>
      </form>

      {/* --- Sección de Sugerencias Existentes --- */}
      <div className={styles.existingSuggestions}>
        <h2 className={styles.existingSuggestionsTitle}>Sugerencias Recientes</h2>
        {existingSuggestions.length === 0 ? (
          <p className={styles.description}>Aún no hay sugerencias. ¡Sé el primero en enviar una!</p>
        ) : (
          existingSuggestions.map((sug) => (
            <div key={sug.id} className={styles.suggestionCard}>
              <div className={styles.suggestionHeader}>
                <span className={styles.suggestionCategory}>{sug.category}</span>
                <span className={styles.suggestionStatus}>Estado: {sug.status}</span>
              </div>
              <p className={styles.suggestionContent}>{sug.content}</p>
              <div className={styles.suggestionActions}>
                <button className={styles.voteButton}>
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm.75-11.25a.75.75 0 00-1.5 0v2.5h-2.5a.75.75 0 000 1.5h2.5v2.5a.75.75 0 001.5 0v-2.5h2.5a.75.75 0 000-1.5h-2.5v-2.5z" clipRule="evenodd" />
                  </svg>
                  {sug.votes} Votos
                </button>
                <button className={styles.commentButton}>
                  {sug.comments} Comentarios
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}