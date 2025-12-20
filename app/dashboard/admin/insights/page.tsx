'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
    ThumbsUp, 
    ThumbsDown, 
    Brain, 
    Calendar, 
    User, 
    Lightbulb, 
    BarChart3, 
    RefreshCw, 
    ChevronRight 
} from 'lucide-react';

export default function AdminInsightsPage() {
    const [insights, setInsights] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const API_URL = '/api/daily-question/proactive-ideas/feedback';

    const fetchInsights = async () => {
        setLoading(true);
        try {
            const response = await fetch(API_URL);
            const data = await response.json();
            if (Array.isArray(data)) {
                setInsights(data);
            }
        } catch (err) {
            console.error('Error fetching insights:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchInsights();
    }, []);

    // Cálculos de métricas
    const total = insights.length;
    const brutalCount = insights.filter(i => i.rating === 1).length;
    const mediocreCount = insights.filter(i => i.rating === 0).length;
    const winRate = total > 0 ? ((brutalCount / total) * 100).toFixed(1) : "0";

    return (
        <div style={{ 
            padding: '2.5rem', 
            maxWidth: '1300px', 
            margin: '0 auto', 
            minHeight: '100vh',
            fontFamily: 'system-ui, -apple-system, sans-serif'
        }}>
            
            {/* Header Estratégico */}
            <header style={{ 
                display: 'flex', 
                justifyContent: 'space-between', 
                alignItems: 'center', 
                marginBottom: '3rem' 
            }}>
                <div>
                    <h1 style={{ 
                        fontSize: '2.6rem', 
                        fontWeight: 900, 
                        margin: 0, 
                        display: 'flex', 
                        alignItems: 'center', 
                        gap: '12px',
                        letterSpacing: '-0.03em'
                    }}>
                        <Brain size={44} color="#5C2D91" strokeWidth={2.5} /> 
                        Insights de Cerbero
                    </h1>
                    <p style={{ color: '#666', fontSize: '1.1rem', marginTop: '0.4rem' }}>
                        Consola de entrenamiento y auditoría de valor proactivo.
                    </p>
                </div>
                
                <motion.button 
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                    onClick={fetchInsights}
                    style={refreshBtnStyle}
                >
                    <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
                    Sincronizar Cerebro
                </motion.button>
            </header>

            {/* Grid de KPIs */}
            <div style={{ 
                display: 'grid', 
                gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', 
                gap: '1.5rem', 
                marginBottom: '4rem' 
            }}>
                <StatCard 
                    icon={<Lightbulb color="#FFB300" />} 
                    label="Ideas Totales" 
                    value={total} 
                    color="#FFF9C4" 
                />
                <StatCard 
                    icon={<ThumbsUp color="#4CAF50" />} 
                    label="Calificadas como Brutal" 
                    value={brutalCount} 
                    color="#E8F5E9" 
                />
                <StatCard 
                    icon={<BarChart3 color="#5C2D91" />} 
                    label="Eficiencia IA (Win Rate)" 
                    value={`${winRate}%`} 
                    color="#F3E5F5" 
                />
            </div>

            {/* Listado de Auditoría */}
            <section style={{ 
                background: '#ffffff', 
                borderRadius: '2rem', 
                boxShadow: '0 15px 35px rgba(0,0,0,0.05)',
                border: '1px solid #eee',
                overflow: 'hidden'
            }}>
                <div style={{ padding: '1.5rem 2rem', background: '#fafafa', borderBottom: '1px solid #eee' }}>
                    <h2 style={{ fontSize: '1rem', fontWeight: 800, color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em', margin: 0 }}>
                        Historial de Entrenamiento
                    </h2>
                </div>

                <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <thead>
                            <tr style={{ textAlign: 'left', borderBottom: '1px solid #eee' }}>
                                <th style={thStyle}>Valoración</th>
                                <th style={thStyle}>Idea / Insight Analizado</th>
                                <th style={thStyle}>Detalles del Evento</th>
                            </tr>
                        </thead>
                        <tbody>
                            <AnimatePresence>
                                {loading ? (
                                    <tr><td colSpan={3} style={{ padding: '5rem', textAlign: 'center', color: '#999' }}>Accediendo a la base de datos de Cerbero...</td></tr>
                                ) : insights.map((item) => (
                                    <tr key={item.id} style={{ borderBottom: '1px solid #f9f9f9', transition: 'background 0.2s' }}>
                                        <td style={{ padding: '1.5rem' }}>
                                            <div style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '8px',
                                                fontWeight: 800,
                                                fontSize: '0.8rem',
                                                padding: '6px 12px',
                                                borderRadius: '20px',
                                                width: 'fit-content',
                                                background: item.rating === 1 ? '#E8F5E9' : '#FFEBEE',
                                                color: item.rating === 1 ? '#2E7D32' : '#C62828'
                                            }}>
                                                {item.rating === 1 ? <ThumbsUp size={14} /> : <ThumbsDown size={14} />}
                                                {item.rating === 1 ? 'BRUTAL' : 'MEDIOCRE'}
                                            </div>
                                        </td>
                                        <td style={{ padding: '1.5rem' }}>
                                            <p style={{ margin: 0, fontWeight: 500, fontSize: '1.05rem', color: '#1a1a1a', lineHeight: 1.5, maxWidth: '650px' }}>
                                                "{item.content}"
                                            </p>
                                        </td>
                                        <td style={{ padding: '1.5rem' }}>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.85rem', color: '#888' }}>
                                                <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><User size={14} /> ID: {item.user_id.slice(0, 8)}</span>
                                                <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Calendar size={14} /> {new Date(item.created_at).toLocaleDateString()}</span>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </AnimatePresence>
                        </tbody>
                    </table>
                </div>
            </section>
        </div>
    );
}

// --- Estilos Auxiliares ---

const thStyle = {
    padding: '1.2rem 2rem',
    color: '#444',
    fontSize: '0.9rem',
    fontWeight: 700
};

const refreshBtnStyle = {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '0.8rem 1.4rem',
    background: '#fff',
    border: '1px solid #ddd',
    borderRadius: '1rem',
    cursor: 'pointer',
    fontWeight: 600,
    boxShadow: '0 4px 10px rgba(0,0,0,0.03)'
};

function StatCard({ icon, label, value, color }: any) {
    return (
        <div style={{ 
            background: '#fff', 
            padding: '2rem', 
            borderRadius: '1.5rem', 
            border: '1px solid #eee',
            display: 'flex',
            alignItems: 'center',
            gap: '1.5rem'
        }}>
            <div style={{ 
                background: color, 
                padding: '1rem', 
                borderRadius: '1.2rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
            }}>
                {icon}
            </div>
            <div>
                <p style={{ margin: 0, fontSize: '0.9rem', color: '#888', fontWeight: 600, textTransform: 'uppercase' }}>{label}</p>
                <h3 style={{ margin: 0, fontSize: '1.8rem', fontWeight: 900, color: '#111' }}>{value}</h3>
            </div>
        </div>
    );
}