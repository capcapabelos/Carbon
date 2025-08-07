'use client';

import React, { useState } from 'react';
// Lista consolidada y verificada de íconos de lucide-react (ordenada alfabéticamente)
import {
    AreaChart, BarChart, BarChart2, Barcode, Book, BookText, Bot, Briefcase, Building2, Calendar, CalendarDays, Camera, Calculator, CircleDollarSign, CircleHelp, ClipboardCopy, ClipboardList, Dumbbell, Facebook, FilePlus, FileSignature, FileText, Folder, Gift, Globe, Handshake, HandshakeIcon, HeartHandshake, ImageOff, ImagePlus, Instagram, Layout, LayoutDashboard, LayoutGrid, Lightbulb, LightbulbOff, LineChartIcon, Linkedin, Link, ListPlus, Mail, Megaphone, MessageCircle, MessageSquareText, Mic, Newspaper, Pen, PenTool, PhoneCall, PieChart, Plane, Rss, RotateCcw, Search, ShieldCheck, ShoppingCart, Smartphone, Sparkles, Store, Target, TrendingUp, Utensils, User, UserCheck, Video, Wallet, Zap, XCircle, Upload, Share2,
} from 'lucide-react';

import styles from '@/styles/ProToolsPage.module.css';

// Importamos el componente Image de Next.js
import Image from 'next/image';

// Importamos las imágenes de los avatares desde public/avatars
// Asegúrate de que los nombres de archivo coincidan con los de tu proyecto
import EchoImage from '@/public/avatars/verdecortado.png';
import ThaliaImage from '@/public/avatars/moradocortado.png';
import TariqImage from '@/public/avatars/amarillocortado.png';
import CiroImage from '@/public/avatars/azulcortado.png';
import SofiaImage from '@/public/avatars/naranjacortado.png';
import MaraImage from '@/public/avatars/turquesacortado.png';

// Importamos todos los componentes de modales y los tipos necesarios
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

// Importamos las herramientas existentes que ya tienes
import {
    allAvailableTools as existingTools,
} from '@/lib/ai/tools/availableTools';

// --- Definiciones de las nuevas herramientas a partir de la lista del usuario ---
// CORRECCIÓN: Se ha añadido la propiedad 'category' a cada objeto 'function' para cumplir con el tipo 'Tool'.
const newTools: Tool[] = [
    { type: "function", function: { name: "MarginCalculator", category: "Finanzas", description: "Calcula márgenes y rentabilidad de productos de comercio electrónico. Beneficio: Evalúa rápidamente la rentabilidad de un producto sin cálculos manuales.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "UpscaleImage", category: "Diseño y Web", description: "Mejora la calidad de tus imágenes aumentando su resolución. Beneficio: Optimiza visualmente recursos para publicaciones o anuncios sin programas especializados.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "LandingPageWriter", category: "Diseño y Web", description: "Crea una página de aterrizaje efectiva para tu producto. Beneficio: Acelera la generación de páginas de venta o presentación, siguiendo buenas prácticas de conversión y tono de marca.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "LinkedInNuke", category: "Marketing y Contenido", description: "Crea una publicación profesional en LinkedIn según tus indicaciones. Beneficio: Mantiene activa tu presencia en LinkedIn sin esfuerzo, adaptando el contenido a tu audiencia y estilo.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ColdCalling", category: "Ventas y Growth", description: "Escribe un guion para tus llamadas en frío. Beneficio: Genera discursos de venta estructurados y persuasivos para llamadas de prospección, mejorando la tasa de conversión.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "PostPurchaseFlowEmailGenerator", category: "Marketing y Contenido", description: "Crea correos electrónicos post-venta para fidelizar clientes. Beneficio: Facilita el seguimiento automatizado tras la compra, mejorando la satisfacción y retención de clientes.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "MeetingNotesGenerator", category: "Atención al Cliente", description: "Genera notas de reunión concisas a partir de una transcripción. Beneficio: Ahorra tiempo en resumen de reuniones y asegura que no se pierdan puntos clave de discusión.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ViralTrendFinder", category: "Marketing y Contenido", description: "Encuentra tendencias virales emergentes en una industria específica. Beneficio: Ayuda a descubrir temas populares para contenido de marketing, aumentando el engagement de las publicaciones.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SEOBlogWriter", category: "Marketing y Contenido", description: "Escribe un artículo de blog optimizado para SEO. Beneficio: Facilita la creación de contenido atractivo que mejore el posicionamiento en buscadores sin investigar keywords manualmente.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "YouTubeScriptWriter", category: "Marketing y Contenido", description: "Genera un guion para un video de YouTube. Beneficio: Acelera la producción de videos profesionales al proporcionar un texto coherente y atractivo para tu canal.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CustomerChatResponder", category: "Atención al Cliente", description: "Responde automáticamente a mensajes de chat de clientes con mensajes personalizados. Beneficio: Mejora la atención al cliente al ofrecer respuestas rápidas y adecuadas, liberando tiempo del equipo de soporte.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ToneChanger", category: "Atención al Cliente", description: "Cambia el tono y formato de un texto dado. Beneficio: Permite adaptar cualquier mensaje para que se ajuste al público objetivo o contexto deseado.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "FinancialReporter", category: "Finanzas", description: "Genera un informe financiero completo a partir de documentos PDF financieros. Beneficio: Automatiza el análisis contable, ahorrando horas en la preparación de reportes financieros detallados.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ProductLauncher", category: "eCommerce", description: "Crea un plan estratégico de lanzamiento de producto con cronogramas. Beneficio: Facilita la planificación de lanzamientos para maximizar el impacto en el mercado.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ProductManualGenerator", category: "eCommerce", description: "Genera una guía de usuario completa para tu producto. Beneficio: Acelera la documentación de productos al producir manuales claros y bien estructurados.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CustomerTestimonial", category: "Ventas y Growth", description: "Redacta un testimonio de cliente convincente para tu producto. Beneficio: Facilita la obtención de reseñas positivas, mejorando la credibilidad y confianza en la marca.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "FAQGenerator", category: "Atención al Cliente", description: "Crea una sección de preguntas frecuentes (FAQ) para tu marca o producto. Beneficio: Ahorra tiempo al compilar respuestas a dudas comunes, mejorando la experiencia de usuario y el soporte.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmailGenerator", category: "Atención al Cliente", description: "Escribe un correo electrónico simple según tus indicaciones. Beneficio: Agiliza la comunicación diaria con clientes o colaboradores.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "FacebookAdsWriter", category: "Marketing y Contenido", description: "Redacta un anuncio de Facebook para tu producto. Beneficio: Crea anuncios publicitarios atractivos en segundos, basados en datos de producto y público objetivo.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "BlogPostWriter", category: "Marketing y Contenido", description: "Genera un artículo de blog convincente basado en tu oferta. Beneficio: Ahorra tiempo en la creación de contenido de blog relevante y optimizado para atraer tráfico.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "TikTokWriter", category: "Marketing y Contenido", description: "Genera ideas o guiones para un video de TikTok. Beneficio: Facilita la creación de contenido viral adaptado a TikTok, mejorando la presencia en redes sociales emergentes.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ProductDescriptionWriter", category: "eCommerce", description: "Escribe una descripción para tu producto. Beneficio: Mejora la calidad de las fichas de producto online, atrayendo a clientes con descripciones claras y persuasivas.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SalesContractGenerator", category: "Ventas y Growth", description: "Genera un contrato de venta claro y vinculante para un cliente. Beneficio: Acelera el proceso legal de ventas, reduciendo errores y tiempos de negociación.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "InvestorUpdatesEmailWriter", category: "Ventas y Growth", description: "Redacta un correo profesional para actualizar inversores sobre logros recientes. Beneficio: Facilita las comunicaciones corporativas importantes, manteniendo informados a los inversores de manera eficiente.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmailOutreachSender", category: "Ventas y Growth", description: "Crea un correo de contacto atractivo para candidatos potenciales. Beneficio: Mejora la captación de talento o leads al generar correos de acercamiento personalizados y efectivos.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ClosingCallScriptWriter", category: "Ventas y Growth", description: "Crea un guion persuasivo para llamadas de cierre de ventas. Beneficio: Aumenta las tasas de cierre al proporcionar un discurso de venta optimizado y adaptado a tu marca.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ColdEmailGenerator", category: "Ventas y Growth", description: "Escribe un correo frío para promover tu producto. Beneficio: Automatiza la redacción de correos de prospección, aumentando la tasa de respuesta en campañas de captación.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SEOAuditor", category: "Diseño y Web", description: "Realiza una auditoría SEO de tu sitio web. Beneficio: Identifica mejoras para posicionamiento web sin necesidad de conocimientos técnicos avanzados.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ImageGeneration", category: "Diseño y Web", description: "Genera imágenes para tus publicaciones en redes sociales. Beneficio: Crea contenido visual atractivo automáticamente, enriqueciendo tu estrategia de contenido sin diseño manual.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "WinningProductFinder", category: "eCommerce", description: "Encuentra ideas de productos ganadores para tu tienda online. Beneficio: Ayuda a descubrir oportunidades de mercado y nichos rentables con menos investigación de mercado manual.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "DiscoveryCallScriptWriter", category: "Ventas y Growth", description: "Genera un guion para llamadas exploratorias orientadas a lograr compromisos. Beneficio: Prepara diálogos efectivos para entrevistas iniciales de ventas o clientes potenciales.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ResumeScreener", category: "Gestión y Utilidades", description: "Crea una herramienta para filtrar eficientemente currículums. Beneficio: Agiliza el proceso de selección de personal al identificar candidatos adecuados rápidamente.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmployeeOnboard", category: "Gestión y Utilidades", description: "Crea un plan de integración personalizado para un nuevo empleado. Beneficio: Estandariza el proceso de onboarding, asegurando que nuevos empleados reciban la información clave sin omisiones.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "MarketingStrategyGenerator", category: "Marketing y Contenido", description: "Genera una estrategia de marketing para tu producto. Beneficio: Proporciona un plan de acción estructurado para promocionar productos, acelerando la planificación de campañas de marketing.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "VSLWriter", category: "Ventas y Growth", description: "Redacta una carta de ventas en video (VSL) persuasiva para tu producto. Beneficio: Simplifica la creación de guiones de video de ventas efectivos, lo que puede aumentar la conversión de campañas multimedia.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CommentResponder", category: "Atención al Cliente", description: "Responde comentarios en redes sociales al instante con mensajes personalizados. Beneficio: Acelera la gestión de comunidad en línea, manteniendo interacciones consistentes y oportunas con tu audiencia.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "FollowUpEmailGenerator", category: "Ventas y Growth", description: "Genera un correo de seguimiento para un prospecto. Beneficio: Facilita el cierre de ventas recordando a los leads pendientes, incrementando la efectividad en ventas y atención al cliente.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmailListBuilder", category: "Ventas y Growth", description: "Construye una lista de correos objetivo de posibles clientes. Beneficio: Acelera la generación de bases de datos para campañas de email marketing al seleccionar prospectos relevantes automáticamente.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "AbandonedCartEmailGenerator", category: "Marketing y Contenido", description: "Crea correos de reenganche para carritos de compra abandonados. Beneficio: Ayuda a recuperar ventas potencialmente perdidas al automatizar recordatorios personalizados a clientes indecisos.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CampaignEmailGenerator", category: "Marketing y Contenido", description: "Crea correos para campañas basadas en tu oferta. Beneficio: Optimiza la planificación de campañas de email al generar contenidos atractivos y coherentes con la propuesta de valor.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ContentEmailGenerator", category: "Marketing y Contenido", description: "Genera correos educativos o informativos para tus suscriptores. Beneficio: Enriquece boletines y secuencias de email con contenido de valor, mejorando la relación con la audiencia.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "StudyHelper", category: "Gestión y Utilidades", description: "Brinda asistencia en estudios mediante notas y resúmenes ajustados a tus objetivos de aprendizaje. Beneficio: Facilita el estudio y la adquisición de conocimientos al sintetizar información compleja automáticamente.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "XPostGenerator", category: "Marketing y Contenido", description: "Crea una publicación para Twitter (X) según tu personalización. Beneficio: Mantiene activa tu cuenta en Twitter generando contenido relevante sin esfuerzo manual.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "WelcomeFlowEmailGenerator", category: "Marketing y Contenido", description: "Crea una serie de correos de bienvenida para nuevos suscriptores. Beneficio: Mejora la incorporación de usuarios o clientes al automatizar un onboarding por email consistente y atractivo.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ReelsScriptWriter", category: "Marketing y Contenido", description: "Crea un guion viral para videos de Reels (Instagram) de tu marca. Beneficio: Facilita la creación de contenido de video corto dinámico, incrementando el engagement en redes sociales.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "IncentivePlanGenerator", category: "Gestión y Utilidades", description: "Crea un plan de incentivos eficaz para tu equipo de ventas. Beneficio: Ayuda a motivar al equipo comercial con estructuras de comisiones o bonificaciones claras y alineadas a objetivos.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "BrandGenerator", category: "Diseño y Web", description: "Crea un nombre de marca y define la visión tras ella. Beneficio: Simplifica el proceso creativo para branding, proporcionando ideas de nombres y posicionamiento coherentes.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ProfitLossCalculator", category: "Finanzas", description: "Calcula ganancias y pérdidas con perspectivas detalladas. Beneficio: Permite tomar decisiones financieras informadas sin elaborar complejos balances manualmente.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "VideoAdScriptWriter", category: "Marketing y Contenido", description: "Reescribe o adapta un anuncio de video para tu producto. Beneficio: Optimiza la creación de anuncios en video, asegurando que el mensaje se ajuste a tu audiencia y oferta.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "BusinessIdeaGenerator", category: "Ventas y Growth", description: "Genera ideas innovadoras de negocio adaptadas a un objetivo específico. Beneficio: Estimula la creatividad empresarial, ofreciendo ángulos nuevos para proyectos o emprendimientos.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "WinBackFlowEmailGenerator", category: "Marketing y Contenido", description: "Crea correos para reconectar con clientes pasados mediante temas y ofertas atractivas. Beneficio: Ayuda a recuperar antiguos clientes manteniendo la relación con ofertas relevantes.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CustomerEmailResponder", category: "Atención al Cliente", description: "Responde eficientemente correos de clientes con mensajes personalizados. Beneficio: Mejora la atención al cliente por email, ahorrando tiempo en redacción de respuestas individuales.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ScheduleCreator", category: "Gestión y Utilidades", description: "Organiza tu agenda y planifica tu semana de forma efectiva. Beneficio: Aumenta la productividad personal al generar un plan de trabajo o estudio adaptado a tus actividades.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SocialMediaStrategy", category: "Marketing y Contenido", description: "Crea un calendario de contenido para mantener presencia en línea de forma consistente. Beneficio: Facilita la planificación de publicaciones en redes sociales, mejorando la coherencia de marca y engagement.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmailCalendarGenerator", category: "Marketing y Contenido", description: "Crea un calendario mensual de campañas de email con festivos e ideas. Beneficio: Agiliza la organización de envíos de email marketing alineados con fechas clave del año.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "NegotiationAdvisor", category: "Ventas y Growth", description: "Ofrece orientación para negociar un determinado acuerdo. Beneficio: Proporciona estrategias y frases clave para cerrar tratos comerciales exitosos.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "MealPlanner", category: "Gestión y Utilidades", description: "Genera un plan de comidas personalizado según dietas y preferencias. Beneficio: Simplifica la planificación alimenticia saludable, adaptando menús a objetivos dietéticos específicos.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ProductPageOptimizer", category: "Diseño y Web", description: "Ofrece sugerencias para optimizar tu página de producto en eCommerce. Beneficio: Mejora la conversión online al identificar cambios clave en descripciones, imágenes o llamadas a acción.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "RemoveBackground", category: "Diseño y Web", description: "Elimina el fondo de tus imágenes automáticamente. Beneficio: Facilita la edición de imágenes para presentaciones o tiendas en línea sin software especializado.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "MarketingBuddy", category: "Atención al Cliente", description: "Responde cualquier pregunta relacionada con marketing con respuestas detalladas. Beneficio: Actúa como un consultor virtual, resolviendo dudas de marketing y ofreciendo ideas en tiempo real.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "CompetitorAnalyzer", category: "Ventas y Growth", description: "Analiza a tus competidores y destaca fortalezas y debilidades. Beneficio: Proporciona insights estratégicos sobre el mercado, ayudando a ajustar tu estrategia empresarial frente a la competencia.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "WorkoutPlanner", category: "Gestión y Utilidades", description: "Crea un plan de entrenamiento personalizado según metas y tiempo disponible. Beneficio: Simplifica la rutina fitness, generando ejercicios adecuados a tus objetivos sin contratar un entrenador.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ShopifyStoreAnalyzer", category: "Diseño y Web", description: "Analiza tu tienda Shopify y ofrece recomendaciones prácticas. Beneficio: Identifica mejoras en tu eCommerce (diseño, UX, SEO) para incrementar ventas y eficiencia.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "BalanceSheetGenerator", category: "Finanzas", description: "Genera un balance financiero a partir de tu estado bancario. Beneficio: Automatiza la elaboración de estados financieros, facilitando la contabilidad empresarial.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ProposalBuilder", category: "Ventas y Growth", description: "Genera una propuesta de negocio completa basada en tu oferta. Beneficio: Acelera la redacción de propuestas comerciales profesionales para clientes o inversionistas.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "InterviewPlanner", category: "Gestión y Utilidades", description: "Planifica una entrevista eficiente para un candidato potencial. Beneficio: Mejora los procesos de selección al estructurar preguntas y escenarios de entrevista relevantes.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "TripPlanner", category: "Gestión y Utilidades", description: "Planifica un itinerario de viaje detallado según destino y duración. Beneficio: Facilita la organización de viajes completos, optimizando rutas, alojamientos y actividades recomendadas.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "TargetAudienceAnalyzer", category: "Ventas y Growth", description: "Analiza el público objetivo de tu producto. Beneficio: Ayuda a enfocar campañas de marketing al conocer características y preferencias de tus clientes ideales.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "WebsiteTranslator", category: "Diseño y Web", description: "Traduce tu sitio web a un nuevo idioma. Beneficio: Amplía tu alcance internacional al adaptar automáticamente el contenido web para otros mercados.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "EmailNewsletterWriter", category: "Marketing y Contenido", description: "Escribe un boletín informativo para tu lista de correos. Beneficio: Mejora la comunicación con tus suscriptores generando newsletters atractivos sin esfuerzo manual.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "PopUpTextGenerator", category: "Diseño y Web", description: "Crea un texto de ventana emergente para tu tienda con una oferta. Beneficio: Aumenta la conversión en el sitio web con mensajes promocionales efectivos para captar la atención del visitante.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SupportReportCreator", category: "Atención al Cliente", description: "Genera un informe detallado de soporte basado en feedback de clientes. Beneficio: Agiliza la elaboración de reportes de servicio al cliente, ayudando a identificar tendencias de consultas y problemas frecuentes.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "LinkedInOutreacher", category: "Gestión y Utilidades", description: "Genera un correo de contacto personalizado para conexiones de LinkedIn. Beneficio: Facilita la prospección profesional al elaborar mensajes de acercamiento dirigidos a posibles colaboradores o empleados.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "ROICalculator", category: "Finanzas", description: "Calcula el retorno de inversión (ROI) de tus proyectos a partir de datos financieros. Beneficio: Permite medir la rentabilidad de campañas o inversiones sin complicaciones contables manuales.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "SalesForecaster", category: "Finanzas", description: "Pronostica ventas futuras basándose en tendencias actuales. Beneficio: Ayuda a planificar stock y recursos anticipándose a la demanda futura de forma automatizada.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "AdvertorialWriter", category: "Marketing y Contenido", description: "Crea un advertorial (contenido patrocinado) atractivo para tu producto. Beneficio: Facilita la generación de contenido de marketing que promociona tu marca de manera sutil y efectiva.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "NewsletterStrategy", category: "Marketing y Contenido", description: "Crea un calendario mensual de boletines con temas e ideas de publicación. Beneficio: Optimiza la planificación de tus envíos de newsletter, garantizando variedad y frecuencia adecuada.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "BirthdayOrganizer", category: "Gestión y Utilidades", description: "Organiza una celebración de cumpleaños memorable basada en preferencias de la persona. Beneficio: Aporta ideas creativas para eventos personales, automatizando la planificación de detalles festivos.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "FacebookPostWriter", category: "Marketing y Contenido", description: "Genera una publicación para Facebook. Beneficio: Acelera la creación de contenido social optimizado para Facebook, incrementando la interacción con seguidores.", parameters: { type: "object", properties: {}, required: [] } } },
    { type: "function", function: { name: "JobDescriptionWriter", category: "Gestión y Utilidades", description: "Crea una descripción de puesto precisa para un candidato. Beneficio: Facilita la elaboración de anuncios de empleo claros y atractivos, mejorando la captación de talento.", parameters: { type: "object", properties: {}, required: [] } } },
];

const allTools = [...existingTools, ...newTools];

// Herramientas que requieren un modal para más detalles o confirmación
const TOOLS_REQUIRING_MODAL = [
    // Herramientas existentes que ya conoces
    "createGoogleCalendarEvent", "sendGmailEmail", "createGmailDraft",
    "createShopifyProduct", "createInstagramPost", "createFacebookPagePost",
    "createLinkedInPost", "uploadGoogleDriveFile", "createNotionPage",
    "updateShopifyProductStock", "updateShopifyProductPrice", "shareGoogleDriveFile",
    "createGoogleDriveFolder", "updateNotionPage",
    // Nuevas herramientas que presumimos requerirán un modal para sus parámetros
    "MarginCalculator", "UpscaleImage", "LandingPageWriter", "LinkedInNuke",
    "ColdCalling", "PostPurchaseFlowEmailGenerator", "MeetingNotesGenerator",
    "ViralTrendFinder", "SEOBlogWriter", "YouTubeScriptWriter",
    "CustomerChatResponder", "ToneChanger", "FinancialReporter",
    "ProductLauncher", "ProductManualGenerator", "CustomerTestimonial",
    "FAQGenerator", "EmailGenerator", "FacebookAdsWriter", "BlogPostWriter",
    "TikTokWriter", "ProductDescriptionWriter", "SalesContractGenerator",
    "InvestorUpdatesEmailWriter", "EmailOutreachSender", "ClosingCallScriptWriter",
    "ColdEmailGenerator", "SEOAuditor", "ImageGeneration", "WinningProductFinder",
    "DiscoveryCallScriptWriter", "ResumeScreener", "EmployeeOnboard",
    "MarketingStrategyGenerator", "VSLWriter", "CommentResponder",
    "FollowUpEmailGenerator", "EmailListBuilder", "AbandonedCartEmailGenerator",
    "CampaignEmailGenerator", "ContentEmailGenerator", "StudyHelper",
    "XPostGenerator", "WelcomeFlowEmailGenerator", "ReelsScriptWriter",
    "IncentivePlanGenerator", "BrandGenerator", "ProfitLossCalculator",
    "VideoAdScriptWriter", "BusinessIdeaGenerator", "WinBackFlowEmailGenerator",
    "CustomerEmailResponder", "ScheduleCreator", "SocialMediaStrategy",
    "EmailCalendarGenerator", "NegotiationAdvisor", "MealPlanner",
    "ProductPageOptimizer", "RemoveBackground", "MarketingBuddy",
    "CompetitorAnalyzer", "WorkoutPlanner", "ShopifyStoreAnalyzer",
    "BalanceSheetGenerator", "ProposalBuilder", "InterviewPlanner",
    "TripPlanner", "TargetAudienceAnalyzer", "WebsiteTranslator",
    "EmailNewsletterWriter", "PopUpTextGenerator", "SupportReportCreator",
    "LinkedInOutreacher", "ROICalculator", "SalesForecaster",
    "AdvertorialWriter", "NewsletterStrategy", "BirthdayOrganizer",
    "FacebookPostWriter", "JobDescriptionWriter"
];


// Mapeo de iconos para cada herramienta (incluyendo las nuevas)
const toolIcons: { [key: string]: React.ReactNode } = {
    // Existentes
    "checkNotionConnection": <Link size={24} />,
    "checkShopifyConnection": <Link size={24} />,
    "checkInstagramConnection": <Link size={24} />,
    "checkFacebookConnection": <Link size={24} />,
    "checkGoogleDriveConnection": <Link size={24} />,
    "checkGoogleCalendarConnection": <Calendar size={24} />,
    "checkGmailConnection": <Mail size={24} />,
    "checkLinkedInConnection": <Link size={24} />,
    "createGoogleCalendarEvent": <Calendar size={24} />,
    "sendGmailEmail": <Mail size={24} />,
    "listGmailEmails": <Mail size={24} />,
    "readGmailEmail": <Mail size={24} />,
    "createGmailDraft": <Mail size={24} />,
    "replyToGmailEmail": <Mail size={24} />,
    "createShopifyProduct": <Store size={24} />,
    "getShopifySalesSummary": <BarChart size={24} />,
    "getShopifyOrders": <ShoppingCart size={24} />,
    "updateShopifyProductStock": <Store size={24} />,
    "updateShopifyProductPrice": <Store size={24} />,
    "getShopifyProductDetails": <Store size={24} />,
    "searchShopifyProduct": <Search size={24} />,
    "uploadGoogleDriveFile": <Upload size={24} />,
    "listGoogleDriveFiles": <Folder size={24} />,
    "shareGoogleDriveFile": <Share2 size={24} />,
    "createGoogleDriveFolder": <FilePlus size={24} />,
    "getGoogleDriveFileDetails": <Folder size={24} />,
    "createNotionPage": <PenTool size={24} />,
    "updateNotionPage": <PenTool size={24} />,
    "searchNotion": <Search size={24} />,
    "getNotionPageContentTool": <BookText size={24} />,
    "createInstagramPost": <Instagram size={24} />,
    "getInstagramPostInsights": <TrendingUp size={24} />,
    "createFacebookPagePost": <Facebook size={24} />,
    "getFacebookPageInsights": <TrendingUp size={24} />,
    "getFacebookPageDetails": <Facebook size={24} />,
    "listFacebookManagedPages": <Facebook size={24} />,
    "createLinkedInPost": <Linkedin size={24} />,
    "getLinkedInPersonalProfile": <User size={24} />,
    "getLinkedInOrganizationDetails": <Briefcase size={24} />,
    "listLinkedInManagedOrganizations": <Linkedin size={24} />,

    // Nuevas herramientas
    "MarginCalculator": <Calculator size={24} />,
    "UpscaleImage": <ImagePlus size={24} />,
    "LandingPageWriter": <Layout size={24} />,
    "LinkedInNuke": <Linkedin size={24} />,
    "ColdCalling": <PhoneCall size={24} />,
    "PostPurchaseFlowEmailGenerator": <Mail size={24} />,
    "MeetingNotesGenerator": <ClipboardList size={24} />,
    "ViralTrendFinder": <TrendingUp size={24} />,
    "SEOBlogWriter": <Globe size={24} />,
    "YouTubeScriptWriter": <Video size={24} />,
    "CustomerChatResponder": <MessageCircle size={24} />,
    "ToneChanger": <MessageSquareText size={24} />,
    "FinancialReporter": <BarChart size={24} />,
    "ProductLauncher": <Zap size={24} />,
    "ProductManualGenerator": <Book size={24} />,
    "CustomerTestimonial": <HeartHandshake size={24} />,
    "FAQGenerator": <CircleHelp size={24} />,
    "EmailGenerator": <Mail size={24} />,
    "FacebookAdsWriter": <Facebook size={24} />,
    "BlogPostWriter": <Pen size={24} />,
    "TikTokWriter": <Smartphone size={24} />,
    "ProductDescriptionWriter": <Barcode size={24} />,
    "SalesContractGenerator": <FileSignature size={24} />,
    "InvestorUpdatesEmailWriter": <Handshake size={24} />,
    "EmailOutreachSender": <Mail size={24} />,
    "ClosingCallScriptWriter": <PhoneCall size={24} />,
    "ColdEmailGenerator": <Mail size={24} />,
    "SEOAuditor": <ShieldCheck size={24} />,
    "ImageGeneration": <Camera size={24} />,
    "WinningProductFinder": <Lightbulb size={24} />,
    "DiscoveryCallScriptWriter": <Mic size={24} />,
    "ResumeScreener": <UserCheck size={24} />,
    "EmployeeOnboard": <User size={24} />,
    "MarketingStrategyGenerator": <LayoutDashboard size={24} />,
    "VSLWriter": <Video size={24} />,
    "CommentResponder": <MessageSquareText size={24} />,
    "FollowUpEmailGenerator": <Mail size={24} />,
    "EmailListBuilder": <ListPlus size={24} />,
    "AbandonedCartEmailGenerator": <ShoppingCart size={24} />,
    "CampaignEmailGenerator": <Megaphone size={24} />,
    "ContentEmailGenerator": <Newspaper size={24} />,
    "StudyHelper": <Book size={24} />,
    "XPostGenerator": <MessageSquareText size={24} />,
    "WelcomeFlowEmailGenerator": <Mail size={24} />,
    "ReelsScriptWriter": <Instagram size={24} />,
    "IncentivePlanGenerator": <CircleDollarSign size={24} />,
    "BrandGenerator": <Sparkles size={24} />,
    "ProfitLossCalculator": <PieChart size={24} />,
    "VideoAdScriptWriter": <Video size={24} />,
    "BusinessIdeaGenerator": <LightbulbOff size={24} />,
    "WinBackFlowEmailGenerator": <RotateCcw size={24} />,
    "CustomerEmailResponder": <Mail size={24} />,
    "ScheduleCreator": <CalendarDays size={24} />,
    "SocialMediaStrategy": <Rss size={24} />,
    "EmailCalendarGenerator": <CalendarDays size={24} />,
    "NegotiationAdvisor": <HandshakeIcon size={24} />,
    "MealPlanner": <Utensils size={24} />,
    "ProductPageOptimizer": <LayoutGrid size={24} />,
    "RemoveBackground": <ImageOff size={24} />,
    "MarketingBuddy": <Bot size={24} />,
    "CompetitorAnalyzer": <BarChart2 size={24} />,
    "WorkoutPlanner": <Dumbbell size={24} />,
    "ShopifyStoreAnalyzer": <Store size={24} />,
    "BalanceSheetGenerator": <Wallet size={24} />,
    "ProposalBuilder": <FileText size={24} />,
    "InterviewPlanner": <Briefcase size={24} />,
    "TripPlanner": <Plane size={24} />,
    "TargetAudienceAnalyzer": <Target size={24} />,
    "WebsiteTranslator": <Globe size={24} />,
    "EmailNewsletterWriter": <Mail size={24} />,
    "PopUpTextGenerator": <MessageSquareText size={24} />,
    "SupportReportCreator": <ClipboardCopy size={24} />,
    "LinkedInOutreacher": <Linkedin size={24} />,
    "ROICalculator": <LineChartIcon size={24} />,
    "SalesForecaster": <AreaChart size={24} />,
    "AdvertorialWriter": <Newspaper size={24} />,
    "NewsletterStrategy": <Mail size={24} />,
    "BirthdayOrganizer": <Gift size={24} />,
    "FacebookPostWriter": <Facebook size={24} />,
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
        // Cada tarjeta es clickeable, lo que desencadenaría el modal
        <div className={styles.card} onClick={() => onOpenModal(tool)}>
            <div className={styles.cardHeader}>
                {toolIcons[name] || <Sparkles size={24} />} {/* Icono por defecto si no se encuentra */}
                <h3 className={styles.cardTitle}>{name}</h3>
            </div>
            {/* Solo la primera parte de la descripción, como en la captura */}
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
        // Aquí agregarías los componentes de modales para las nuevas herramientas si existieran
        // Por ahora, si no hay un modal específico, se asume que se manejará con el modal genérico.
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

    // Agrupación de herramientas por categorías personalizadas
    const categories = [
        {
            name: "Echo",
            description: "Especialista en mensajes, atención al cliente, automatización y chat IA.",
            // Aumentamos width y height para que Next.js genere versiones de imagen de mayor resolución
            icon: <Image src={EchoImage} alt="Echo Avatar" width={200} height={300} className={styles.categoryAvatar} />,
            tools: [
                findTool('CustomerChatResponder'),
                findTool('CustomerEmailResponder'),
                findTool('CommentResponder'),
                findTool('SupportReportCreator'),
                findTool('MeetingNotesGenerator'),
                findTool('EmailGenerator'),
                findTool('FAQGenerator'),
                findTool('ToneChanger'),
                findTool('MarketingBuddy'),
                findTool('sendGmailEmail'), // De Integraciones existentes
                findTool('createGmailDraft'), // De Integraciones existentes
                findTool('listGmailEmails'),
                findTool('readGmailEmail'),
                findTool('replyToGmailEmail'),
            ].filter((tool): tool is Tool => !!tool)
        },
        {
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
                findTool('BrandGenerator'), // Generador de marca se alinea bien con la presencia web
            ].filter((tool): tool is Tool => !!tool)
        },
        {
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
                findTool('createLinkedInPost'), // De Integraciones existentes
                findTool('XPostGenerator'),
                findTool('TikTokWriter'),
                findTool('ReelsScriptWriter'),
                findTool('SocialMediaStrategy'),
                findTool('AdvertorialWriter'),
                findTool('ViralTrendFinder'),
                findTool('BlogPostWriter'),
                findTool('SEOBlogWriter'),
                findTool('YouTubeScriptWriter'),
                findTool('createInstagramPost'), // De Integraciones existentes
                findTool('createFacebookPagePost'), // De Integraciones existentes
                findTool('getInstagramPostInsights'),
                findTool('getFacebookPageInsights'),
                findTool('getFacebookPageDetails'),
                findTool('listFacebookManagedPages'),
                findTool('getLinkedInPersonalProfile'),
                findTool('getLinkedInOrganizationDetails'),
                findTool('listLinkedInManagedOrganizations'),
            ].filter((tool): tool is Tool => !!tool)
        },
        {
            name: "Ciro",
            description: "Especialista en márgenes, precios, inventarios y predicciones.",
            icon: <Image src={CiroImage} alt="Ciro Avatar" width={200} height={300} className={styles.categoryAvatar} />,
            tools: [
                findTool('MarginCalculator'),
                findTool('ProfitLossCalculator'),
                findTool('ROICalculator'),
                findTool('SalesForecaster'),
                findTool('FinancialReporter'),
                findTool('BalanceSheetGenerator'),
                findTool('getShopifySalesSummary'), // De Integraciones existentes
                findTool('getShopifyOrders'), // De Integraciones existentes
            ].filter((tool): tool is Tool => !!tool)
        },
        {
            name: "Sofía ",
            description: "Especialista en creación, carga, optimización y traducción de fichas de producto.",
            icon: <Image src={SofiaImage} alt="Sofia Avatar" width={200} height={300} className={styles.categoryAvatar} />,
            tools: [
                findTool('ProductDescriptionWriter'),
                findTool('ProductManualGenerator'),
                findTool('ProductLauncher'),
                findTool('createShopifyProduct'), // De Integraciones existentes
                findTool('updateShopifyProductStock'), // De Integraciones existentes
                findTool('updateShopifyProductPrice'), // De Integraciones existentes
                findTool('WinningProductFinder'),
                findTool('getShopifyProductDetails'),
                findTool('searchShopifyProduct'),
            ].filter((tool): tool is Tool => !!tool)
        },
        {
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
        },
        {
            name: "Utilidades y Gestión Interna",
            description: "Herramientas para la organización personal, RRHH y conexiones con servicios.",
            icon: <Briefcase size={40} />, // Un icono general de oficina/utilidad si no hay avatar específico
            tools: [
                findTool('ScheduleCreator'),
                findTool('StudyHelper'),
                findTool('MealPlanner'),
                findTool('WorkoutPlanner'),
                findTool('TripPlanner'),
                findTool('BirthdayOrganizer'),
                findTool('ResumeScreener'),
                findTool('EmployeeOnboard'),
                findTool('InterviewPlanner'),
                findTool('JobDescriptionWriter'),
                findTool('LinkedInOutreacher'),
                findTool('IncentivePlanGenerator'),
                findTool('createGoogleCalendarEvent'), // Integración
                findTool('uploadGoogleDriveFile'), // Integración
                findTool('createGoogleDriveFolder'), // Integración
                findTool('shareGoogleDriveFile'), // Integración
                findTool('createNotionPage'), // Integración
                findTool('updateNotionPage'), // Integración
                // Herramientas de "check connection" al final de esta categoría, si se quieren mostrar
                findTool('checkNotionConnection'),
                findTool('checkShopifyConnection'),
                findTool('checkInstagramConnection'),
                findTool('checkFacebookConnection'),
                findTool('checkGoogleDriveConnection'),
                findTool('checkGoogleCalendarConnection'),
                findTool('checkGmailConnection'),
                findTool('checkLinkedInConnection'),
                findTool('listGoogleDriveFiles'),
                findTool('getGoogleDriveFileDetails'),
                findTool('searchNotion'),
                findTool('getNotionPageContentTool'),
            ].filter((tool): tool is Tool => !!tool)
        },
    ];


    return (
        <main className={styles.main}>
            <header className={styles.header}>
                <h1 className={styles.title}>Pro Tools <span className={styles.infoIcon}>ⓘ</span></h1>
            </header>

            {categories.map((category) => (
                <div key={category.name} className={styles.categorySection}>
                    <div className={styles.categoryHeader}>
                        <div className={styles.categoryIconContainer}>
                            {category.icon}
                        </div>
                        <div className={styles.categoryTextContent}>
                            <h2 className={styles.categoryTitle}>{category.name}</h2>
                            <p className={styles.categoryDescription}>{category.description}</p>
                        </div>
                    </div>
                    <section className={styles.grid}>
                        {category.tools.map((tool) => (
                            <ToolCard key={tool.function.name} tool={tool} onOpenModal={handleOpenModal} />
                        ))}
                    </section>
                </div>
            ))}

            <ActionModalManager modalState={showActionModal} onModalAction={handleModalAction} />
        </main>
    );
}