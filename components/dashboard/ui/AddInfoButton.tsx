'use client';

import { useState } from 'react';
import { FileText, Link, Upload, X } from 'lucide-react'; // Import X icon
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
  const [isSubmitting, setIsSubmitting] = useState(false);

  const options = [
    { key: 'snippet', label: t('addInfo.addTextManually'), icon: <FileText size={20} /> }, // Renamed key to 'snippet' for consistency with image
    { key: 'website', label: t('addInfo.addWebLink'), icon: <Link size={20} /> }, // Renamed key to 'website'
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
      if (selectedOption === 'snippet' && textInput) { // Changed to 'snippet'
        await fetch('/api/brain', { // ✅ MODIFICADO AQUÍ
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: currentUserId,
            storeKey,
            folderId: folderId || null,
            type: 'text', // Backend still expects 'text'
            content: textInput,
            title: '',
            fileUrl: null,
          }),
        });
      }

      if (selectedOption === 'website' && linkInput) { // Changed to 'website'
        await fetch('/api/brain', { // ✅ MODIFICADO AQUÍ
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: currentUserId,
            storeKey,
            folderId: folderId || null,
            type: 'link', // Backend still expects 'link'
            content: linkInput,
            title: '',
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
        if (folderId) formData.append('folderId', folderId);

        await fetch('/api/brain', { // ✅ MODIFICADO AQUÍ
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
    } catch (err) {
      console.error('Error adding info:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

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
            setSelectedOption(null); // Reset selected option when closing
          }}
        >
          <div
            className={`modal ${darkMode ? 'dark-mode' : ''}`}
            onClick={(e) => e.stopPropagation()}
          >
            <button className="modal-close-btn" onClick={() => {
              setIsOpen(false);
              setSelectedOption(null); // Reset selected option when closing
            }}>
              <X size={20} />
            </button>

            {!selectedOption ? (
              <div className="modal-content">
                <h2 className="modal-title">{t('Drop knowledge')}</h2> {/* Changed title */}
                <div className="option-tabs"> {/* Use tabs for options */}
                  {options.map(({ key, label }) => ( // Remove icon here, add to active tab
                    <button
                      key={key}
                      className={`option-tab ${selectedOption === key ? 'active' : ''}`}
                      onClick={() => setSelectedOption(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {/* Dynamically render content based on selectedOption, even if not selected via tabs yet */}
                <div className="tab-content-area">
                  {/* Render content based on which tab is active */}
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
                    <input
                      type="file"
                      className={`input-field file-input ${darkMode ? 'dark-mode' : ''}`}
                      onChange={(e) => setFile(e.target.files?.[0] || null)}
                    />
                  )}
                </div>
              </div>
            ) : (
              <div className="modal-content">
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
                    <input
                      type="file"
                      className={`input-field file-input ${darkMode ? 'dark-mode' : ''}`}
                      onChange={(e) => setFile(e.target.files?.[0] || null)}
                    />
                  )}
                </div>
              </div>
            )}

            <button
              className={`submit-btn ${isSubmitting ? 'submitting' : ''} ${darkMode ? 'dark-mode' : ''}`}
              onClick={handleSubmit}
              disabled={isSubmitting || (selectedOption === 'snippet' && !textInput) || (selectedOption === 'website' && !linkInput) || (selectedOption === 'file' && !file)}
            >
              {isSubmitting ? (
                <span className="saving-animation">
                  {t('addInfo.saving')}
                  <span className="dot dot-1">.</span>
                  <span className="dot dot-2">.</span>
                  <span className="dot dot-3">.</span>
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