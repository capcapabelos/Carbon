'use client';

import React, { useState } from 'react';
import {
    AreaChart, BarChart, BarChart2, Barcode, Book, BookText, Bot, Briefcase, Building2, Calendar, CalendarDays, Camera, Calculator, CircleDollarSign, CircleHelp, ClipboardCopy, ClipboardList, Dumbbell, Facebook, FilePlus, FileSignature, FileText, Folder, Gift, Globe, Handshake, HandshakeIcon, HeartHandshake, ImageOff, ImagePlus, Instagram, Layout, LayoutDashboard, LayoutGrid, Lightbulb, LightbulbOff, LineChartIcon, Linkedin, Link, ListPlus, Mail, Megaphone, MessageCircle, MessageSquareText, Mic, Newspaper, Pen, PenTool, PhoneCall, PieChart, Plane, Rss, RotateCcw, Search, ShieldCheck, ShoppingCart, Smartphone, Sparkles, Store, Target, TrendingUp, Utensils, User, UserCheck, Video, Wallet, Zap, XCircle, Upload, Share2,
} from 'lucide-react';
import Image from 'next/image';
import styles from '@/styles/ProToolsPage.module.css';

// Importamos el avatar de Tariq
import TariqImage from '@/public/avatars/amarillocortado.png';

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
    { type: "function", function: { name: "MarketingStrategyGenerator", category: "Marketing y Contenido", description: "Genera una estrategia de marketing para tu producto. Beneficio: Proporciona un plan de acción estructurado para promocionar productos, acelerando la planificación de campañas de marketing.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "NewsletterStrategy", category: "Marketing y Contenido", description: "Crea un calendario mensual de boletines con temas e ideas de publicación. Beneficio: Optimiza la planificación de tus envíos de newsletter, garantizando variedad y frecuencia adecuada.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmailNewsletterWriter", category: "Marketing y Contenido", description: "Escribe un boletín informativo para tu lista de correos. Beneficio: Mejora la comunicación con tus suscriptores generando newsletters atractivos sin esfuerzo manual.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmailCalendarGenerator", category: "Marketing y Contenido", description: "Crea un calendario mensual de campañas de email con festivos e ideas. Beneficio: Agiliza la organización de envíos de email marketing alineados con fechas clave del año.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CampaignEmailGenerator", category: "Marketing y Contenido", description: "Crea correos para campañas basadas en tu oferta. Beneficio: Optimiza la planificación de campañas de email al generar contenidos atractivos y coherentes con la propuesta de valor.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ContentEmailGenerator", category: "Marketing y Contenido", description: "Genera correos educativos o informativos para tus suscriptores. Beneficio: Enriquece boletines y secuencias de email con contenido de valor, mejorando la relación con la audiencia.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "WelcomeFlowEmailGenerator", category: "Marketing y Contenido", description: "Crea una serie de correos de bienvenida para nuevos suscriptores. Beneficio: Mejora la incorporación de usuarios o clientes al automatizar un onboarding por email consistente y atractivo.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "PostPurchaseFlowEmailGenerator", category: "Marketing y Contenido", description: "Crea correos electrónicos post-venta para fidelizar clientes. Beneficio: Facilita el seguimiento automatizado tras la compra, mejorando la satisfacción y retención de clientes.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "AbandonedCartEmailGenerator", category: "Marketing y Contenido", description: "Crea correos de reenganche para carritos de compra abandonados. Beneficio: Ayuda a recuperar ventas potencialmente perdidas al automatizar recordatorios personalizados a clientes indecisos.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "WinBackFlowEmailGenerator", category: "Marketing y Contenido", description: "Crea correos para reconectar con clientes pasados mediante temas y ofertas atractivas. Beneficio: Ayuda a recuperar antiguos clientes manteniendo la relación con ofertas relevantes.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "FacebookAdsWriter", category: "Marketing y Contenido", description: "Redacta un anuncio de Facebook para tu producto. Beneficio: Crea anuncios publicitarios atractivos en segundos, basados en datos de producto y público objetivo.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "FacebookPostWriter", category: "Marketing y Contenido", description: "Genera una publicación para Facebook. Beneficio: Acelera la creación de contenido social optimizado para Facebook, incrementando la interacción con seguidores.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "LinkedInNuke", category: "Marketing y Contenido", description: "Crea una publicación profesional en LinkedIn según tus indicaciones. Beneficio: Mantiene activa tu presencia en LinkedIn sin esfuerzo, adaptando el contenido a tu audiencia y estilo.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "createLinkedInPost", category: "Marketing y Contenido", description: "Crea una publicación en tu perfil personal de LinkedIn o en una organización. Beneficio: Gestiona tu presencia profesional en LinkedIn, publicando contenido relevante de forma directa.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "XPostGenerator", category: "Marketing y Contenido", description: "Crea una publicación para Twitter (X) según tu personalización. Beneficio: Mantiene activa tu cuenta en Twitter generando contenido relevante sin esfuerzo manual.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "TikTokWriter", category: "Marketing y Contenido", description: "Genera ideas o guiones para un video de TikTok. Beneficio: Facilita la creación de contenido viral adaptado a TikTok, mejorando la presencia en redes sociales emergentes.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ReelsScriptWriter", category: "Marketing y Contenido", description: "Crea un guion viral para videos de Reels (Instagram) de tu marca. Beneficio: Facilita la creación de contenido de video corto dinámico, incrementando el engagement en redes sociales.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SocialMediaStrategy", category: "Marketing y Contenido", description: "Crea un calendario de contenido para mantener presencia en línea de forma consistente. Beneficio: Facilita la planificación de publicaciones en redes sociales, mejorando la coherencia de marca y engagement.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "AdvertorialWriter", category: "Marketing y Contenido", description: "Crea un advertorial (contenido patrocinado) atractivo para tu producto. Beneficio: Facilita la generación de contenido de marketing que promociona tu marca de manera sutil y efectiva.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ViralTrendFinder", category: "Marketing y Contenido", description: "Encuentra tendencias virales emergentes en una industria específica. Beneficio: Ayuda a descubrir temas populares para contenido de marketing, aumentando el engagement de las publicaciones.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "BlogPostWriter", category: "Marketing y Contenido", description: "Genera un artículo de blog convincente basado en tu oferta. Beneficio: Ahorra tiempo en la creación de contenido de blog relevante y optimizado para atraer tráfico.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SEOBlogWriter", category: "Marketing y Contenido", description: "Escribe un artículo de blog optimizado para SEO. Beneficio: Facilita la creación de contenido atractivo que mejore el posicionamiento en buscadores sin investigar keywords manualmente.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "YouTubeScriptWriter", category: "Marketing y Contenido", description: "Genera un guion para un video de YouTube. Beneficio: Acelera la producción de videos profesionales al proporcionar un texto coherente y atractivo para tu canal.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "createInstagramPost", category: "Marketing y Contenido", description: "Crea una publicación en tu perfil de Instagram. Beneficio: Facilita la gestión de tu contenido en Instagram, publicando fotos o carruseles directamente.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "createFacebookPagePost", category: "Marketing y Contenido", description: "Crea una publicación en una página de Facebook que administres. Beneficio: Publica contenido en tus páginas de Facebook sin necesidad de usar el gestor de Meta.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "getInstagramPostInsights", category: "Marketing y Contenido", description: "Obtiene métricas de rendimiento (insights) para una publicación específica de Instagram. Beneficio: Analiza el éxito de tu contenido en Instagram, permitiendo ajustar estrategias de marketing.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "getFacebookPageInsights", category: "Marketing y Contenido", description: "Obtiene métricas de rendimiento (insights) para una página de Facebook. Beneficio: Accede a estadísticas clave de tu página de Facebook para medir el impacto de tus campañas.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "getFacebookPageDetails", category: "Marketing y Contenido", description: "Obtiene información detallada sobre una página de Facebook. Beneficio: Consulta datos básicos de tus páginas administradas para una gestión más eficiente.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "listFacebookManagedPages", category: "Marketing y Contenido", description: "Lista todas las páginas de Facebook que el usuario puede gestionar. Beneficio: Muestra un resumen de las páginas disponibles, útil para elegir dónde publicar o qué analizar.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "getLinkedInPersonalProfile", category: "Marketing y Contenido", description: "Obtiene información del perfil personal de LinkedIn del usuario. Beneficio: Permite acceder a detalles del perfil, ideal para personalizar comunicaciones o verificar la conexión.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "getLinkedInOrganizationDetails", category: "Marketing y Contenido", description: "Obtiene detalles de una organización de LinkedIn gestionada por el usuario. Beneficio: Consulta datos de páginas de empresa para gestionar su presencia profesional.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "listLinkedInManagedOrganizations", category: "Marketing y Contenido", description: "Lista todas las organizaciones de LinkedIn que el usuario gestiona. Beneficio: Proporciona un listado de las empresas o proyectos en los que el usuario puede publicar o actuar.", parameters: { type: "object", properties: {}, required: [] } } },
];


const TOOLS_REQUIRING_MODAL = allTools.map(tool => tool.function.name);

const toolIcons: { [key: string]: React.ReactNode } = {
    "MarketingStrategyGenerator": <LayoutDashboard size={24} />,
    "NewsletterStrategy": <Mail size={24} />,
    "EmailNewsletterWriter": <Mail size={24} />,
    "EmailCalendarGenerator": <CalendarDays size={24} />,
    "CampaignEmailGenerator": <Megaphone size={24} />,
    "ContentEmailGenerator": <Newspaper size={24} />,
    "WelcomeFlowEmailGenerator": <Mail size={24} />,
    "PostPurchaseFlowEmailGenerator": <Mail size={24} />,
    "AbandonedCartEmailGenerator": <ShoppingCart size={24} />,
    "WinBackFlowEmailGenerator": <RotateCcw size={24} />,
    "FacebookAdsWriter": <Facebook size={24} />,
    "FacebookPostWriter": <Facebook size={24} />,
    "LinkedInNuke": <Linkedin size={24} />,
    "createLinkedInPost": <Linkedin size={24} />,
    "XPostGenerator": <MessageSquareText size={24} />,
    "TikTokWriter": <Smartphone size={24} />,
    "ReelsScriptWriter": <Instagram size={24} />,
    "SocialMediaStrategy": <Rss size={24} />,
    "AdvertorialWriter": <Newspaper size={24} />,
    "ViralTrendFinder": <TrendingUp size={24} />,
    "BlogPostWriter": <Pen size={24} />,
    "SEOBlogWriter": <Globe size={24} />,
    "YouTubeScriptWriter": <Video size={24} />,
    "createInstagramPost": <Instagram size={24} />,
    "createFacebookPagePost": <Facebook size={24} />,
    "getInstagramPostInsights": <TrendingUp size={24} />,
    "getFacebookPageInsights": <TrendingUp size={24} />,
    "getFacebookPageDetails": <Facebook size={24} />,
    "listFacebookManagedPages": <Facebook size={24} />,
    "getLinkedInPersonalProfile": <User size={24} />,
    "getLinkedInOrganizationDetails": <Briefcase size={24} />,
    "listLinkedInManagedOrganizations": <Linkedin size={24} />,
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

export default function TariqToolsPage() {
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

    const tariqCategory = {
        name: "Tariq",
        description: "Especialista en contenidos para redes, anuncios y campañas.",
        icon: <Image src={TariqImage} alt="Tariq Avatar" width={200} height={300} className={styles.categoryAvatar} />,
        tools: [
            findTool('MarketingStrategyGenerator'),
            findTool('NewsletterStrategy'),
            findTool('EmailNewsletterWriter'),
            findTool('EmailCalendarGenerator'),
            findTool('CampaignEmailGenerator'),
            findTool('ContentEmailGenerator'),
            findTool('WelcomeFlowEmailGenerator'),
            findTool('PostPurchaseFlowEmailGenerator'),
            findTool('AbandonedCartEmailGenerator'),
            findTool('WinBackFlowEmailGenerator'),
            findTool('FacebookAdsWriter'),
            findTool('FacebookPostWriter'),
            findTool('LinkedInNuke'),
            findTool('createLinkedInPost'),
            findTool('XPostGenerator'),
            findTool('TikTokWriter'),
            findTool('ReelsScriptWriter'),
            findTool('SocialMediaStrategy'),
            findTool('AdvertorialWriter'),
            findTool('ViralTrendFinder'),
            findTool('BlogPostWriter'),
            findTool('SEOBlogWriter'),
            findTool('YouTubeScriptWriter'),
            findTool('createInstagramPost'),
            findTool('createFacebookPagePost'),
            findTool('getInstagramPostInsights'),
            findTool('getFacebookPageInsights'),
            findTool('getFacebookPageDetails'),
            findTool('listFacebookManagedPages'),
            findTool('getLinkedInPersonalProfile'),
            findTool('getLinkedInOrganizationDetails'),
            findTool('listLinkedInManagedOrganizations'),
        ].filter((tool): tool is Tool => !!tool)
    };


    return (
        <main className={styles.main}>
            <header className={styles.header}>
                <h1 className={styles.title}>Pro Tools <span className={styles.infoIcon}>ⓘ</span></h1>
            </header>

            <div key={tariqCategory.name} className={styles.categorySection}>
                <div className={styles.categoryHeader}>
                    <div className={styles.categoryIconContainer}>
                        {tariqCategory.icon}
                    </div>
                    <div className={styles.categoryTextContent}>
                        <h2 className={styles.categoryTitle}>{tariqCategory.name}</h2>
                        <p className={styles.categoryDescription}>{tariqCategory.description}</p>
                    </div>
                </div>
                <section className={styles.grid}>
                    {tariqCategory.tools.map((tool) => (
                        <ToolCard key={tool.function.name} tool={tool} onOpenModal={handleOpenModal} />
                    ))}
                </section>
            </div>

            <p style={{ textAlign: 'center', marginTop: '2rem', fontSize: '1.2rem', maxWidth: '800px', margin: '2rem auto' }}>
                Tariq puede realizar todas las Pro Tools de manera impecable, pero las herramientas mostradas arriba son su especialidad. En estas tareas, su rendimiento supera al de los demás asistentes, garantizando resultados excepcionales y optimizados.
            </p>

            <ActionModalManager modalState={showActionModal} onModalAction={handleModalAction} />
        </main>
    );
}