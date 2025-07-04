// app/meta-data-deletion/page.tsx
export default function MetaDataDeletionPage() {
  return (
    <main style={{ padding: '2rem', maxWidth: '600px', margin: '0 auto', fontFamily: 'sans-serif' }}>
      <h1>Data Deletion Instructions</h1>
      <p>
        If you wish to delete your data from Storely AI, please follow these steps:
      </p>
      <ol>
        <li>Go to your Facebook account settings.</li>
        <li>Navigate to <strong>Settings & Privacy → Settings → Apps and Websites</strong>.</li>
        <li>Find our app <strong>Storely AI</strong> in the list of active apps.</li>
        <li>Click <strong>Remove</strong> to disconnect the app from your account.</li>
        <li>
          Once removed, Facebook will automatically send a secure request to our system to delete your
          related data from our database.
        </li>
      </ol>
      <p>
        For any questions or if you would like to request manual deletion, please contact us at:&nbsp;
        <a href="mailto:support@storelyai.com">support@storelyai.com</a>.
      </p>
      <p>
        For more information, please see our&nbsp;
        <a href="/privacy-policy" target="_blank" rel="noopener noreferrer">
          Privacy Policy
        </a>.
      </p>
    </main>
  );
}
