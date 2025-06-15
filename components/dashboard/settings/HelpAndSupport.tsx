'use client';
import { useState } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import styles from '@/components/dashboard/ui/HelpAndSupportSettings.module.css'; // Import the new CSS module

export default function HelpAndSupportSettings() {
  const { darkMode } = useDarkMode();

  // Dummy data for demonstration purposes
  const faqs = [
    {
      id: 1,
      question: "How do I optimize product descriptions using AI?",
      answer: "Navigate to 'Product Settings', select the product, and use the 'Generate Description' AI tool. Experiment with keywords for better results."
    },
    {
      id: 2,
      question: "What integrations are available",
      answer: "We support integrations "
    },
    {
      id: 3,
      question: "How is billing handled for AI usage?",
      answer: "AI usage is billed based on the number of generated outputs and complexity. You can monitor your usage in the 'Billing' section."
    },
  ];

  const knowledgeArticles = [
    {
      id: 1,
      title: "Getting Started with AI Product Recommendations",
      summary: "A step-by-step guide to setting up and optimizing AI-powered product recommendations ."
    },
    {
      id: 2,
      title: "Understanding AI-Driven Content Generation",
      summary: "Learn how our AI crafts engaging product descriptions, marketing copy, and blog ideas."
    },
    {
      id: 3,
      title: "Integrating ",
      summary: "Detailed instructions "
    },
  ];

  return (
    <div className={styles.container}>
      <h3 className={styles.title}>Help and Support</h3>
      <p className={styles.description}>
        Find answers to your questions, access detailed guides, and get in touch with our support team.
      </p>

      {/* 1. Search Bar */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Search Help Articles</h4>
        <input
          type="text"
          placeholder="Search for FAQs, articles, or keywords..."
          className={styles.inputField}
          // In a real app, you'd add state and onChange handler for search
        />
        <button className={`${styles.button} ${styles.buttonPrimary}`}>Search</button>
      </div>

      {/* 2. Preguntas Frecuentes (FAQ) */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Frequently Asked Questions (FAQ)</h4>
        <p className={styles.text}>Browse common questions grouped by topics related to our platform.</p>
        <div>
          {faqs.map((faq) => (
            <div key={faq.id} className={styles.faqArticleItem}>
              <h5 className={styles.faqArticleTitle}>{faq.question}</h5>
              <p className={styles.faqArticleSummary}>{faq.answer}</p>
            </div>
          ))}
          {/* Link to full FAQ page if available */}
          <a href="/help/faq" className={styles.link}>View all FAQs</a>
        </div>
      </div>

      {/* 3. Base de Conocimientos/Artículos */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Knowledge Base / Articles</h4>
        <p className={styles.text}>Detailed guides and tutorials to help you master every feature.</p>
        <div>
          {knowledgeArticles.map((article) => (
            <div key={article.id} className={styles.faqArticleItem}>
              <h5 className={styles.faqArticleTitle}>{article.title}</h5>
              <p className={styles.faqArticleSummary}>{article.summary}</p>
              {/* In a real app, this would link to the specific article page */}
              <a href={`/help/article/${article.id}`} className={styles.link}>Read more</a>
            </div>
          ))}
          <a href="/help/articles" className={styles.link}>Explore all articles</a>
        </div>
      </div>

      {/* 4. Glosario de Términos */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Glossary of Terms</h4>
        <p className={styles.text}>Understand key technical </p>
        <a href="/help/glossary" className={styles.link}>View Glossary</a>
      </div>

      {/* 5. Sistema de Tickets/Formulario de Contacto */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Contact Support</h4>
        <p className={styles.text}>
          For specific inquiries or issues, please fill out the form below. We aim to respond within 24-48 hours.
        </p>
        <form onSubmit={(e) => { e.preventDefault(); alert('Support ticket submitted! (simulated)'); /* Add actual submission logic here */ }}>
          <input type="text" placeholder="Your Name" className={styles.inputField} required />
          <input type="email" placeholder="Your Email" className={styles.inputField} required />
          <input type="text" placeholder="Subject" className={styles.inputField} required />
          <textarea placeholder="Describe your issue in detail..." className={`${styles.inputField} ${styles.textareaField}`} required></textarea>
          {/* Add file attachment input if needed */}
          <button type="submit" className={`${styles.button} ${styles.buttonPrimary}`}>Submit Ticket</button>
        </form>
      </div>

      {/* 6. Mejores Prácticas */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Best Practices & Guides</h4>
        <p className={styles.text}>
          Discover tips and strategies to leverage our AI functionalities 
        </p>
        <a href="/help/best-practices" className={styles.link}>Explore Best Practices</a>
      </div>

      {/* 7. Solución de Problemas Comunes de IA */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Common AI Troubleshooting</h4>
        <p className={styles.text}>
          Guides to help you understand and resolve specific issues related to AI performance, such as relevance or accuracy.
        </p>
        <a href="/help/ai-troubleshooting" className={styles.link}>View Troubleshooting Guides</a>
      </div>

      {/* 8. Opción para Dar Feedback */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Give Feedback</h4>
        <p className={styles.text}>
          Your feedback helps us improve! Share suggestions, report bugs, or request new features.
        </p>
        <button className={`${styles.button} ${styles.buttonPrimary}`} onClick={() => alert('Feedback form or modal would open here (simulated)!')}>
          Send Feedback
        </button>
      </div>

      {/* 9. Registro de Cambios (Changelog) */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Changelog</h4>
        <p className={styles.text}>
          Stay updated with the latest new features, improvements, and bug fixes in our application.
        </p>
        <a href="/changelog" className={styles.link}>View Changelog</a>
      </div>

      {/* 10. Estado del Sistema (Status Page) */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>System Status</h4>
        <p className={styles.text}>
          Check the current operational status of our services and any scheduled maintenance.
        </p>
        <a href="https://your-status-page-url.com" target="_blank" rel="noopener noreferrer" className={styles.link}>
          Go to Status Page (External Link)
        </a>
      </div>

      {/* 11. Blog/Artículos de la Empresa */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>Our Blog</h4>
        <p className={styles.text}>
          Read relevant content AI insights, and marketing strategies.
        </p>
        <a href="https://your-company-blog-url.com" target="_blank" rel="noopener noreferrer" className={styles.link}>
          Visit Our Blog (External Link)
        </a>
      </div>

      {/* 12. Comunidad/Foro de Usuarios (Opcional) */}
      <div className={styles.section}>
        <h4 className={styles.subTitle}>User Community</h4>
        <p className={styles.text}>
          Connect with other users, share tips, and find solutions in our community forum.
        </p>
        <a href="https://your-community-forum-url.com" target="_blank" rel="noopener noreferrer" className={styles.link}>
          Join the Community (External Link)
        </a>
      </div>
    </div>
  );
}