'use client';

import React, { useState } from 'react';
import {
    AreaChart, BarChart, BarChart2, Barcode, Book, BookText, Bot, Briefcase, Building2, Calendar, CalendarDays, Camera, Calculator, CircleDollarSign, CircleHelp, ClipboardCopy, ClipboardList, Dumbbell, Facebook, FilePlus, FileSignature, FileText, Folder, Gift, Globe, Handshake, HandshakeIcon, HeartHandshake, ImageOff, ImagePlus, Instagram, Layout, LayoutDashboard, LayoutGrid, Lightbulb, LightbulbOff, LineChartIcon, Linkedin, Link, ListPlus, Mail, Megaphone, MessageCircle, MessageSquareText, Mic, Newspaper, Pen, PenTool, PhoneCall, PieChart, Plane, Rss, RotateCcw, Search, ShieldCheck, ShoppingCart, Smartphone, Sparkles, Store, Target, TrendingUp, Utensils, User, UserCheck, Video, Wallet, Zap, XCircle, Upload, Share2,
} from 'lucide-react';
import Image from 'next/image';
import styles from '@/styles/ProToolsPage.module.css';

// Importamos el avatar de Mara
import MaraImage from '@/public/avatars/turquesacortado.png';

// Importamos los tipos necesarios (asumiendo que existen en tu proyecto)
import type { ActionModalState } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';

// Importamos los modales de la carpeta components/dashboard/modals
import CalendarEventModal from '@/components/dashboard/modals/CalendarEventModal';
import GmailDraftModal from '@/components/dashboard/modals/GmailDraftModal';
import ShopifyProductModal from '@/components/dashboard/modals/ShopifyProductModal';
import GoogleDriveUploadModal from '@/components/dashboard/modals/GoogleDriveUploadModal';
import InstagramPostModal from '@/components/dashboard/modals/InstagramPostModal';
import FacebookPagePostModal from '@/components/dashboard/modals/FacebookPagePostModal';
import LinkedInPostModal from '@/components/dashboard/modals/LinkedInPostModal';
import NotionPageModal from '@/components/dashboard/modals/NotionPageModal';
import SendGmailEmailModal from '@/components/dashboard/modals/SendGmailEmailModal';
import ShopifyProductStockModal from '@/components/dashboard/modals/ShopifyProductStockModal';
import ShopifyProductPriceModal from '@/components/dashboard/modals/ShopifyProductPriceModal';
import GoogleDriveShareFileModal from '@/components/dashboard/modals/GoogleDriveShareFileModal';
import GoogleDriveCreateFolderModal from '@/components/dashboard/modals/GoogleDriveCreateFolderModal';
import NotionPageUpdateModal from '@/components/dashboard/modals/NotionPageUpdateModal';


const allTools: Tool[] = [
    { type: "function", function: { name: "BusinessIdeaGenerator", description: "Genera ideas innovadoras de negocio adaptadas a un objetivo específico. Beneficio: Estimula la creatividad empresarial, ofreciendo ángulos nuevos para proyectos o emprendimientos.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "TargetAudienceAnalyzer", description: "Analiza el público objetivo de tu producto. Beneficio: Ayuda a enfocar campañas de marketing al conocer características y preferencias de tus clientes ideales.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CompetitorAnalyzer", description: "Analiza a tus competidores y destaca fortalezas y debilidades. Beneficio: Proporciona insights estratégicos sobre el mercado, ayudando a ajustar tu estrategia empresarial frente a la competencia.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ProposalBuilder", description: "Genera una propuesta de negocio completa basada en tu oferta. Beneficio: Acelera la redacción de propuestas comerciales profesionales para clientes o inversionistas.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SalesContractGenerator", description: "Genera un contrato de venta claro y vinculante para un cliente. Beneficio: Acelera el proceso legal de ventas, reduciendo errores y tiempos de negociación.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ColdCalling", description: "Escribe un guion para tus llamadas en frío. Beneficio: Genera discursos de venta estructurados y persuasivos para llamadas de prospección, mejorando la tasa de conversión.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ClosingCallScriptWriter", description: "Crea un guion persuasivo para llamadas de cierre de ventas. Beneficio: Aumenta las tasas de cierre al proporcionar un discurso de venta optimizado y adaptado a tu marca.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "DiscoveryCallScriptWriter", description: "Genera un guion para llamadas exploratorias orientadas a lograr compromisos. Beneficio: Prepara diálogos efectivos para entrevistas iniciales de ventas o clientes potenciales.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ColdEmailGenerator", description: "Escribe un correo frío para promover tu producto. Beneficio: Automatiza la redacción de correos de prospección, aumentando la tasa de respuesta en campañas de captación.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "FollowUpEmailGenerator", description: "Genera un correo de seguimiento para un prospecto. Beneficio: Facilita el cierre de ventas recordando a los leads pendientes, incrementando la efectividad en ventas y atención al cliente.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmailListBuilder", description: "Construye una lista de correos objetivo de posibles clientes. Beneficio: Acelera la generación de bases de datos para campañas de email marketing al seleccionar prospectos relevantes automáticamente.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "NegotiationAdvisor", description: "Ofrece orientación para negociar un determinado acuerdo. Beneficio: Proporciona estrategias y frases clave para cerrar tratos comerciales exitosos.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CustomerTestimonial", description: "Redacta un testimonio de cliente convincente para tu producto. Beneficio: Facilita la obtención de reseñas positivas, mejorando la credibilidad y confianza en la marca.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "InvestorUpdatesEmailWriter", description: "Redacta un correo profesional para actualizar inversores sobre logros recientes. Beneficio: Facilita las comunicaciones corporativas importantes, manteniendo informados a los inversores de manera eficiente.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmailOutreachSender", description: "Crea un correo de contacto atractivo para candidatos potenciales. Beneficio: Mejora la captación de talento o leads al generar correos de acercamiento personalizados y efectivos.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "VSLWriter", description: "Redacta una carta de ventas en video (VSL) persuasiva para tu producto. Beneficio: Simplifica la creación de guiones de video de ventas efectivos, lo que puede aumentar la conversión de campañas multimedia.", category: "Mara", parameters: { type: "object", properties: {}, required: [] } } },
];


const TOOLS_REQUIRING_MODAL = allTools.map(tool => tool.function.name);

const toolIcons: { [key: string]: React.ReactNode } = {
    "BusinessIdeaGenerator": <LightbulbOff size={24} />,
    "TargetAudienceAnalyzer": <Target size={24} />,
    "CompetitorAnalyzer": <BarChart2 size={24} />,
    "ProposalBuilder": <FileText size={24} />,
    "SalesContractGenerator": <FileSignature size={24} />,
    "ColdCalling": <PhoneCall size={24} />,
    "ClosingCallScriptWriter": <PhoneCall size={24} />,
    "DiscoveryCallScriptWriter": <Mic size={24} />,
    "ColdEmailGenerator": <Mail size={24} />,
    "FollowUpEmailGenerator": <Mail size={24} />,
    "EmailListBuilder": <ListPlus size={24} />,
    "NegotiationAdvisor": <HandshakeIcon size={24} />,
    "CustomerTestimonial": <HeartHandshake size={24} />,
    "InvestorUpdatesEmailWriter": <Handshake size={24} />,
    "EmailOutreachSender": <Mail size={24} />,
    "VSLWriter": <Video size={24} />,
};

const findTool = (name: string): Tool | undefined => {
    return allTools.find(tool => tool.function.name === name);
};

interface ToolCardProps {
    tool: Tool;
    onOpenModal: (tool: Tool) => void;
}

function ToolCard({ tool, onOpenModal }: ToolCardProps) {
    const { name, description } = tool.function;

    return (
        <div className={styles.card} onClick={() => onOpenModal(tool)}>
            <div className={styles.cardHeader}>
                {toolIcons[name] || <Sparkles size={24} />}
                <h3 className={styles.cardTitle}>{name}</h3>
            </div>
            <p className={styles.cardDescription}>{description.split('. Beneficio:')[0]}.</p>
        </div>
    );
}

interface ActionModalManagerProps {
    modalState: ActionModalState | null;
    onModalAction: (
        status: 'confirmed' | 'cancelled',
        modifiedArgs?: any,
        originalModalState?: ActionModalState
    ) => void;
}

const ActionModalManager: React.FC<ActionModalManagerProps> = ({ modalState, onModalAction }) => {
    if (!modalState) return null;

    const ModalComponents: { [key: string]: React.ComponentType<any> } = {
        createGoogleCalendarEvent: CalendarEventModal,
        createGmailDraft: GmailDraftModal,
        createShopifyProduct: ShopifyProductModal,
        uploadGoogleDriveFile: GoogleDriveUploadModal,
        createInstagramPost: InstagramPostModal,
        createFacebookPagePost: FacebookPagePostModal,
        createLinkedInPost: LinkedInPostModal,
        createNotionPage: NotionPageModal,
        sendGmailEmail: SendGmailEmailModal,
        updateShopifyProductStock: ShopifyProductStockModal,
        updateShopifyProductPrice: ShopifyProductPriceModal,
        shareGoogleDriveFile: GoogleDriveShareFileModal,
        createGoogleDriveFolder: GoogleDriveCreateFolderModal,
        updateNotionPage: NotionPageUpdateModal,
    };

    const SpecificModal = ModalComponents[modalState.functionName];

    if (!SpecificModal) {
        console.warn(`No se ha definido un componente de modal específico para la función: ${modalState.functionName}. Se muestra el modal genérico.`);
        return (
            <div className={styles.modalBackdrop}>
                <div className={styles.genericModal}>
                    <h2>{modalState.functionName}</h2>
                    <p>Esta acción podría requerir información adicional. Por favor, completa los detalles:</p>
                    <p>Argumentos iniciales: {JSON.stringify(modalState.arguments)}</p>
                    <button onClick={() => onModalAction('confirmed', modalState.arguments, modalState)} className={styles.cardButton}>
                        Confirmar Acción (Simulado)
                    </button>
                    <button onClick={() => onModalAction('cancelled', undefined, modalState)} className={styles.cancelButton}>
                        Cancelar
                    </button>
                </div>
            </div>
        );
    }

    const detailsToPass = modalState.result && modalState.result.action_details ? modalState.result.action_details : {};

    return (
        <SpecificModal
            isOpen={true}
            onConfirm={(modifiedArgs: any) => onModalAction('confirmed', modifiedArgs, modalState)}
            onCancel={() => onModalAction('cancelled', undefined, modalState)}
            actionDetails={detailsToPass}
            initialArgs={modalState.arguments}
        />
    );
};

export default function MaraToolsPage() {
    const [showActionModal, setShowActionModal] = useState<ActionModalState | null>(null);

    const handleOpenModal = (tool: Tool) => {
        if (TOOLS_REQUIRING_MODAL.includes(tool.function.name)) {
            console.log(`Iniciando modal para la herramienta: ${tool.function.name}`);
            setShowActionModal({
                type: 'modal_action',
                functionName: tool.function.name,
                arguments: {},
            });
        } else {
            console.log(`Ejecutando herramienta sin modal (directo): ${tool.function.name}`);
            alert(`Acción "${tool.function.name}" ejecutada directamente (simulado).`);
        }
    };

    const handleModalAction = (
        status: 'confirmed' | 'cancelled',
        modifiedArgs?: any,
        originalModalState?: ActionModalState
    ) => {
        console.log(`Modal cerrado: ${status}. Herramienta: ${originalModalState?.functionName}`);
        setShowActionModal(null);

        if (status === 'confirmed' && originalModalState) {
            console.log("Llamada a API con la acción confirmada:", {
                functionName: originalModalState.functionName,
                arguments: modifiedArgs || originalModalState.arguments,
                isModalConfirmation: true,
            });
            alert(`Acción "${originalModalState.functionName}" confirmada con argumentos: ${JSON.stringify(modifiedArgs || originalModalState.arguments)} (simulado).`);
        } else if (status === 'cancelled' && originalModalState) {
            console.log("Llamada a API con la acción cancelada:", {
                functionName: originalModalState.functionName,
                isModalCancelled: true,
            });
            alert(`Acción "${originalModalState.functionName}" cancelada (simulado).`);
        }
    };

    const maraCategory = {
        name: "Mara",
        description: "Especialista en conversión, growth y decisiones de negocio.",
        icon: <Image src={MaraImage} alt="Mara Avatar" width={200} height={300} className={styles.categoryAvatar} />,
        tools: [
            findTool('BusinessIdeaGenerator'),
            findTool('TargetAudienceAnalyzer'),
            findTool('CompetitorAnalyzer'),
            findTool('ProposalBuilder'),
            findTool('SalesContractGenerator'),
            findTool('ColdCalling'),
            findTool('ClosingCallScriptWriter'),
            findTool('DiscoveryCallScriptWriter'),
            findTool('ColdEmailGenerator'),
            findTool('FollowUpEmailGenerator'),
            findTool('EmailListBuilder'),
            findTool('NegotiationAdvisor'),
            findTool('CustomerTestimonial'),
            findTool('InvestorUpdatesEmailWriter'),
            findTool('EmailOutreachSender'),
            findTool('VSLWriter'),
        ].filter((tool): tool is Tool => !!tool)
    };


    return (
        <main className={styles.main}>
            <header className={styles.header}>
                <h1 className={styles.title}>Pro Tools <span className={styles.infoIcon}>ⓘ</span></h1>
            </header>

            <div key={maraCategory.name} className={styles.categorySection}>
                <div className={styles.categoryHeader}>
                    <div className={styles.categoryIconContainer}>
                        {maraCategory.icon}
                    </div>
                    <div className={styles.categoryTextContent}>
                        <h2 className={styles.categoryTitle}>{maraCategory.name}</h2>
                        <p className={styles.categoryDescription}>{maraCategory.description}</p>
                    </div>
                </div>
                <section className={styles.grid}>
                    {maraCategory.tools.map((tool) => (
                        <ToolCard key={tool.function.name} tool={tool} onOpenModal={handleOpenModal} />
                    ))}
                </section>
            </div>

            <p style={{ textAlign: 'center', marginTop: '2rem', fontSize: '1.2rem', maxWidth: '800px', margin: '2rem auto' }}>
                Mara puede realizar todas las Pro Tools de manera impecable, pero las herramientas mostradas arriba son su especialidad. En estas tareas, su rendimiento supera al de los demás asistentes, garantizando resultados excepcionales y optimizados.
            </p>

            <ActionModalManager modalState={showActionModal} onModalAction={handleModalAction} />
        </main>
    );
}