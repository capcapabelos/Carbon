// components/dashboard/modals/CalendarEventModal.tsx
import React from 'react';
import { XCircle } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

interface CalendarEventModalProps {
  isOpen: boolean;
  onClose: () => void;
  eventDetails: {
    event_summary: string;
    event_start: string;
    event_end: string;
    event_url: string;
  } | null;
}

export default function CalendarEventModal({ isOpen, onClose, eventDetails }: CalendarEventModalProps) {
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  if (!isOpen || !eventDetails) return null;

  const modalBg = darkMode ? '#2d3748' : '#fff';
  const modalBorder = darkMode ? '#4a5568' : '#e2e8f0';
  const textColor = darkMode ? '#E0E0E0' : '#374151';
  const primaryColor = '#10B981';

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        backgroundColor: 'rgba(0, 0, 0, 0.6)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        zIndex: 150,
        backdropFilter: 'blur(3px)',
        animation: 'fadeIn 0.3s forwards',
      }}
      onClick={onClose}
    >
      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes slideIn {
          from { transform: translateY(20px); opacity: 0; }
          to { transform: translateY(0); opacity: 1; }
        }
      `}</style>
      <div
        style={{
          backgroundColor: modalBg,
          borderRadius: '1rem',
          padding: '2rem',
          boxShadow: '0 8px 30px rgba(0,0,0,0.3)',
          maxWidth: '500px',
          width: '90%',
          position: 'relative',
          color: textColor,
          border: `1px solid ${modalBorder}`,
          animation: 'slideIn 0.3s forwards',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          style={{
            position: 'absolute',
            top: '1rem',
            right: '1rem',
            background: 'none',
            border: 'none',
            color: textColor,
            cursor: 'pointer',
            padding: '0.5rem',
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            transition: 'background-color 0.2s ease',
          }}
          onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'}
          onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
        >
          <XCircle size={24} />
        </button>

        <h2 style={{ fontSize: '1.8rem', fontWeight: 700, marginBottom: '1rem', color: primaryColor }}>
          {t('calendarModal.eventCreatedTitle')}
        </h2>
        <p style={{ marginBottom: '0.5rem' }}>
          <span style={{ fontWeight: 600 }}>{t('calendarModal.summary')}:</span> {eventDetails.event_summary}
        </p>
        <p style={{ marginBottom: '0.5rem' }}>
          <span style={{ fontWeight: 600 }}>{t('calendarModal.start')}:</span> {new Date(eventDetails.event_start).toLocaleString(t('locale'), { dateStyle: 'full', timeStyle: 'short' })}
        </p>
        <p style={{ marginBottom: '1.5rem' }}>
          <span style={{ fontWeight: 600 }}>{t('calendarModal.end')}:</span> {new Date(eventDetails.event_end).toLocaleString(t('locale'), { dateStyle: 'full', timeStyle: 'short' })}
        </p>
        <a
          href={eventDetails.event_url}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            backgroundColor: primaryColor,
            color: '#fff',
            padding: '0.8rem 1.2rem',
            borderRadius: '0.75rem',
            textDecoration: 'none',
            fontWeight: 600,
            transition: 'background-color 0.2s ease, transform 0.2s ease',
            boxShadow: '0 4px 10px rgba(0,0,0,0.15)',
          }}
          onMouseEnter={e => e.currentTarget.style.backgroundColor = '#0E9F6E'}
          onMouseLeave={e => e.currentTarget.style.backgroundColor = primaryColor}
        >
          {t('calendarModal.viewInCalendar')}
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-external-link"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M7 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/></svg>
        </a>
      </div>
    </div>
  );
}