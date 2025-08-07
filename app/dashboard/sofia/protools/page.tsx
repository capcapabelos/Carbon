'use client';

import React, { useState } from 'react';
import {
    AreaChart, BarChart, BarChart2, Barcode, Book, BookText, Bot, Briefcase, Building2, Calendar, CalendarDays, Camera, Calculator, CircleDollarSign, CircleHelp, ClipboardCopy, ClipboardList, Dumbbell, Facebook, FilePlus, FileSignature, FileText, Folder, Gift, Globe, Handshake, HandshakeIcon, HeartHandshake, ImageOff, ImagePlus, Instagram, Layout, LayoutDashboard, LayoutGrid, Lightbulb, LightbulbOff, LineChartIcon, Linkedin, Link, ListPlus, Mail, Megaphone, MessageCircle, MessageSquareText, Mic, Newspaper, Pen, PenTool, PhoneCall, PieChart, Plane, Rss, RotateCcw, Search, ShieldCheck, ShoppingCart, Smartphone, Sparkles, Store, Target, TrendingUp, Utensils, User, UserCheck, Video, Wallet, Zap, XCircle, Upload, Share2,
} from 'lucide-react';
import Image from 'next/image';
import styles from '@/styles/ProToolsPage.module.css';

// Importamos el avatar de Sofia
import SofiaImage from '@/public/avatars/naranjacortado.png';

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
    { type: "function", function: { name: "ProductDescriptionWriter", description: "Escribe una descripción para tu producto. Beneficio: Mejora la calidad de las fichas de producto online, atrayendo a clientes con descripciones claras y persuasivas.", category: "Sofía", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ProductManualGenerator", description: "Genera una guía de usuario completa para tu producto. Beneficio: Acelera la documentación de productos al producir manuales claros y bien estructurados.", category: "Sofía", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ProductLauncher", description: "Crea un plan estratégico de lanzamiento de producto con cronogramas. Beneficio: Facilita la planificación de lanzamientos para maximizar el impacto en el mercado.", category: "Sofía", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "createShopifyProduct", description: "Crea un nuevo producto en tu tienda Shopify. Beneficio: Agiliza el proceso de subir nuevos productos con los detalles principales pre-cargados.", category: "Sofía", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "updateShopifyProductStock", description: "Actualiza el inventario (stock) de un producto existente en Shopify. Beneficio: Permite gestionar el stock de forma rápida sin necesidad de navegar por el panel de control de Shopify.", category: "Sofía", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "updateShopifyProductPrice", description: "Actualiza el precio de un producto existente en Shopify. Beneficio: Facilita la gestión de precios y ofertas especiales de forma eficiente.", category: "Sofía", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "WinningProductFinder", description: "Encuentra ideas de productos ganadores para tu tienda online. Beneficio: Ayuda a descubrir oportunidades de mercado y nichos rentables con menos investigación de mercado manual.", category: "Sofía", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "getShopifyProductDetails", description: "Obtiene detalles completos de un producto específico en Shopify. Beneficio: Accede a la información detallada de productos al instante para responder consultas o realizar análisis.", category: "Sofía", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "searchShopifyProduct", description: "Busca productos en tu tienda Shopify que coincidan con un término de búsqueda. Beneficio: Encuentra rápidamente productos específicos, ideal para tiendas con un gran catálogo.", category: "Sofía", parameters: { type: "object", properties: {}, required: [] } } },
];


const TOOLS_REQUIRING_MODAL = allTools.map(tool => tool.function.name);

const toolIcons: { [key: string]: React.ReactNode } = {
    "ProductDescriptionWriter": <Barcode size={24} />,
    "ProductManualGenerator": <Book size={24} />,
    "ProductLauncher": <Zap size={24} />,
    "createShopifyProduct": <Store size={24} />,
    "updateShopifyProductStock": <Store size={24} />,
    "updateShopifyProductPrice": <Store size={24} />,
    "WinningProductFinder": <Lightbulb size={24} />,
    "getShopifyProductDetails": <Store size={24} />,
    "searchShopifyProduct": <Search size={24} />,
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

export default function SofiaToolsPage() {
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

    const sofiaCategory = {
        name: "Sofía",
        description: "Especialista en creación, carga, optimización y traducción de fichas de producto.",
        icon: <Image src={SofiaImage} alt="Sofia Avatar" width={200} height={300} className={styles.categoryAvatar} />,
        tools: [
            findTool('ProductDescriptionWriter'),
            findTool('ProductManualGenerator'),
            findTool('ProductLauncher'),
            findTool('createShopifyProduct'),
            findTool('updateShopifyProductStock'),
            findTool('updateShopifyProductPrice'),
            findTool('WinningProductFinder'),
            findTool('getShopifyProductDetails'),
            findTool('searchShopifyProduct'),
        ].filter((tool): tool is Tool => !!tool)
    };


    return (
        <main className={styles.main}>
            <header className={styles.header}>
                <h1 className={styles.title}>Pro Tools <span className={styles.infoIcon}>ⓘ</span></h1>
            </header>

            <div key={sofiaCategory.name} className={styles.categorySection}>
                <div className={styles.categoryHeader}>
                    <div className={styles.categoryIconContainer}>
                        {sofiaCategory.icon}
                    </div>
                    <div className={styles.categoryTextContent}>
                        <h2 className={styles.categoryTitle}>{sofiaCategory.name}</h2>
                        <p className={styles.categoryDescription}>{sofiaCategory.description}</p>
                    </div>
                </div>
                <section className={styles.grid}>
                    {sofiaCategory.tools.map((tool) => (
                        <ToolCard key={tool.function.name} tool={tool} onOpenModal={handleOpenModal} />
                    ))}
                </section>
            </div>

            <p style={{ textAlign: 'center', marginTop: '2rem', fontSize: '1.2rem', maxWidth: '800px', margin: '2rem auto' }}>
                Sofía puede realizar todas las Pro Tools de manera impecable, pero las herramientas mostradas arriba son su especialidad. En estas tareas, su rendimiento supera al de los demás asistentes, garantizando resultados excepcionales y optimizados.
            </p>

            <ActionModalManager modalState={showActionModal} onModalAction={handleModalAction} />
        </main>
    );
}