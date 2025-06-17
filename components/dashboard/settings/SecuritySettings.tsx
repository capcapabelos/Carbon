'use client';

import { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser, useAuth } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import React from 'react';
import { motion, AnimatePresence } from 'framer-motion'; // Import motion for animations
import styles from '@/components/dashboard/ui/SecuritySettings.module.css'; // Correct import for CSS Module
import Link from 'next/link'; // <--- ADD THIS IMPORT STATEMENT

export default function SecuritySettings() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { signOut } = useAuth();
  const router = useRouter();

  // Component local states
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);

  // States for confirmation/message modal
  const [showModal, setShowModal] = useState(false);
  const [modalMessage, setModalMessage] = useState('');
  const [modalTitle, setModalTitle] = useState('');
  const [modalType, setModalType] = useState<'info' | 'confirm'>('info');
  const [modalAction, setModalAction] = useState<(() => void) | null>(null);

  // --- SIMULATED DATA (for demonstration purposes) ---
  const [activityLog, setActivityLog] = useState<
    Array<{ id: number; date: string; action: string; user: string; ip: string; details: string }>
  >([
    { id: 1, date: '2025-06-05 10:30', action: 'Successful login', user: 'self', ip: '192.168.1.1', details: 'Via Chrome on Windows' },
    { id: 2, date: '2025-06-04 14:00', action: 'Changed password', user: 'self', ip: '192.168.1.5', details: 'From mobile device' },
    { id: 3, date: '2025-06-03 09:15', action: 'AI feature usage', user: 'self', ip: '192.168.1.10', details: 'Generated report XYZ' },
    { id: 4, date: '2025-06-02 18:45', action: 'Password reset request', user: 'self', ip: '203.0.113.12', details: 'Via forgot password link' },
    { id: 5, date: '2025-06-01 07:00', action: 'Profile update', user: 'self', ip: '192.168.1.8', details: 'Updated email address' },
  ]);

  const [connectedDevices, setConnectedDevices] = useState<
    Array<{ id: number; type: string; location: string; lastActivity: string; current: boolean }>
  >([
    { id: 1, type: 'Desktop (Chrome on Windows)', location: 'A Coruña, Spain', lastActivity: 'Just now', current: true },
    { id: 2, type: 'Mobile (Safari on iOS)', location: 'Madrid, Spain', lastActivity: '2 hours ago', current: false },
    { id: 3, type: 'Tablet (Android App)', location: 'Barcelona, Spain', lastActivity: '1 day ago', current: false },
  ]);

  const [appPermissions, setAppPermissions] = useState<
    Array<{ id: number; name: string; access: string }>
  >([
    { id: 1, name: 'Third-Party Analytics', access: 'Read-only access to usage data' },
    { id: 2, name: 'Marketing Automation Tool', access: 'Access to email and name' },
    { id: 3, name: 'Integration Service X', access: 'Full access to user profile and data' },
  ]);

  // --- Modal Functions ---
  const showCustomModal = (title: string, message: string, type: 'info' | 'confirm' = 'info', action: (() => void) | null = null) => {
    setModalTitle(title);
    setModalMessage(message);
    setModalType(type);
    setModalAction(() => action);
    setShowModal(true);
  };

  const handleModalConfirm = () => {
    if (modalAction) {
      modalAction();
    }
    setShowModal(false);
    setModalAction(null);
  };

  const handleModalClose = () => {
    setShowModal(false);
    setModalAction(null);
  };

  // --- Logic Functions ---

  const handleManage2FA = () => {
    router.push('/user-profile');
    showCustomModal('Redirección Externa', 'Redirigiendo a tu perfil de usuario para gestionar la Autenticación de Dos Factores. Por favor, vuelve aquí cuando termines.');
  };

  const handleGenerateNewRecoveryCodes = () => {
    showCustomModal('Códigos de Recuperación', 'Se han generado nuevos códigos de recuperación (simulado). ¡Guárdalos de forma segura y en un lugar secreto!', 'info', () => {
      setRecoveryCodes(['NEW-CODE-ALPHA-456', 'NEW-CODE-BETA-789', 'NEW-CODE-GAMMA-123']);
    });
  };

  const handleRevokeDevice = (id: number) => {
    showCustomModal(
      "Confirmar Cierre de Sesión",
      "¿Estás seguro de que quieres cerrar la sesión de este dispositivo? El usuario deberá volver a iniciar sesión en él.",
      "confirm",
      () => {
        setConnectedDevices(connectedDevices.filter(device => device.id !== id));
        showCustomModal('Acción Realizada', 'Sesión cerrada en el dispositivo (simulado).');
      }
    );
  };

  const handleRevokeAllDevices = () => {
    showCustomModal(
      "Confirmar Cierre General",
      "¡Atención! Vas a cerrar sesión en **todos** los dispositivos, incluyendo el actual. ¿Deseas continuar?",
      "confirm",
      async () => {
        setConnectedDevices(connectedDevices.filter(device => device.current));
        try {
          await signOut();
          showCustomModal('Cierre de Sesión Completo', 'Has cerrado sesión en todos los demás dispositivos y en tu sesión actual. Serás redirigido.');
          router.push('/');
        } catch (error) {
          console.error('Error al cerrar sesión en todos los dispositivos:', error);
          showCustomModal('Error', `No se pudo cerrar sesión en todos los dispositivos: ${error instanceof Error ? error.message : String(error)}.`);
        }
      }
    );
  };

  const handleRevokeAppPermission = (id: number) => {
    showCustomModal(
      "Revocar Acceso de Aplicación",
      "¿Estás seguro de que quieres revocar el acceso a esta aplicación de terceros? Esto podría afectar su funcionalidad.",
      "confirm",
      () => {
        setAppPermissions(appPermissions.filter(app => app.id !== id));
        showCustomModal('Acción Realizada', 'Acceso de la aplicación revocado exitosamente.');
      }
    );
  };

  const handleDeleteAccount = () => {
    showCustomModal(
      "¡PELIGRO: Eliminar Cuenta Permanentemente!",
      "Esta acción es irreversible y eliminará permanentemente tu cuenta y todos los datos asociados a ella. No hay vuelta atrás. Por favor, confirma tu decisión.",
      "confirm",
      async () => {
        if (user) {
          try {
            await user.delete();
            showCustomModal('Cuenta Eliminada', 'Tu cuenta ha sido eliminada de forma permanente. Redirigiendo...');
            router.push('/');
          } catch (error) {
            console.error('Error al eliminar la cuenta:', error);
            showCustomModal('Error', `No se pudo eliminar tu cuenta: ${error instanceof Error ? error.message : String(error)}. Por favor, inténtalo de nuevo más tarde.`);
          }
        } else {
          showCustomModal('Error', 'No hay un usuario autenticado para proceder con la eliminación.');
        }
      }
    );
  };

  // --- Component Rendering ---

  if (!isLoaded) {
    return (
      <div className={styles.container}>
        <p className={styles.text} style={{ textAlign: 'center' }}>Cargando configuración de seguridad...</p>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <motion.h3
        className={styles.title}
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
      >
        Seguridad de la Cuenta
      </motion.h3>
      <motion.p
        className={styles.description}
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2, duration: 0.5, ease: "easeOut" }}
      >
        Gestiona y fortalece la seguridad de tu cuenta con estas opciones avanzadas.
      </motion.p>

      {/* Two-Factor Authentication (2FA) */}
      <motion.div
        className={styles.section}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3, duration: 0.5, ease: "easeOut" }}
      >
        <h4 className={styles.subTitle}>Autenticación de Dos Factores (2FA)</h4>
        <p className={styles.text}>
          Añade una capa extra de seguridad a tu cuenta. Requiere un código de tu dispositivo móvil además de tu contraseña.
        </p>

        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
          <span className={styles.label}>Estado:</span>
          <span className={styles.value} style={{ color: user?.twoFactorEnabled ? 'var(--color-success)' : 'var(--color-danger)' }}>
            {user?.twoFactorEnabled ? 'Habilitado' : 'Deshabilitado'}
          </span>
        </div>

        <div>
          <p className={styles.text} style={{ marginBottom: '1rem' }}>
            Para activar, desactivar o gestionar los códigos de recuperación de 2FA, dirígete directamente a tu perfil de usuario.
          </p>
          <button className={`${styles.button} ${styles.buttonPrimary}`} onClick={handleManage2FA}>
            Gestionar 2FA
          </button>
          {recoveryCodes.length > 0 && (
            <div style={{ marginTop: '1.5rem', borderTop: '1px dashed var(--border-color-light)', paddingTop: '1.5rem' }}>
              <p className={styles.label} style={{ marginBottom: '0.5rem' }}>Tus códigos de recuperación:</p>
              <ul style={{ listStyleType: 'none', paddingLeft: 0, margin: 0, display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                {recoveryCodes.map((code, index) => (
                  <li key={index} className={styles.value} style={{ backgroundColor: darkMode ? '#333' : '#f0f0f0', padding: '0.5rem 1rem', borderRadius: '5px', fontFamily: 'monospace' }}>
                    {code}
                  </li>
                ))}
              </ul>
              <button className={`${styles.button} ${styles.buttonPrimary}`} onClick={handleGenerateNewRecoveryCodes} style={{ marginTop: '1.5rem' }}>
                Generar Nuevos Códigos
              </button>
            </div>
          )}
        </div>
      </motion.div>

      {/* Activity Log / Audit Log */}
      <motion.div
        className={styles.section}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.4, duration: 0.5, ease: "easeOut" }}
      >
        <h4 className={styles.subTitle}>Registro de Actividad Reciente</h4>
        <p className={styles.text}>
          Revisa un historial de acciones importantes en tu cuenta, incluyendo inicios de sesión y cambios clave.
        </p>
        <div style={{ overflowX: 'auto', borderRadius: '8px', border: '1px solid var(--border-color-light)' }}>
          <table className={styles.activityTable}>
            <thead>
              <tr>
                <th className={styles.th} data-label="Fecha/Hora">Fecha/Hora</th>
                <th className={styles.th} data-label="Acción">Acción</th>
                <th className={styles.th} data-label="Usuario">Usuario</th>
                <th className={styles.th} data-label="Dirección IP">Dirección IP</th>
                <th className={styles.th} data-label="Detalles">Detalles</th>
              </tr>
            </thead>
            <tbody>
              {activityLog.length > 0 ? (
                activityLog.map((entry) => (
                  <tr key={entry.id}>
                    <td className={styles.td} data-label="Fecha/Hora">{entry.date}</td>
                    <td className={styles.td} data-label="Acción">{entry.action}</td>
                    <td className={styles.td} data-label="Usuario">{entry.user === 'self' ? (user ? user.fullName || user.username || user.id : 'N/A') : entry.user}</td>
                    <td className={styles.td} data-label="Dirección IP">{entry.ip}</td>
                    <td className={styles.td} data-label="Detalles">{entry.details}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className={styles.td} style={{ textAlign: 'center', padding: '2rem' }}>No hay actividad reciente para mostrar.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </motion.div>

      {/* Connected Devices */}
      <motion.div
        className={styles.section}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.5, duration: 0.5, ease: "easeOut" }}
      >
        <h4 className={styles.subTitle}>Dispositivos Conectados</h4>
        <p className={styles.text}>
          Visualiza y gestiona las sesiones activas en tu cuenta. Puedes cerrar sesión en dispositivos individuales.
        </p>
        <ul style={{ listStyleType: 'none', paddingLeft: 0, margin: 0 }}>
          {connectedDevices.length > 0 ? (
            connectedDevices.map((device) => (
              <li key={device.id} className={styles.listItem}>
                <div>
                  <span className={styles.label}>Tipo de Dispositivo:</span>
                  <span className={styles.value}>{device.type} {device.current && <span className={styles.currentDeviceIndicator}>(Sesión Actual)</span>}</span>
                  <br />
                  <span className={styles.label}>Ubicación:</span>
                  <span className={styles.value}>{device.location}</span>
                  <br />
                  <span className={styles.label}>Última Actividad:</span>
                  <span className={styles.value}>{device.lastActivity}</span>
                </div>
                {!device.current && (
                  <button className={`${styles.button} ${styles.buttonDanger}`} onClick={() => handleRevokeDevice(device.id)}>
                    Cerrar Sesión
                  </button>
                )}
              </li>
            ))
          ) : (
            <li className={styles.listItem} style={{ justifyContent: 'center' }}>
              <p className={styles.value} style={{ textAlign: 'center', margin: 0 }}>No hay dispositivos conectados.</p>
            </li>
          )}
        </ul>
        <button className={`${styles.button} ${styles.buttonDanger}`} onClick={handleRevokeAllDevices} style={{ width: '100%' }}>
          Cerrar Sesión en Todos los Dispositivos
        </button>
      </motion.div>

      {/* Application Permissions */}
      <motion.div
        className={styles.section}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.6, duration: 0.5, ease: "easeOut" }}
      >
        <h4 className={styles.subTitle}>Permisos de Aplicación</h4>
        <p className={styles.text}>
          Revisa y revoca el acceso de aplicaciones de terceros que se han conectado a tu cuenta vía OAuth.
        </p>
        <ul style={{ listStyleType: 'none', paddingLeft: 0, margin: 0 }}>
          {appPermissions.length > 0 ? (
            appPermissions.map((app) => (
              <li key={app.id} className={styles.listItem}>
                <div>
                  <span className={styles.label}>Aplicación:</span>
                  <span className={styles.value}>{app.name}</span>
                  <br />
                  <span className={styles.label}>Acceso:</span>
                  <span className={styles.value}>{app.access}</span>
                </div>
                <button className={`${styles.button} ${styles.buttonDanger}`} onClick={() => handleRevokeAppPermission(app.id)}>
                  Revocar Acceso
                </button>
              </li>
            ))
          ) : (
            <li className={styles.listItem} style={{ justifyContent: 'center' }}>
              <p className={styles.value} style={{ textAlign: 'center', margin: 0 }}>No hay aplicaciones de terceros conectadas.</p>
            </li>
          )}
        </ul>
      </motion.div>

      {/* Legal Documents (Privacy Policy and Terms of Service) */}
      <motion.div
        className={styles.section}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.7, duration: 0.5, ease: "easeOut" }}
      >
        <h4 className={styles.subTitle}>Documentos Legales</h4>
        <p className={styles.text}>
          Accede a nuestra política de privacidad y términos de servicio para entender mejor cómo gestionamos tus datos.
        </p>
        <ul style={{ listStyleType: 'none', paddingLeft: 0, margin: 0, marginTop: '1rem' }}>
          <li style={{ marginBottom: '0.75rem' }}>
            <Link
              href="/legal/privacy-policy"
              onClick={(e) => { e.preventDefault(); router.push('/legal/privacy-policy'); }}
              className={styles.link}
            >
              Política de Privacidad
            </Link>
          </li>
          <li>
            <Link
              href="/legal/terms"
              onClick={(e) => { e.preventDefault(); router.push('/legal/terms'); }}
              className={styles.link}
            >
              Términos de Servicio
            </Link>
          </li>
        </ul>
      </motion.div>

      {/* Account Deletion */}
      <motion.div
        className={`${styles.section} ${styles.deleteAccountSection}`}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.8, duration: 0.5, ease: "easeOut" }}
      >
        <h4 className={`${styles.subTitle} ${styles.subTitleDanger}`}>
          Eliminar Cuenta Permanentemente
        </h4>
        <p className={styles.text}>
          ¡Cuidado! Esta acción es **irreversible**. Eliminará permanentemente tu cuenta y todos los datos asociados a ella.
        </p>
        <button className={`${styles.button} ${styles.buttonDanger}`} onClick={handleDeleteAccount}>
          Eliminar Mi Cuenta
        </button>
      </motion.div>

      {/* Modern Custom Modal with Framer Motion */}
      <AnimatePresence>
        {showModal && (
          <motion.div
            className={styles.modalOverlay}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <motion.div
              className={styles.modalContent}
              initial={{ y: -50, opacity: 0, scale: 0.95 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: 50, opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.3, ease: "easeOut" }}
            >
              {/* Optional close button for modal (top right corner) */}
              <button
                onClick={handleModalClose}
                style={{
                  position: 'absolute',
                  top: '1rem',
                  right: '1rem',
                  background: 'none',
                  border: 'none',
                  color: darkMode ? 'var(--text-color-secondary)' : '#888',
                  cursor: 'pointer',
                  fontSize: '1.5rem',
                  lineHeight: 1,
                  padding: '0.2rem',
                  borderRadius: '50%',
                  transition: 'background-color 0.2s ease, color 0.2s ease',
                  zIndex: 10, // Ensure it's clickable
                }}
              >
                &times;
              </button>

              <h3 className={styles.modalTitle}>{modalTitle}</h3>
              <p className={styles.modalMessage}>{modalMessage}</p>
              {modalType === 'confirm' ? (
                <div className={styles.modalActions}>
                  <button className={`${styles.modalButton} ${styles.modalCancelButton}`} onClick={handleModalClose}>
                    Cancelar
                  </button>
                  <button className={`${styles.modalButton} ${styles.modalConfirmButton}`} onClick={handleModalConfirm}>
                    Confirmar
                  </button>
                </div>
              ) : (
                <button className={`${styles.modalButton} ${styles.modalInfoButton}`} onClick={handleModalClose}>
                  Entendido
                </button>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}