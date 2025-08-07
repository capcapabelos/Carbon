'use client';

import React, { useState } from 'react';
import {
    AreaChart, BarChart, BarChart2, Barcode, Book, BookText, Bot, Briefcase, Building2, Calendar, CalendarDays, Camera, Calculator, CircleDollarSign, CircleHelp, ClipboardCopy, ClipboardList, Dumbbell, Facebook, FilePlus, FileSignature, FileText, Folder, Gift, Globe, Handshake, HandshakeIcon, HeartHandshake, ImageOff, ImagePlus, Instagram, Layout, LayoutDashboard, LayoutGrid, Lightbulb, LightbulbOff, LineChartIcon, Linkedin, Link, ListPlus, Mail, Megaphone, MessageCircle, MessageSquareText, Mic, Newspaper, Pen, PenTool, PhoneCall, PieChart, Plane, Rss, RotateCcw, Search, ShieldCheck, ShoppingCart, Smartphone, Sparkles, Store, Target, TrendingUp, Utensils, User, UserCheck, Video, Wallet, Zap, XCircle, Upload, Share2,
} from 'lucide-react';
import Image from 'next/image';
import styles from '@/styles/ProToolsPage.module.css';

// Importamos el avatar de Thalia
import ThaliaImage from '@/public/avatars/moradocortado.png';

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
    { type: "function", function: { name: "LandingPageWriter", description: "Crea una página de aterrizaje efectiva para tu producto. Beneficio: Acelera la generación de páginas de venta o presentación, siguiendo buenas prácticas de conversión y tono de marca.", category: "Thalia", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ProductPageOptimizer", description: "Ofrece sugerencias para optimizar tu página de producto en eCommerce. Beneficio: Mejora la conversión online al identificar cambios clave en descripciones, imágenes o llamadas a acción.", category: "Thalia", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "WebsiteTranslator", description: "Traduce tu sitio web a un nuevo idioma. Beneficio: Amplía tu alcance internacional al adaptar automáticamente el contenido web para otros mercados.", category: "Thalia", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "RemoveBackground", description: "Elimina el fondo de tus imágenes automáticamente. Beneficio: Facilita la edición de imágenes para presentaciones o tiendas en línea sin software especializado.", category: "Thalia", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "UpscaleImage", description: "Mejora la calidad de tus imágenes aumentando su resolución. Beneficio: Optimiza visualmente recursos para publicaciones o anuncios sin programas especializados.", category: "Thalia", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ImageGeneration", description: "Genera imágenes para tus publicaciones en redes sociales. Beneficio: Crea contenido visual atractivo automáticamente, enriqueciendo tu estrategia de contenido sin diseño manual.", category: "Thalia", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "PopUpTextGenerator", description: "Crea un texto de ventana emergente para tu tienda con una oferta. Beneficio: Aumenta la conversión en el sitio web con mensajes promocionales efectivos para captar la atención del visitante.", category: "Thalia", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SEOAuditor", description: "Realiza una auditoría SEO de tu sitio web. Beneficio: Identifica mejoras para posicionamiento web sin necesidad de conocimientos técnicos avanzados.", category: "Thalia", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ShopifyStoreAnalyzer", description: "Analiza tu tienda Shopify y ofrece recomendaciones prácticas. Beneficio: Identifica mejoras en tu eCommerce (diseño, UX, SEO) para incrementar ventas y eficiencia.", category: "Thalia", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "BrandGenerator", description: "Crea un nombre de marca y define la visión tras ella. Beneficio: Simplifica el proceso creativo para branding, proporcionando ideas de nombres y posicionamiento coherentes.", category: "Thalia", parameters: { type: "object", properties: {}, required: [] } } },
];


const TOOLS_REQUIRING_MODAL = allTools.map(tool => tool.function.name);

const toolIcons: { [key: string]: React.ReactNode } = {
    "LandingPageWriter": <Layout size={24} />,
    "ProductPageOptimizer": <LayoutGrid size={24} />,
    "WebsiteTranslator": <Globe size={24} />,
    "RemoveBackground": <ImageOff size={24} />,
    "UpscaleImage": <ImagePlus size={24} />,
    "ImageGeneration": <Camera size={24} />,
    "PopUpTextGenerator": <MessageSquareText size={24} />,
    "SEOAuditor": <ShieldCheck size={24} />,
    "ShopifyStoreAnalyzer": <Store size={24} />,
    "BrandGenerator": <Sparkles size={24} />,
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

export default function ThaliaToolsPage() {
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

    const thaliaCategory = {
        name: "Thalia",
        description: "Especialista en diseño de fichas, landings y presencia web.",
        icon: <Image src={ThaliaImage} alt="Thalia Avatar" width={200} height={300} className={styles.categoryAvatar} />,
        tools: [
            findTool('LandingPageWriter'),
            findTool('ProductPageOptimizer'),
            findTool('WebsiteTranslator'),
            findTool('RemoveBackground'),
            findTool('UpscaleImage'),
            findTool('ImageGeneration'),
            findTool('PopUpTextGenerator'),
            findTool('SEOAuditor'),
            findTool('ShopifyStoreAnalyzer'),
            findTool('BrandGenerator'),
        ].filter((tool): tool is Tool => !!tool)
    };


    return (
        <main className={styles.main}>
            <header className={styles.header}>
                <h1 className={styles.title}>Pro Tools <span className={styles.infoIcon}>ⓘ</span></h1>
            </header>

            <div key={thaliaCategory.name} className={styles.categorySection}>
                <div className={styles.categoryHeader}>
                    <div className={styles.categoryIconContainer}>
                        {thaliaCategory.icon}
                    </div>
                    <div className={styles.categoryTextContent}>
                        <h2 className={styles.categoryTitle}>{thaliaCategory.name}</h2>
                        <p className={styles.categoryDescription}>{thaliaCategory.description}</p>
                    </div>
                </div>
                <section className={styles.grid}>
                    {thaliaCategory.tools.map((tool) => (
                        <ToolCard key={tool.function.name} tool={tool} onOpenModal={handleOpenModal} />
                    ))}
                </section>
            </div>

            <p style={{ textAlign: 'center', marginTop: '2rem', fontSize: '1.2rem', maxWidth: '800px', margin: '2rem auto' }}>
                Thalia puede realizar todas las Pro Tools de manera impecable, pero las herramientas mostradas arriba son su especialidad. En estas tareas, su rendimiento supera al de los demás asistentes, garantizando resultados excepcionales y optimizados.
            </p>

            <ActionModalManager modalState={showActionModal} onModalAction={handleModalAction} />
        </main>
    );
}