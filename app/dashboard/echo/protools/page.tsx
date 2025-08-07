'use client';

import React, { useState } from 'react';
// Lista consolidada y verificada de íconos de lucide-react (ordenada alfabéticamente)
import {
    Book, Bot, CircleHelp, ClipboardList, Handshake, HandshakeIcon, HeartHandshake, Mail, MessageCircle, MessageSquareText, Mic, PhoneCall, ShoppingCart, Sparkles, User, UserCheck, Briefcase
} from 'lucide-react';

import styles from '@/styles/ProToolsPage.module.css';

// Importamos el componente Image de Next.js
import Image from 'next/image';

// Importamos las imágenes de los avatares desde public/avatars
import EchoImage from '@/public/avatars/verdecortado.png';

// Importamos todos los componentes de modales y los tipos necesarios
import type { ActionModalState } from '@/lib/ai/types';
import type { Tool } from '@/lib/ai/tools/availableTools';

// Importamos los modales de la carpeta components/dashboard/modals
import GmailDraftModal from '@/components/dashboard/modals/GmailDraftModal';
import SendGmailEmailModal from '@/components/dashboard/modals/SendGmailEmailModal';

// Importamos las herramientas existentes que ya tienes
import {
    allAvailableTools as existingTools,
} from '@/lib/ai/tools/availableTools';

// --- Definiciones de las nuevas herramientas a partir de la lista del usuario ---
const newTools: Tool[] = [
    { type: "function", function: { name: "MeetingNotesGenerator", description: "Genera notas de reunión concisas a partir de una transcripción. Beneficio: Ahorra tiempo en resumen de reuniones y asegura que no se pierdan puntos clave de discusión.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CustomerChatResponder", description: "Responde automáticamente a mensajes de chat de clientes con mensajes personalizados. Beneficio: Mejora la atención al cliente al ofrecer respuestas rápidas y adecuadas, liberando tiempo del equipo de soporte.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ToneChanger", description: "Cambia el tono y formato de un texto dado. Beneficio: Permite adaptar cualquier mensaje para que se ajuste al público objetivo o contexto deseado.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CustomerTestimonial", description: "Redacta un testimonio de cliente convincente para tu producto. Beneficio: Facilita la obtención de reseñas positivas, mejorando la credibilidad y confianza en la marca.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "FAQGenerator", description: "Crea una sección de preguntas frecuentes (FAQ) para tu marca o producto. Beneficio: Ahorra tiempo al compilar respuestas a dudas comunes, mejorando la experiencia de usuario y el soporte.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmailGenerator", description: "Escribe un correo electrónico simple según tus indicaciones. Beneficio: Agiliza la comunicación diaria con clientes o colaboradores.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "FollowUpEmailGenerator", description: "Genera un correo de seguimiento para un prospecto. Beneficio: Facilita el cierre de ventas recordando a los leads pendientes, incrementando la efectividad en ventas y atención al cliente.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CommentResponder", description: "Responde comentarios en redes sociales al instante con mensajes personalizados. Beneficio: Acelera la gestión de comunidad en línea, manteniendo interacciones consistentes y oportunas con tu audiencia.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CustomerEmailResponder", description: "Responde eficientemente correos de clientes con mensajes personalizados. Beneficio: Mejora la atención al cliente por email, ahorrando tiempo en redacción de respuestas individuales.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SupportReportCreator", description: "Genera un informe detallado de soporte basado en feedback de clientes. Beneficio: Agiliza la elaboración de reportes de servicio al cliente, ayudando a identificar tendencias de consultas y problemas frecuentes.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "MarketingBuddy", description: "Responde cualquier pregunta relacionada con marketing con respuestas detalladas. Beneficio: Actúa como un consultor virtual, resolviendo dudas de marketing y ofreciendo ideas en tiempo real.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmailOutreachSender", description: "Crea un correo de contacto atractivo para candidatos potenciales. Beneficio: Mejora la captación de talento o leads al generar correos de acercamiento personalizados y efectivos.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ColdEmailGenerator", description: "Escribe un correo frío para promover tu producto. Beneficio: Automatiza la redacción de correos de prospección, aumentando la tasa de respuesta en campañas de captación.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "WelcomeFlowEmailGenerator", description: "Crea una serie de correos de bienvenida para nuevos suscriptores. Beneficio: Mejora la incorporación de usuarios o clientes al automatizar un onboarding por email consistente y atractivo.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "PostPurchaseFlowEmailGenerator", description: "Crea correos electrónicos post-venta para fidelizar clientes. Beneficio: Facilita el seguimiento automatizado tras la compra, mejorando la satisfacción y retención de clientes.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "AbandonedCartEmailGenerator", description: "Crea correos de reenganche para carritos de compra abandonados. Beneficio: Ayuda a recuperar ventas potencialmente perdidas al automatizar recordatorios personalizados a clientes indecisos.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "WinBackFlowEmailGenerator", description: "Crea correos para reconectar con clientes pasados mediante temas y ofertas atractivas. Beneficio: Ayuda a recuperar antiguos clientes manteniendo la relación con ofertas relevantes.", category: "Echo", parameters: { type: "object", properties: {}, required: [] } } },
];

const allTools = [...existingTools, ...newTools];

// Herramientas que requieren un modal para más detalles o confirmación
const TOOLS_REQUIRING_MODAL = [
    "createGmailDraft", "sendGmailEmail",
];


// Mapeo de iconos para cada herramienta de Echo
const toolIcons: { [key: string]: React.ReactNode } = {
    "CustomerChatResponder": <MessageCircle size={24} />,
    "CustomerEmailResponder": <Mail size={24} />,
    "CommentResponder": <MessageSquareText size={24} />,
    "SupportReportCreator": <ClipboardList size={24} />,
    "MeetingNotesGenerator": <Book size={24} />,
    "EmailGenerator": <Mail size={24} />,
    "FAQGenerator": <CircleHelp size={24} />,
    "ToneChanger": <MessageSquareText size={24} />,
    "MarketingBuddy": <Bot size={24} />,
    "sendGmailEmail": <Mail size={24} />,
    "createGmailDraft": <Mail size={24} />,
    "listGmailEmails": <Mail size={24} />,
    "readGmailEmail": <Mail size={24} />,
    "replyToGmailEmail": <Mail size={24} />,
    "CustomerTestimonial": <HeartHandshake size={24} />,
    "EmailOutreachSender": <Mail size={24} />,
    "ColdEmailGenerator": <Mail size={24} />,
    "WelcomeFlowEmailGenerator": <Mail size={24} />,
    "PostPurchaseFlowEmailGenerator": <Mail size={24} />,
    "AbandonedCartEmailGenerator": <ShoppingCart size={24} />,
    "WinBackFlowEmailGenerator": <Mail size={24} />,
    "ClosingCallScriptWriter": <PhoneCall size={24} />,
    "FollowUpEmailGenerator": <Mail size={24} />,
    "DiscoveryCallScriptWriter": <Mic size={24} />,
    "NegotiationAdvisor": <HandshakeIcon size={24} />,
    "ProposalBuilder": <Handshake size={24} />,
    "ColdCalling": <PhoneCall size={24} />,
    "ResumeScreener": <UserCheck size={24} />,
    "EmployeeOnboard": <User size={24} />,
    "InterviewPlanner": <Briefcase size={24} />,
    "JobDescriptionWriter": <Briefcase size={24} />,
};

// Helper para encontrar una herramienta por nombre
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

// Componente para manejar la renderización de modales de acción.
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
        createGmailDraft: GmailDraftModal,
        sendGmailEmail: SendGmailEmailModal,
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


export default function ProToolsPage() {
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

    const echoTools = [
        findTool('CustomerChatResponder'),
        findTool('CustomerEmailResponder'),
        findTool('CommentResponder'),
        findTool('SupportReportCreator'),
        findTool('MeetingNotesGenerator'),
        findTool('EmailGenerator'),
        findTool('FAQGenerator'),
        findTool('ToneChanger'),
        findTool('MarketingBuddy'),
        findTool('sendGmailEmail'),
        findTool('createGmailDraft'),
        findTool('listGmailEmails'),
        findTool('readGmailEmail'),
        findTool('replyToGmailEmail'),
        findTool('CustomerTestimonial'),
        findTool('EmailOutreachSender'),
        findTool('ColdEmailGenerator'),
        findTool('WelcomeFlowEmailGenerator'),
        findTool('PostPurchaseFlowEmailGenerator'),
        findTool('AbandonedCartEmailGenerator'),
        findTool('WinBackFlowEmailGenerator'),
        findTool('ClosingCallScriptWriter'),
        findTool('FollowUpEmailGenerator'),
        findTool('DiscoveryCallScriptWriter'),
        findTool('NegotiationAdvisor'),
        findTool('ProposalBuilder'),
        findTool('ColdCalling'),
        findTool('ResumeScreener'),
        findTool('EmployeeOnboard'),
        findTool('InterviewPlanner'),
        findTool('JobDescriptionWriter'),
    ].filter((tool): tool is Tool => !!tool)


    return (
        <main className={styles.main}>
            <header className={styles.header}>
                <h1 className={styles.title}>Pro Tools <span className={styles.infoIcon}>ⓘ</span></h1>
            </header>

            <div key="Echo" className={styles.categorySection}>
                <div className={styles.categoryHeader}>
                    <div className={styles.categoryIconContainer}>
                        <Image src={EchoImage} alt="Echo Avatar" width={200} height={300} className={styles.categoryAvatar} />
                    </div>
                    <div className={styles.categoryTextContent}>
                        <h2 className={styles.categoryTitle}>Echo</h2>
                        <p className={styles.categoryDescription}>Especialista en mensajes, atención al cliente, automatización y chat IA.</p>
                    </div>
                </div>
                <section className={styles.grid}>
                    {echoTools.map((tool) => (
                        <ToolCard key={tool.function.name} tool={tool} onOpenModal={handleOpenModal} />
                    ))}
                </section>
            </div>

            <ActionModalManager modalState={showActionModal} onModalAction={handleModalAction} />

            {/* Texto aclaratorio centrado */}
            <div className={styles.disclaimer} style={{ textAlign: 'center' }}>
                <p>
                    Echo puede realizar <span className={styles.highlight}>todas las Pro Tools</span> de manera impecable, pero las herramientas mostradas arriba son su especialidad. En estas tareas, su rendimiento supera al de los demás asistentes, garantizando resultados excepcionales y optimizados.
                </p>
            </div>
        </main>
    );
}