'use client';

import { useState, useCallback } from 'react'; // Importa useCallback
import { FileText, Link, Upload, X, Loader2, CloudUpload } from 'lucide-react'; // Importa CloudUpload
import '@/components/dashboard/ui/AddInfoButton.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext';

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
  const [isDragging, setIsDragging] = useState(false); // Nuevo estado para el arrastre

  const options = [
    { key: 'snippet', label: t('addInfo.addTextManually'), icon: <FileText size={20} /> },
    { key: 'website', label: t('addInfo.addWebLink'), icon: <Link size={20} /> },
    { key: 'file', label: t('addInfo.uploadFile'), icon: <Upload size={20} /> },
  ];

  const handleSubmit = async () => {
    if (!isLoaded || !user || !user.id || isSubmitting) {
      console.error('Error: Usuario no autenticado o ID de usuario no disponible.');
      return;
    }

    setIsSubmitting(true);
    const currentUserId = user.id;

    try {
      if (selectedOption === 'snippet' && textInput) {
        await fetch('/api/brain', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: currentUserId,
            storeKey,
            folderId: folderId || null,
            type: 'text',
            content: textInput,
            title: titleInput,
            fileUrl: null,
          }),
        });
      }

      if (selectedOption === 'website' && linkInput) {
        await fetch('/api/brain', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: currentUserId,
            storeKey,
            folderId: folderId || null,
            type: 'link',
            content: linkInput,
            title: titleInput,
            fileUrl: null,
          }),
        });
      }

      if (selectedOption === 'file' && file) {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('userId', currentUserId);
        formData.append('storeKey', storeKey);
        formData.append('type', 'file');
        formData.append('title', titleInput);
        if (folderId) formData.append('folderId', folderId);

        await fetch('/api/brain', {
          method: 'POST',
          body: formData,
        });
      }

      if (onInfoAdded) onInfoAdded();

      // Reset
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

  // Manejadores para arrastrar y soltar
  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setFile(e.dataTransfer.files[0]);
    }
  }, []);

  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
    }
  }, []);


  if (!isLoaded) {
    return (
      <button
        className={`add-info-btn ${darkMode ? 'dark-mode' : ''} loading`}
        disabled
      >
        {t('addInfo.loadingUser')}
      </button>
    );
  }

  if (!user) {
    return (
      <button
        className={`add-info-btn ${darkMode ? 'dark-mode' : ''} disabled`}
        disabled
        title={t('addInfo.loginToAddInfo')}
      >
        + {t('Add Info')}
      </button>
    );
  }

  return (
    <>
      <button
        className={`add-info-btn ${darkMode ? 'dark-mode' : ''}`}
        onClick={() => setIsOpen(true)}
      >
        + {t('Add Knowledge')}
      </button>

      {isOpen && (
        <div
          className="modal-overlay"
          onClick={() => {
            setIsOpen(false);
            setSelectedOption(null);
            setTitleInput('');
          }}
        >
          <div
            className={`modal ${darkMode ? 'dark-mode' : ''}`}
            onClick={(e) => e.stopPropagation()}
          >
            <button className="modal-close-btn" onClick={() => {
              setIsOpen(false);
              setSelectedOption(null);
              setTitleInput('');
            }}>
              <X size={20} />
            </button>

            <div className="modal-content">
              <h2 className="modal-title">{t('Add knowledge')}</h2>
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
                <div className="title-input-container">
                  <label htmlFor="knowledge-title" className="title-label">Título</label>
                  <input
                    id="knowledge-title"
                    type="text"
                    className={`input-field ${darkMode ? 'dark-mode' : ''}`}
                    placeholder="Escribe un título para el conocimiento"
                    value={titleInput}
                    onChange={(e) => setTitleInput(e.target.value)}
                  />
                </div>
              )}
              <div className="tab-content-area">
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
                    onDragOver={handleDragOver}
                    onDrop={handleDrop}
                    onClick={() => document.getElementById('file-input-hidden')?.click()} // Permite clic para abrir el selector de archivos
                  >
                    <input
                      id="file-input-hidden"
                      type="file"
                      className="hidden-file-input" // Clase para ocultarlo
                      onChange={handleFileChange}
                      accept=".docx,.pdf,.txt" // Tipos de archivo permitidos
                    />
                    <CloudUpload size={48} className="upload-icon" />
                    <p className="upload-text">
                      {file ? file.name : t('addInfo.clickOrDragFile')}
                    </p>
                    {!file && (
                      <p className="upload-hint">
                        DOCX, PDF o TXT
                      </p>
                    )}
                    {file && (
                      <button
                        className="remove-file-btn"
                        onClick={(e) => {
                          e.stopPropagation(); // Evita que se abra el selector de archivos
                          setFile(null);
                        }}
                      >
                        <X size={16} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            <button
              className={`submit-btn ${isSubmitting ? 'submitting' : ''} ${darkMode ? 'dark-mode' : ''}`}
              onClick={handleSubmit}
              disabled={isSubmitting || (selectedOption === 'snippet' && !textInput) || (selectedOption === 'website' && !linkInput) || (selectedOption === 'file' && !file) || !selectedOption}
            >
              {isSubmitting ? (
                <span className="saving-animation">
                  <Loader2 size={20} className="spinner" />
                  {t('addInfo.saving')}
                </span>
              ) : (
                t('Submit Knowledge')
              )}
            </button>
          </div>
        </div>
      )}
    </>
  );
}