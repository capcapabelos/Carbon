// components/dashboard/settings/AiSettings.tsx
"use client";

import { useEffect, useState } from "react";
import { Check, Ban, FileText, X } from "lucide-react";
import { useDarkMode } from "@/context/DarkModeContext";
import { useUser } from "@clerk/nextjs";
import styles from "@/components/dashboard/ui/AiSettings.module.css";
import { motion, AnimatePresence } from "framer-motion";
import { BrainItem } from "@/lib/db/schema";
import { useLanguage } from '@/context/LanguageContext';

// Componente Pop-up, definido aquí mismo.
// NO se importa de otro archivo.
function ItemPopup({ isOpen, onClose, item, darkMode }: { isOpen: boolean; onClose: () => void; item: BrainItem | null; darkMode: boolean }) {
  if (!isOpen || !item) return null;

  const title = item.title || 'Contenido';
  const content = item.content;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.7)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        zIndex: 1000,
        padding: '1rem',
      }}
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.9, y: 50, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        exit={{ scale: 0.9, y: 50, opacity: 0 }}
        transition={{ type: 'spring', damping: 20, stiffness: 300 }}
        style={{
          background: darkMode ? '#1A1A1A' : '#ffffff',
          color: darkMode ? '#E0E0E0' : '#333333',
          padding: '2rem',
          borderRadius: '1rem',
          boxShadow: darkMode ? '0 8px 30px rgba(0,0,0,0.6)' : '0 8px 30px rgba(0,0,0,0.2)',
          maxWidth: '600px',
          width: '100%',
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '80vh',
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
            color: darkMode ? '#888' : '#aaa',
            cursor: 'pointer',
            transition: 'color 0.2s ease',
          }}
          onMouseEnter={(e) => e.currentTarget.style.color = darkMode ? '#fff' : '#000'}
          onMouseLeave={(e) => e.currentTarget.style.color = darkMode ? '#888' : '#aaa'}
        >
          <X size={24} />
        </button>
        <h3 style={{ fontSize: '1.5rem', fontWeight: 600, marginBottom: '1rem', borderBottom: `1px solid ${darkMode ? '#333' : '#eee'}`, paddingBottom: '0.5rem', wordWrap: 'break-word' }}>
          {item.type === 'link' && (
            <span style={{ marginRight: '0.5rem', color: darkMode ? '#E0E0E0' : '#666666' }}>🔗</span>
          )}
          {title}
        </h3>
        <div style={{ flexGrow: 1, overflowY: 'auto', paddingRight: '1rem', wordWrap: 'break-word', whiteSpace: 'pre-wrap' }}>
          <p>{content}</p>
        </div>
      </motion.div>
    </motion.div>
  );
}

const ASSISTANTS = [
  { id: "sofia", name: "Sofía", color: "#FF8C00" },
  { id: "tariq", name: "Tariq", color: "#FFD700" },
  { id: "ciro", name: "Ciro", color: "#4169E1" },
  { id: "thalia", name: "Thalia", color: "#800080" },
  { id: "echo", name: "Echo", color: "#008000" },
  { id: "mara", name: "Mara", color: "#40E0D0" },
];

export default function AiSettings() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { t } = useLanguage();

  const [assistantId, setAssistantId] = useState("sofia");
  const [brainItems, setBrainItems] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  // Estados para el modal
  const [isPopupOpen, setIsPopupOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<BrainItem | null>(null);

  // Función para abrir el modal
  const handleItemClick = (item: BrainItem) => {
    setSelectedItem(item);
    setIsPopupOpen(true);
  };

  useEffect(() => {
    if (!isLoaded || !user?.id) {
      setLoading(false);
      return;
    }

    const currentUserId = user.id;

    const fetchData = async () => {
      setLoading(true);
      try {
        const brainRes = await fetch(
          `/api/brain-access?userId=${currentUserId}&assistantId=${assistantId}`
        );
        const data = await brainRes.json();
        setBrainItems(data);
      } catch (err) {
        console.error("Error loading data:", err);
        setBrainItems([]);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [assistantId, isLoaded, user?.id]);

  const filteredItems = brainItems.filter((item) =>
    item.title.toLowerCase().includes(search.toLowerCase())
  );

  if (!isLoaded) {
    return (
      <div className={styles.messageContainer}>
        <p className={styles.messageText}>Cargando configuración de IA...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className={styles.messageContainer}>
        <h3 className={styles.messageTitle}>Acceso Restringido</h3>
        <p className={styles.messageText}>
          Por favor, inicia sesión para configurar tus asistentes de IA.
        </p>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <h2 className={styles.pageTitle}>AI Settings</h2>
      <p className={styles.pageDescription}>
        Personaliza el comportamiento de tus asistentes de IA y gestiona su
        acceso al contenido.
      </p>

      {/* Brain Access */}
      <div
        className={`${styles.settingsSection}`}
        style={{ flex: 1, display: "flex", flexDirection: "column" }}
      >
        <h3 className={styles.sectionTitle}>Brain Content Restrictions</h3>

        <div className={styles.assistantSelector}>
          {ASSISTANTS.map((a) => (
            <button
              key={a.id}
              onClick={() => setAssistantId(a.id)}
              className={`${styles.assistantButton} ${
                assistantId === a.id ? styles.active : ""
              }`}
              style={
                { "--active-color": a.color } as React.CSSProperties
              }
            >
              {a.name}
            </button>
          ))}
        </div>

        <input
          placeholder="Search content..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={styles.searchInput}
        />

        <div className={styles.brainItemsList}>
          {loading ? (
            <p className={styles.loadingMessage}>
              Cargando items del brain...
            </p>
          ) : filteredItems.length === 0 ? (
            <p className={styles.noResultsMessage}>
              No se encontraron items del brain con estos filtros o para este
              asistente.
            </p>
          ) : (
            <AnimatePresence>
              {filteredItems.map((item) => (
                <div 
                  key={item.id} 
                  className={styles.brainItem}
                  onClick={() => handleItemClick(item)}
                >
                  <div className={styles.brainItemContent}>
                    <FileText size={18} />
                    <span>{item.title}</span>
                  </div>

                  <button
                    onClick={async (e) => {
                      e.stopPropagation();
                      const updated = [...brainItems];
                      const index = updated.findIndex((i) => i.id === item.id);
                      updated[index].allowed = !item.allowed;
                      setBrainItems(updated);

                      await fetch("/api/brain-access", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          userId: user.id,
                          assistantId,
                          itemId: item.id,
                          allowed: updated[index].allowed,
                        }),
                      });
                    }}
                    className={`${styles.toggleActionButton} ${
                      item.allowed ? styles.allowed : styles.restricted
                    }`}
                  >
                    {item.allowed ? <Check size={16} /> : <Ban size={16} />}
                    {item.allowed ? "Allow" : "Restrict"}
                  </button>
                </div>
              ))}
            </AnimatePresence>
          )}
        </div>
      </div>
      <AnimatePresence>
        {isPopupOpen && (
          <ItemPopup 
            isOpen={isPopupOpen} 
            onClose={() => setIsPopupOpen(false)} 
            item={selectedItem} 
            darkMode={darkMode} 
          />
        )}
      </AnimatePresence>
    </div>
  );
}