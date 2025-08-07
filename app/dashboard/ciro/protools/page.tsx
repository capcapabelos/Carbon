'use client';

import React, { useState } from 'react';
import {
    AreaChart, BarChart, BarChart2, Barcode, Book, BookText, Bot, Briefcase, Building2, Calendar, CalendarDays, Camera, Calculator, CircleDollarSign, CircleHelp, ClipboardCopy, ClipboardList, Dumbbell, Facebook, FilePlus, FileSignature, FileText, Folder, Gift, Globe, Handshake, HandshakeIcon, HeartHandshake, ImageOff, ImagePlus, Instagram, Layout, LayoutDashboard, LayoutGrid, Lightbulb, LightbulbOff, LineChartIcon, Linkedin, Link, ListPlus, Mail, Megaphone, MessageCircle, MessageSquareText, Mic, Newspaper, Pen, PenTool, PhoneCall, PieChart, Plane, Rss, RotateCcw, Search, ShieldCheck, ShoppingCart, Smartphone, Sparkles, Store, Target, TrendingUp, Utensils, User, UserCheck, Video, Wallet, Zap, XCircle, Upload, Share2,
} from 'lucide-react';
import Image from 'next/image';
import styles from '@/styles/ProToolsPage.module.css';

// Importamos el avatar de Ciro
import CiroImage from '@/public/avatars/azulcortado.png';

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
    { type: "function", function: { name: "BusinessPlanGenerator", description: "Genera un plan de negocio completo. Beneficio: Acelera la creación de planes de negocio detallados y bien estructurados para la toma de decisiones estratégicas.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "MarketAnalysis", description: "Analiza el mercado y la competencia. Beneficio: Proporciona insights sobre el mercado para identificar oportunidades y amenazas, mejorando la estrategia de entrada.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "FinancialForecasting", description: "Crea proyecciones financieras. Beneficio: Facilita la planificación financiera con estimaciones de ingresos y gastos, ayudando a asegurar la viabilidad del negocio.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SalesFunnelBuilder", description: "Construye un embudo de ventas. Beneficio: Optimiza el proceso de ventas al diseñar un embudo que guíe a los clientes desde el interés hasta la compra.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CompetitorAnalysis", description: "Analiza a la competencia. Beneficio: Permite evaluar las estrategias de los competidores para identificar ventajas competitivas y puntos de mejora.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "BudgetPlanner", description: "Crea un presupuesto. Beneficio: Facilita la gestión financiera al generar presupuestos que ayudan a controlar los gastos y asignar recursos de manera efectiva.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "PerformanceReportGenerator", description: "Genera informes de rendimiento. Beneficio: Produce análisis detallados sobre el rendimiento del negocio para una mejor toma de decisiones basadas en datos.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CustomerPersonaCreator", description: "Crea perfiles de cliente ideal. Beneficio: Ayuda a segmentar la audiencia y personalizar las estrategias de marketing, mejorando la efectividad de las campañas.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "GoogleAnalyticsReport", description: "Obtiene un informe de Google Analytics. Beneficio: Permite analizar el tráfico web para entender el comportamiento de los usuarios y optimizar el sitio.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "createGoogleCalendarEvent", description: "Crea un nuevo evento en el calendario de Google. Beneficio: Facilita la organización de reuniones o citas de negocios directamente desde la plataforma.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "sendGmailEmail", description: "Envía un correo electrónico a través de Gmail. Beneficio: Permite enviar correos profesionales o de seguimiento a clientes y socios de manera rápida y eficiente.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "createGmailDraft", description: "Crea un borrador de correo electrónico en Gmail. Beneficio: Agiliza la preparación de correos importantes para revisarlos y enviarlos posteriormente.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "uploadGoogleDriveFile", description: "Sube un archivo a Google Drive. Beneficio: Facilita la gestión de documentos de negocio, subiendo y organizando archivos de forma segura.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "createGoogleDriveFolder", description: "Crea una nueva carpeta en Google Drive. Beneficio: Ayuda a mantener los documentos de trabajo organizados y accesibles para el equipo.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "shareGoogleDriveFile", description: "Comparte un archivo de Google Drive con personas o grupos. Beneficio: Facilita la colaboración en documentos de negocio, asegurando que el equipo tenga acceso a la información necesaria.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "createNotionPage", description: "Crea una nueva página en Notion. Beneficio: Permite generar documentación, planes o bases de datos de forma estructurada en tu espacio de trabajo.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "updateNotionPage", description: "Actualiza el contenido de una página existente de Notion. Beneficio: Mantiene la información de tu espacio de trabajo actualizada sin esfuerzo, asegurando que todos tengan la última versión.", category: "Ciro", parameters: { type: "object", properties: {}, required: [] } } },
];


const TOOLS_REQUIRING_MODAL = allTools.map(tool => tool.function.name);

const toolIcons: { [key: string]: React.ReactNode } = {
    "BusinessPlanGenerator": <FileSignature size={24} />,
    "MarketAnalysis": <PieChart size={24} />,
    "FinancialForecasting": <CircleDollarSign size={24} />,
    "SalesFunnelBuilder": <Target size={24} />,
    "CompetitorAnalysis": <Briefcase size={24} />,
    "BudgetPlanner": <Wallet size={24} />,
    "PerformanceReportGenerator": <LineChartIcon size={24} />,
    "CustomerPersonaCreator": <UserCheck size={24} />,
    "GoogleAnalyticsReport": <AreaChart size={24} />,
    "createGoogleCalendarEvent": <Calendar size={24} />,
    "sendGmailEmail": <Mail size={24} />,
    "createGmailDraft": <Mail size={24} />,
    "uploadGoogleDriveFile": <Upload size={24} />,
    "createGoogleDriveFolder": <Folder size={24} />,
    "shareGoogleDriveFile": <Share2 size={24} />,
    "createNotionPage": <BookText size={24} />,
    "updateNotionPage": <PenTool size={24} />,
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

export default function CiroToolsPage() {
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

    const ciroCategory = {
        name: "Ciro",
        description: "Especialista en estrategia, análisis de datos, finanzas y operaciones.",
        icon: <Image src={CiroImage} alt="Ciro Avatar" width={200} height={300} className={styles.categoryAvatar} />,
        tools: [
            findTool('BusinessPlanGenerator'),
            findTool('MarketAnalysis'),
            findTool('FinancialForecasting'),
            findTool('SalesFunnelBuilder'),
            findTool('CompetitorAnalysis'),
            findTool('BudgetPlanner'),
            findTool('PerformanceReportGenerator'),
            findTool('CustomerPersonaCreator'),
            findTool('GoogleAnalyticsReport'),
            findTool('createGoogleCalendarEvent'),
            findTool('sendGmailEmail'),
            findTool('createGmailDraft'),
            findTool('uploadGoogleDriveFile'),
            findTool('createGoogleDriveFolder'),
            findTool('shareGoogleDriveFile'),
            findTool('createNotionPage'),
            findTool('updateNotionPage'),
        ].filter((tool): tool is Tool => !!tool)
    };


    return (
        <main className={styles.main}>
            <header className={styles.header}>
                <h1 className={styles.title}>Pro Tools <span className={styles.infoIcon}>ⓘ</span></h1>
            </header>

            <div key={ciroCategory.name} className={styles.categorySection}>
                <div className={styles.categoryHeader}>
                    <div className={styles.categoryIconContainer}>
                        {ciroCategory.icon}
                    </div>
                    <div className={styles.categoryTextContent}>
                        <h2 className={styles.categoryTitle}>{ciroCategory.name}</h2>
                        <p className={styles.categoryDescription}>{ciroCategory.description}</p>
                    </div>
                </div>
                <section className={styles.grid}>
                    {ciroCategory.tools.map((tool) => (
                        <ToolCard key={tool.function.name} tool={tool} onOpenModal={handleOpenModal} />
                    ))}
                </section>
            </div>

            <p style={{ textAlign: 'center', marginTop: '2rem', fontSize: '1.2rem', maxWidth: '800px', margin: '2rem auto' }}>
                Ciro puede realizar todas las Pro Tools de manera impecable, pero las herramientas mostradas arriba son su especialidad. En estas tareas, su rendimiento supera al de los demás asistentes, garantizando resultados excepcionales y optimizados.
            </p>

            <ActionModalManager modalState={showActionModal} onModalAction={handleModalAction} />
        </main>
    );
}