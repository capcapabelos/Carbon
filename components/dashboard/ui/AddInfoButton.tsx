'use client';

import { useState, useCallback } from 'react';
import { FileText, Link, Upload, X, Loader2, CloudUpload, Plus } from 'lucide-react'; 
import { motion, AnimatePresence } from 'framer-motion';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext';
import '@/components/dashboard/ui/AddInfoButton.css';

export default function AddInfoButton({
  storeKey,
  folderId,
  onInfoAdded,
}: {
  storeKey: 'purple' | 'blue';
  folderId?: string | null;
  onInfoAdded?: () => void;
}) {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { t } = useLanguage();

  const [isOpen, setIsOpen] = useState(false);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [textInput, setTextInput] = useState('');
  const [linkInput, setLinkInput] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [titleInput, setTitleInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // Colores: Azul en claro, Morado en oscuro
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  const textColor = darkMode ? '#ffffff' : '#222222';

  const options = [
    { key: 'snippet', label: t('addInfo.addTextManually'), icon: <FileText size={20} /> },
    { key: 'website', label: t('addInfo.addWebLink'), icon: <Link size={20} /> },
    { key: 'file', label: t('addInfo.uploadFile'), icon: <Upload size={20} /> },
  ];

  const handleSubmit = async () => {
    if (!isLoaded || !user || !user.id || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const currentUserId = user.id;
      if (selectedOption === 'snippet' && textInput) {
        await fetch('/api/brain', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: currentUserId, storeKey, folderId: folderId || null, type: 'text', content: textInput, title: titleInput }),
        });
      } else if (selectedOption === 'website' && linkInput) {
        await fetch('/api/brain', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: currentUserId, storeKey, folderId: folderId || null, type: 'link', content: linkInput, title: titleInput }),
        });
      } else if (selectedOption === 'file' && file) {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('userId', currentUserId);
        formData.append('storeKey', storeKey);
        formData.append('type', 'file');
        formData.append('title', titleInput);
        if (folderId) formData.append('folderId', folderId);
        await fetch('/api/brain', { method: 'POST', body: formData });
      }
      if (onInfoAdded) onInfoAdded();
      setIsOpen(false);
      setSelectedOption(null);
      setTextInput('');
      setLinkInput('');
      setFile(null);
      setTitleInput('');
    } catch (err) {
      console.error('Error adding info:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDragEnter = useCallback((e: React.DragEvent) => { e.preventDefault(); setIsDragging(true); }, []);
  const handleDragLeave = useCallback((e: React.DragEvent) => { e.preventDefault(); setIsDragging(false); }, []);
  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setIsDragging(false);
    if (e.dataTransfer.files?.[0]) setFile(e.dataTransfer.files[0]);
  }, []);

  if (!isLoaded || !user) {
    return (
      <button style={{ width: '100%', height: '46px', background: '#ccc', borderRadius: '0.6rem', border: 'none', color: 'white', fontWeight: 600, cursor: 'not-allowed' }} disabled>
        {t('addInfo.loadingUser')}
      </button>
    );
  }

  return (
    <>
      <motion.button
        whileHover={{ scale: 1.01 }}
        whileTap={{ scale: 0.99 }}
        onClick={() => setIsOpen(true)}
        style={{
          width: '100%',
          height: '46px',
          background: saveButtonColor,
          color: '#ffffff',
          border: 'none',
          borderRadius: '0.6rem',
          cursor: 'pointer',
          fontSize: '1rem',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 0, // Eliminamos padding para que la altura mande
          boxShadow: '0 4px 12px rgba(0,0,0,0.15)'
        }}
      >
        <Plus size={20} style={{ marginRight: '0.5rem' }} />
        <span style={{ display: 'flex', alignItems: 'center' }}>{t('Add Knowledge')}</span>
      </motion.button>

      <AnimatePresence>
        {isOpen && (
          <div className="modal-overlay" onClick={() => setIsOpen(false)}>
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 10 }}
              className={`modal ${darkMode ? 'dark-mode' : ''}`}
              onClick={(e) => e.stopPropagation()}
              style={{
                background: darkMode ? '#1A1A1A' : '#ffffff',
                border: darkMode ? '1px solid rgba(255,255,255,0.2)' : '1px solid rgba(0,0,0,0.1)',
                padding: '2rem',
                borderRadius: '1rem',
                display: 'flex',
                flexDirection: 'column'
              }}
            >
              <button className="modal-close-btn" onClick={() => setIsOpen(false)} style={{ color: textColor }}>
                <X size={20} />
              </button>

              <div className="modal-content">
                <h2 className="modal-title" style={{ color: textColor }}>{t('Add knowledge')}</h2>
                
                <div className="option-tabs">
                  {options.map(({ key, label }) => (
                    <button
                      key={key}
                      className={`option-tab ${selectedOption === key ? 'active' : ''}`}
                      onClick={() => setSelectedOption(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {selectedOption && (
                  <div className="tab-content-area">
                    <input
                      type="text"
                      className={`input-field ${darkMode ? 'dark-mode' : ''}`}
                      placeholder="Título del conocimiento..."
                      value={titleInput}
                      onChange={(e) => setTitleInput(e.target.value)}
                      style={{ marginBottom: '1rem' }}
                    />

                    {selectedOption === 'snippet' && (
                      <textarea
                        className={`input-field textarea-field ${darkMode ? 'dark-mode' : ''}`}
                        placeholder={t('addInfo.typeContentPlaceholder')}
                        value={textInput}
                        onChange={(e) => setTextInput(e.target.value)}
                      />
                    )}

                    {selectedOption === 'website' && (
                      <input
                        type="url"
                        className={`input-field ${darkMode ? 'dark-mode' : ''}`}
                        placeholder="https://ejemplo.com"
                        value={linkInput}
                        onChange={(e) => setLinkInput(e.target.value)}
                      />
                    )}

                    {selectedOption === 'file' && (
                      <div
                        className={`file-upload-area ${isDragging ? 'dragging' : ''} ${darkMode ? 'dark-mode' : ''}`}
                        onDragEnter={handleDragEnter}
                        onDragLeave={handleDragLeave}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={handleDrop}
                        onClick={() => document.getElementById('file-input-hidden')?.click()}
                      >
                        <input id="file-input-hidden" type="file" className="hidden-file-input" onChange={(e) => setFile(e.target.files?.[0] || null)} accept=".docx,.pdf,.txt" />
                        <CloudUpload size={40} />
                        <p>{file ? file.name : t('addInfo.clickOrDragFile')}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* AJUSTE DEL BOTÓN SUBMIT PARA CENTRADO PERFECTO */}
              <button
                className={`submit-btn ${isSubmitting ? 'submitting' : ''}`}
                onClick={handleSubmit}
                disabled={isSubmitting || !selectedOption}
                style={{
                  background: saveButtonColor,
                  height: '46px',
                  width: '100%',
                  borderRadius: '0.6rem',
                  color: '#fff',
                  fontWeight: 600,
                  marginTop: '1.5rem',
                  border: 'none',
                  cursor: isSubmitting ? 'not-allowed' : 'pointer',
                  // Alineación forzada
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 0, // El padding-top/bottom suele causar el descentrado en botones de altura fija
                  lineHeight: 'normal' // Evita que el interlineado de la fuente lo desplace
                }}
              >
                {isSubmitting ? (
                  <Loader2 size={20} className="spinner" />
                ) : (
                  <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {t('Submit Knowledge')}
                  </span>
                )}
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}