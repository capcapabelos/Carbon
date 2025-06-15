'use client';

import { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser, useAuth } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import React from 'react';
// Import the new CSS module
import styles from '@/components/dashboard/ui/SecuritySettings.module.css';

export default function SecuritySettings() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { signOut } = useAuth();
  const router = useRouter();

  // Component local states
  const [is2FAEnabled, setIs2FAEnabled] = useState<boolean>(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);

  // States for confirmation/message modal (with improved styles)
  const [showModal, setShowModal] = useState(false);
  const [modalMessage, setModalMessage] = useState('');
  const [modalTitle, setModalTitle] = useState('');
  const [modalType, setModalType] = useState<'info' | 'confirm'>('info');
  const [modalAction, setModalAction] = useState<(() => void) | null>(null);

  // --- SIMULATED DATA ---
  // ACTIVITY LOG (SIMULATED DATA)
  const [activityLog, setActivityLog] = useState<
    Array<{ id: number; date: string; action: string; user: string; ip: string; details: string }>
  >([
    { id: 1, date: '2025-06-05 10:30', action: 'Successful login', user: 'self', ip: '192.168.1.1', details: 'Via Chrome on Windows' },
    { id: 2, date: '2025-06-04 14:00', action: 'Changed password', user: 'self', ip: '192.168.1.5', details: 'From mobile device' },
    { id: 3, date: '2025-06-03 09:15', action: 'AI feature usage', user: 'self', ip: '192.168.1.10', details: 'Generated report XYZ' },
  ]);

  // CONNECTED DEVICES (SIMULATED DATA)
  const [connectedDevices, setConnectedDevices] = useState<
    Array<{ id: number; type: string; location: string; lastActivity: string; current: boolean }>
  >([
    { id: 1, type: 'Desktop (Chrome on Windows)', location: 'A Coruña, Spain', lastActivity: 'Just now', current: true },
    { id: 2, type: 'Mobile (Safari on iOS)', location: 'Madrid, Spain', lastActivity: '2 hours ago', current: false },
  ]);

  // APPLICATION PERMISSIONS (SIMULATED DATA)
  const [appPermissions, setAppPermissions] = useState<
    Array<{ id: number; name: string; access: string }>
  >([
    { id: 1, name: 'Third-Party Analytics', access: 'Read-only access to usage data' },
    { id: 2, name: 'Marketing Automation Tool', access: 'Access to email and name' },
  ]);

  // --- Modal Functions (using improved styles) ---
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

  // --- Logic Functions (some still simulated, others with Clerk) ---

  const handleToggle2FA = () => {
    setIs2FAEnabled(!is2FAEnabled);
    if (!is2FAEnabled) {
      setRecoveryCodes(['CODE-ABC-123', 'CODE-DEF-456', 'CODE-GHI-789']);
      showCustomModal('2FA Habilitada (simulado)', 'Se han generado códigos de recuperación. Guárdalos.');
    } else {
      setRecoveryCodes([]);
      showCustomModal('2FA Deshabilitada (simulado)', 'La autenticación de dos factores ha sido deshabilitada.');
    }
  };

  const handleManage2FA = () => {
    router.push('/user-profile');
    showCustomModal('Redirección', 'Redirigiendo a la configuración de 2FA en tu perfil de Clerk.');
  };

  const handleGenerateNewRecoveryCodes = () => {
    showCustomModal('Códigos de Recuperación', 'Se han generado nuevos códigos de recuperación (simulado). ¡Guárdalos de forma segura!');
    setRecoveryCodes(['NEW-CODE-111', 'NEW-CODE-222', 'NEW-CODE-333']);
  };

  // Simulated logic for Revoking Device, interacting with local state
  const handleRevokeDevice = (id: number) => {
    showCustomModal(
      "Confirmar Cierre de Sesión",
      "¿Estás seguro de que quieres cerrar sesión en este dispositivo?",
      "confirm",
      () => {
        setConnectedDevices(connectedDevices.filter(device => device.id !== id));
        showCustomModal('Acción Realizada', 'Sesión cerrada en el dispositivo (simulado).');
      }
    );
  };

  // Simulated logic for Revoking All Devices, interacting with local state
  const handleRevokeAllDevices = () => {
    showCustomModal(
      "Confirmar Cierre General",
      "¿Estás seguro de que quieres cerrar sesión en todos los demás dispositivos? Esto también cerrará tu sesión actual.",
      "confirm",
      async () => {
        setConnectedDevices(connectedDevices.filter(device => device.current)); // Keep only the current session (simulated)
        await signOut(); // Sign out the current session with Clerk
        showCustomModal('Acción Realizada', 'Has cerrado sesión en todos los demás dispositivos (simulado) y en tu sesión actual.');
        router.push('/'); // Redirect to login or main page
      }
    );
  };

  const handleRevokeAppPermission = (id: number) => {
    showCustomModal(
      "Revocar Acceso",
      "¿Estás seguro de que quieres revocar el acceso a esta aplicación?",
      "confirm",
      () => {
        setAppPermissions(appPermissions.filter(app => app.id !== id));
        showCustomModal('Acción Realizada', 'Acceso de la aplicación revocado.');
      }
    );
  };

  const handleDeleteAccount = () => {
    showCustomModal(
      "¡Eliminar Cuenta Permanentemente!",
      "¿Estás absolutamente seguro de que quieres eliminar tu cuenta? Esta acción no se puede deshacer.",
      "confirm",
      async () => {
        if (user) {
          try {
            await user.delete();
            showCustomModal('Cuenta Eliminada', 'Tu cuenta ha sido eliminada. Redirigiendo...');
            router.push('/');
          } catch (error) {
            console.error('Error al eliminar la cuenta:', error);
            showCustomModal('Error', 'Hubo un error al eliminar tu cuenta. Inténtalo de nuevo.');
          }
        } else {
          showCustomModal('Error', 'No hay usuario autenticado para eliminar.');
        }
      }
    );
  };

  // --- Component Rendering ---

  // Show loading state while Clerk initializes
  if (!isLoaded) {
    return (
      <div className={styles.container} style={{ color: darkMode ? 'var(--color-text-main)' : 'var(--color-text-main)' }}>
        Cargando configuración de seguridad...
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <h3 className={styles.title}>Security</h3>
      <p className={styles.description}>Control password, 2FA, and other security measures for your account.</p>

      {/* Two-Factor Authentication (2FA) */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Two-Factor Authentication (2FA)</h4>
        <p className={styles.text}>
          Añade una capa extra de seguridad a tu cuenta habilitando la autenticación de dos factores (2FA).
          Esto requiere un código de tu dispositivo móvil además de tu contraseña para iniciar sesión.
        </p>

        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '1rem' }}>
          <span className={styles.label}>Estado:</span>
          <span className={styles.value} style={{ color: user?.twoFactorEnabled ? 'var(--color-success)' : 'var(--color-danger)' }}>
            {user?.twoFactorEnabled ? 'Habilitado' : 'Deshabilitado'}
          </span>
        </div>

        <div>
          <p className={styles.text}>
            Para gestionar la autenticación de dos factores, incluyendo la activación, desactivación y códigos de recuperación, puedes hacerlo desde tu perfil de usuario.
          </p>
          <button className={`${styles.button} ${styles.buttonPrimary}`} onClick={handleManage2FA}>
            Gestionar 2FA
          </button>
        </div>
      </div>

      {/* Activity Log / Audit Log */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Registro de Actividad</h4>
        <p className={styles.text}>
          Revisa las acciones importantes realizadas en tu cuenta, incluyendo inicios de sesión y cambios de configuración.
        </p>
        <div style={{ overflowX: 'auto' }}>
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
              {activityLog.map((entry) => (
                <tr key={entry.id}>
                  <td className={styles.td} data-label="Fecha/Hora">{entry.date}</td>
                  <td className={styles.td} data-label="Acción">{entry.action}</td>
                  <td className={styles.td} data-label="Usuario">{user?.id === 'self' ? user.id : entry.user}</td>
                  <td className={styles.td} data-label="Dirección IP">{entry.ip}</td>
                  <td className={styles.td} data-label="Detalles">{entry.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Connected Devices (With simulated data) */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Dispositivos Conectados</h4>
        <p className={styles.text}>
          Gestiona los dispositivos actualmente conectados a tu cuenta.
        </p>
        <ul style={{ listStyleType: 'none', paddingLeft: 0 }}>
          {connectedDevices.map((device) => (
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
          ))}
        </ul>
        <button className={`${styles.button} ${styles.buttonDanger}`} onClick={handleRevokeAllDevices}>
          Cerrar Sesión en Todos los Dispositivos
        </button>
      </div>

      {/* Application Permissions */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Permisos de Aplicación</h4>
        <p className={styles.text}>
          Revisa y revoca el acceso de aplicaciones de terceros conectadas a tu cuenta via OAuth.
        </p>
        {appPermissions.length > 0 ? (
          <ul style={{ listStyleType: 'none', paddingLeft: 0 }}>
            {appPermissions.map((app) => (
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
            ))}
          </ul>
        ) : (
          <p className={styles.value}>No hay aplicaciones de terceros conectadas.</p>
        )}
      </div>

      {/* Privacy Policy and Terms of Service */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Documentos Legales</h4>
        <p className={styles.text}>
          Accede a nuestros documentos legales para más información sobre cómo manejamos tus datos y nuestros términos de servicio.
        </p>
        <ul style={{ listStyleType: 'none', paddingLeft: 0 }}>
          <li style={{ marginBottom: '0.5rem' }}>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                router.push('/legal/privacy-policy');
              }}
              className={styles.link}
            >
              Política de Privacidad
            </a>
          </li>
          <li>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                router.push('/legal/terms');
              }}
              className={styles.link}
            >
              Términos de Servicio
            </a>
          </li>
        </ul>
      </div>

      {/* Account Deletion */}
      <div className={`${styles.section} ${styles.deleteAccountSection}`}>
        <h4 className={`${styles.subTitle} ${styles.subTitleDanger}`}>
          Eliminar Cuenta
        </h4>
        <p className={styles.text}>
          Elimina permanentemente tu cuenta y todos los datos asociados. Esta acción no se puede deshacer.
        </p>
        <button className={`${styles.button} ${styles.buttonDanger}`} onClick={handleDeleteAccount}>
          Eliminar Mi Cuenta
        </button>
      </div>

      {/* Modern Custom Modal */}
      {showModal && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalContent}>
            <h3 className={styles.modalTitle}>{modalTitle}</h3>
            <p className={styles.modalMessage}>{modalMessage}</p>
            {modalType === 'confirm' ? (
              <div className={styles.modalActions}>
                <button className={styles.modalCancelButton} onClick={handleModalClose}>
                  Cancelar
                </button>
                <button className={styles.modalConfirmButton} onClick={handleModalConfirm}>
                  Confirmar
                </button>
              </div>
            ) : (
              <button className={styles.modalInfoButton} onClick={handleModalClose}>
                Entendido
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}