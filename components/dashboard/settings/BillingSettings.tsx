'use client';
import { useDarkMode } from '@/context/DarkModeContext';
import { useState } from 'react';
import styles from '@/components/dashboard/ui/BillingSettings.module.css'; // Import the CSS module

export default function BillingSettings() {
  const { darkMode } = useDarkMode();
  // La variable themeClass ya no es tan crucial para la mayoría de los estilos
  // porque el cambio de tema se gestiona principalmente a través de las variables CSS globales
  // en globals.css y body[data-theme='dark'].
  // Sin embargo, si tienes algún estilo condicional muy específico no basado en variables,
  // aún podrías necesitarla, pero para colores y fondos, ya no.

  // Basic state for demonstration, you'd likely fetch this data from an API
  const [currentPlan, setCurrentPlan] = useState({
    name: 'Pro',
    features: ['Unlimited AI tokens', '10 active assistants', 'Priority support'],
    billingDate: 'July 5, 2025',
    cost: '$49.99/month',
    currentUsage: {
      aiTokens: { used: 150000, limit: 'Unlimited' },
      activeAssistants: { used: 7, limit: 10 },
    },
  });

  const [paymentMethods, setPaymentMethods] = useState([
    { id: 'card_1', type: 'Visa', last4: '4242', expiry: '12/26', default: true },
    { id: 'card_2', type: 'Mastercard', last4: '1234', expiry: '10/25', default: false },
  ]);

  const [invoices, setInvoices] = useState([
    { id: 'INV-2025-001', date: 'June 5, 2025', amount: '$49.99', status: 'Paid', downloadUrl: '/invoices/INV-2025-001.pdf' },
    { id: 'INV-2025-002', date: 'May 5, 2025', amount: '$49.99', status: 'Paid', downloadUrl: '/invoices/INV-2025-002.pdf' },
  ]);

  const [billingInfo, setBillingInfo] = useState({
    address: '123 Main St, Anytown, CA 90210',
    vatId: 'ES12345678Z',
    nameOnInvoice: 'Acme Corp',
  });

  return (
    <div className={styles.container}>
      {/* Ya no necesitamos themeClass aquí, el color lo gestiona --color-text-main */}
      <h3 className={styles.title}>Billing Settings</h3>
      {/* Ya no necesitamos themeClass aquí, el color lo gestiona --text-color-secondary */}
      <p className={styles.description}>Manage your plan, view invoices, and update payment information.</p>

      {/* Current Plan Information */}
      {/* La sección se adapta a dark/light a través de --card-bg-light y --shadow-default */}
      <div className={styles.section}>
        {/* El subtítulo se adapta a dark/light a través de --text-color-primary y --border-color-light */}
        <h4 className={styles.subTitle}>Your Current Plan</h4>
        {/* Los textos se adaptan a dark/light a través de --text-color-secondary */}
        <p className={styles.text}>Plan Name: <strong>{currentPlan.name}</strong></p>
        <p className={styles.text}>Features: {currentPlan.features.join(', ')}</p>
        <p className={styles.text}>Next Billing Date: {currentPlan.billingDate}</p>
        <p className={styles.text}>Cost: {currentPlan.cost}</p>
        <div style={{ marginTop: '1rem' }}>
          <p className={styles.text}><strong>Current Usage:</strong></p>
          <p className={styles.text}>AI Tokens Used: {currentPlan.currentUsage.aiTokens.used} {currentPlan.currentUsage.aiTokens.limit !== 'Unlimited' && `of ${currentPlan.currentUsage.aiTokens.limit}`}</p>
          <p className={styles.text}>Active Assistants: {currentPlan.currentUsage.activeAssistants.used} of {currentPlan.currentUsage.activeAssistants.limit}</p>
          {/* El placeholder se adapta a dark/light a través de --border-color-light y --border-color-dark */}
          <div className={styles.usageGraphPlaceholder}>
            {/* El texto dentro del placeholder se adapta a dark/light a través de --text-color-secondary */}
            <span className={styles.text}>[Placeholder for Usage Graphs]</span>
          </div>
        </div>
        <button className={`${styles.button} ${styles.primary}`} style={{ marginTop: '1.5rem' }}>Change Plan</button>
      </div>

      {/* Payment Methods */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Payment Methods</h4>
        {paymentMethods.length > 0 ? (
          paymentMethods.map((method) => (
            // El item de método de pago se adapta a dark/light a través de --border-color-light
            <div key={method.id} className={styles.paymentMethodItem}>
              {/* El texto se adapta a dark/light a través de --text-color-secondary */}
              <p className={styles.text}>{method.type} ending in {method.last4} {method.default && '(Default)'}</p>
              <div>
                <button className={`${styles.button} ${styles.primary} ${styles.small}`} style={{ marginRight: '0.5rem' }}>Edit</button>
                {!method.default && (
                  // Aquí aplicamos la clase ghostDanger para el botón Remove
                  <button className={`${styles.button} ${styles.ghostDanger} ${styles.small}`}>Remove</button>
                )}
              </div>
            </div>
          ))
        ) : (
          <p className={styles.text}>No payment methods added yet.</p>
        )}
        <button className={`${styles.button} ${styles.primary}`} style={{ marginTop: '1.5rem' }}>Add New Payment Method</button>
      </div>

      {/* Billing Information */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Billing Information</h4>
        <p className={styles.text}>Address: {billingInfo.address}</p>
        <p className={styles.text}>VAT ID: {billingInfo.vatId}</p>
        <p className={styles.text}>Name on Invoice: {billingInfo.nameOnInvoice}</p>
        <button className={`${styles.button} ${styles.primary}`} style={{ marginTop: '1.5rem' }}>Update Billing Info</button>
      </div>

      {/* Payment History / Invoices */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Payment History / Invoices</h4>
        {invoices.length > 0 ? (
          // La tabla y sus elementos se adaptan a dark/light a través de las variables
          <table className={styles.invoiceTable}>
            <thead>
              {/* La fila de encabezado se adapta a dark/light a través de --border-color-light (usado como background) */}
              <tr className={styles.headerRow}>
                {/* Los th se adaptan a dark/light a través de --text-color-primary y --border-color-light (usado como background) */}
                <th>Invoice ID</th>
                <th>Date</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => (
                // Las filas de la tabla y sus celdas se adaptan a dark/light a través de las variables
                <tr key={invoice.id}>
                  <td className={styles.text}>{invoice.id}</td>
                  <td className={styles.text}>{invoice.date}</td>
                  <td className={styles.text}>{invoice.amount}</td>
                  <td className={styles.text}>{invoice.status}</td>
                  <td>
                    {/* El enlace se adapta a dark/light a través de --primary */}
                    <a href={invoice.downloadUrl} target="_blank" rel="noopener noreferrer" className={styles.link}>Download PDF</a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className={styles.text}>No invoices found.</p>
        )}
      </div>
    </div>
  );
}