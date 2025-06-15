"use client";

import { useEffect, useState } from "react";
import { Check, Ban, FileText } from "lucide-react";
import { useDarkMode } from "@/context/DarkModeContext";
import { useUser } from "@clerk/nextjs"; // <--- ¡Importamos useUser de Clerk!
import styles from "@/components/dashboard/ui/AiSettings.module.css"; // Importamos el nuevo módulo CSS

const ASSISTANTS = [
  { id: "sofia", name: "Sofía", color: "#bb86fc" },
  { id: "tariq", name: "Tariq", color: "#fbbc04" },
  { id: "ciro", name: "Ciro", color: "#4285f4" },
  { id: "thalia", name: "Thalia", color: "#ff4081" },
  { id: "echo", name: "Echo", color: "#34a853" },
  { id: "mara", name: "Mara", color: "#9c27b0" },
];

export default function AiSettings() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser(); // <--- ¡Obtenemos el usuario y el estado de carga de Clerk!

  // El userId ahora será el del usuario autenticado
  const [assistantId, setAssistantId] = useState("sofia");
  const [tone, setTone] = useState("friendly");
  const [brainItems, setBrainItems] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  // useEffect para cargar los ajustes del asistente y los items del brain
  useEffect(() => {
    // Solo hacemos fetch si el usuario está cargado y autenticado
    if (!isLoaded || !user?.id) {
      setLoading(false);
      return; // No hay usuario, no se pueden cargar los datos
    }

    const currentUserId = user.id; // Usamos el ID del usuario actual de Clerk

    const fetchData = async () => {
      setLoading(true);
      try {
        // Fetch de los ajustes del asistente (si existen)
        const settingsRes = await fetch(`/api/assistant-settings?userId=${currentUserId}&assistantId=${assistantId}`);
        const settings = await settingsRes.json();
        setTone(settings.tone || "friendly");

        // Fetch de los items del brain para las restricciones
        // Asegúrate de que /api/brain-access maneje el userId y assistantId en la URL
        const brainRes = await fetch(`/api/brain-access?userId=${currentUserId}&assistantId=${assistantId}`); // <--- ¡userId en la URL!
        const data = await brainRes.json();
        setBrainItems(data);
      } catch (err) {
        console.error("Error loading data:", err);
        setBrainItems([]); // Vaciar en caso de error
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [assistantId, isLoaded, user?.id]); // <--- ¡Añadimos isLoaded y user?.id como dependencias!

  // useEffect para actualizar el tono del asistente
  useEffect(() => {
    // Solo enviamos el PATCH si los datos iniciales han cargado y el usuario está disponible
    if (!loading && isLoaded && user?.id) {
      fetch("/api/assistant-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id, assistantId, tone }), // <--- ¡userId real!
      });
    }
  }, [tone, assistantId, loading, isLoaded, user?.id]); // Añadimos dependencias

  const filteredItems = brainItems.filter((item) =>
    item.title.toLowerCase().includes(search.toLowerCase())
  );

  const currentAssistant = ASSISTANTS.find((a) => a.id === assistantId);

  // Manejo de carga o no autenticación al inicio del render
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
        Personaliza el comportamiento de tus asistentes de IA y gestiona su acceso al contenido.
      </p>

      {/* Tone Settings */}
      <div className={styles.settingsSection}>
        <h3 className={styles.sectionTitle}>Assistant Tone</h3>
        <select
          value={tone}
          onChange={(e) => setTone(e.target.value)}
          className={styles.toneSelect}
        >
          <option value="friendly">Friendly</option>
          <option value="professional">Professional</option>
          <option value="playful">Playful</option>
          <option value="direct">Direct</option>
        </select>
      </div>

      {/* Brain Access */}
      <div className={`${styles.settingsSection}`} style={{ flex: 1, display: "flex", flexDirection: "column" }}>
        <h3 className={styles.sectionTitle}>Brain Content Restrictions</h3>

        <div className={styles.assistantSelector}>
          {ASSISTANTS.map((a) => (
            <button
              key={a.id}
              onClick={() => setAssistantId(a.id)}
              className={`${styles.assistantButton} ${assistantId === a.id ? styles.active : ''}`}
              style={{ '--active-color': a.color } as React.CSSProperties} /* Pasa el color como CSS variable */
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
              No se encontraron items del brain con estos filtros o para este asistente.
            </p>
          ) : (
            filteredItems.map((item) => (
              <div key={item.id} className={styles.brainItem}>
                <div className={styles.brainItemContent}>
                  <FileText size={18} />
                  <span>{item.title}</span>
                </div>

                <button
                  onClick={async () => {
                    const updated = [...brainItems];
                    const index = updated.findIndex((i) => i.id === item.id);
                    updated[index].allowed = !item.allowed;
                    setBrainItems(updated);

                    // Asegúrate de que el backend /api/brain-access (PATCH) use userId real
                    await fetch("/api/brain-access", {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        userId: user.id, // <--- ¡userId real!
                        assistantId,
                        itemId: item.id,
                        allowed: updated[index].allowed,
                      }),
                    });
                  }}
                  className={`${styles.toggleActionButton} ${item.allowed ? styles.allowed : styles.restricted}`}
                >
                  {item.allowed ? <Check size={16} /> : <Ban size={16} />}
                  {item.allowed ? "Allow" : "Restrict"}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}