// components/dashboard/ui/AiSettings.tsx
"use client";

import { useEffect, useState } from "react";
import { Check, Ban, FileText } from "lucide-react";
import { useDarkMode } from "@/context/DarkModeContext";
import { useUser } from "@clerk/nextjs";
import styles from "@/components/dashboard/ui/AiSettings.module.css";

const ASSISTANTS = [
  { id: "sofia", name: "Sofía", color: "#FF8C00" }, // Naranja
  { id: "tariq", name: "Tariq", color: "#FFD700" }, // Amarillo
  { id: "ciro", name: "Ciro", color: "#4169E1" }, // Azul
  { id: "thalia", name: "Thalia", color: "#800080" }, // Morado
  { id: "echo", name: "Echo", color: "#008000" }, // Verde
  { id: "mara", name: "Mara", color: "#40E0D0" }, // Turquesa
];

export default function AiSettings() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();

  const [assistantId, setAssistantId] = useState("sofia");
  // Eliminamos el estado 'tone' ya que no se gestionará desde aquí.
  // const [tone, setTone] = useState("friendly"); 
  const [brainItems, setBrainItems] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isLoaded || !user?.id) {
      setLoading(false);
      return;
    }

    const currentUserId = user.id;

    const fetchData = async () => {
      setLoading(true);
      try {
        // La llamada a /api/assistant-settings para obtener el tono se podría eliminar
        // si el tono va a ser siempre por defecto o gestionado en otro lugar.
        // Si otros asistentes (no solo Ciro) aún necesitan esta API GET para 'detailed' u otros
        // datos que NO sean el tono, se puede mantener la llamada y simplemente ignorar 'tone'.
        // Por ahora, la mantengo si la API te da otros settings útiles.
        const settingsRes = await fetch(
          `/api/assistant-settings?userId=${currentUserId}&assistantId=${assistantId}`
        );
        const settings = await settingsRes.json();
        // Ya no necesitamos setTone(settings.tone || "friendly");
        // Si 'detailed' se gestiona en otro lugar, aquí ya no se cargaría tampoco.
        // Si 'detailed' lo quieres mantener, necesitarías un estado y cargarlo aquí.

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

  // Eliminamos el useEffect que enviaba el PATCH para guardar el tono
  /*
  useEffect(() => {
    if (!loading && isLoaded && user?.id) {
      fetch("/api/assistant-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id, assistantId, tone }),
      });
    }
  }, [tone, assistantId, loading, isLoaded, user?.id]);
  */

  const filteredItems = brainItems.filter((item) =>
    item.title.toLowerCase().includes(search.toLowerCase())
  );

  const currentAssistant = ASSISTANTS.find((a) => a.id === assistantId);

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

      {/* La sección de Tono de Asistente ha sido eliminada */}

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
              } /* Pasa el color como CSS variable */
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
            ))
          )}
        </div>
      </div>
    </div>
  );
}