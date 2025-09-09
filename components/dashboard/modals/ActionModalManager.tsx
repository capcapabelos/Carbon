'use client';

import React from 'react';
import type { ActionModalState } from '@/lib/ai/types';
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
import ViralTrendFinderModal from '@/components/dashboard/modals/ViralTrendFinderModal';
import ImageGenerationModal from '@/components/dashboard/modals/ImageGenerationModal';
import SendEmailCampaignModal from '@/components/dashboard/modals/SendEmailCampaignModal';
import SocialMediaPostModal from '@/components/dashboard/modals/SocialMediaPostModal';
import ContentGeneratorModal from '@/components/dashboard/modals/ContentGeneratorModal';
import PlannerModal from '@/components/dashboard/modals/PlannerModal';
import MarketingStrategyModal from '@/components/dashboard/modals/MarketingStrategyModal';
import BusinessDocumentGeneratorModal from '@/components/dashboard/modals/BusinessDocumentGeneratorModal';
import HRProcessCreatorModal from '@/components/dashboard/modals/HRProcessCreatorModal';
import FinancialReportGeneratorModal from '@/components/dashboard/modals/FinancialReportGeneratorModal';
import FinancialReporterModal from '@/components/dashboard/modals/FinancialReporterModal';
import LinkedInSenderModal from '@/components/dashboard/modals/LinkedInSenderModal';
import TargetAudienceAnalyzerModal from '@/components/dashboard/modals/TargetAudienceAnalyzerModal';

// Se agrega 'export' para que pueda ser importada.
export interface ModifiedToolArgs {
    summary?: string;
    start_time?: string;
    end_time?: string;
    description?: string;
    location?: string;
    attendees?: string[];
    to?: string | string[];
    subject?: string;
    body?: string;
    cc?: string | string[];
    bcc?: string | string[];
    attachments?: Array<{ filename: string; content: string }>;
    name?: string;
    price?: number;
    productId?: string;
    newStock?: number;
    newPrice?: number;
    file_id?: string;
    recipient_email?: string;
    role?: string;
    folder_name?: string;
    parent_folder_id?: string;
    page_id?: string;
    new_content?: string;
    properties_to_update?: any;
    platform?: string;
    category?: string;
    limit?: number;
    prompt?: string;
    style?: string;
    count?: number;
    campaignType?: string;
    mediaUrl?: string;
    postType?: string;
    contentType?: string;
    topic?: string;
    length?: string;
    keywords?: string;
    tone?: string;
    planType?: string;
    duration?: string;
    specifics?: string;
    scriptType?: string;
    productService?: string;
    customerProfile?: string;
    objective?: string;
    documentType?: string;
    clientName?: string;
    projectName?: string;
    amount?: number;
    specificTerms?: string;
    processType?: string;
    department?: string;
    period?: string;
    includeDetails?: string;
    destination?: string;
    duration_days?: number;
    interests?: string[];
    budget_level?: string;
    assets_data?: { name: string; value: number }[];
    liabilities_data?: { name: string; value: number }[];
    report_date?: string;
}

interface ActionModalManagerProps {
    modalState: ActionModalState | null;
    onModalAction: (
        status: 'confirmed' | 'cancelled',
        modifiedArgs?: ModifiedToolArgs,
        originalModalState?: ActionModalState
    ) => void;
    t: (key: string, options?: Record<string, any>) => string;
    modalBg: string;
}

const ActionModalManager: React.FC<ActionModalManagerProps> = ({ modalState, onModalAction, t, modalBg }) => {
    if (!modalState) return null;

    const modalPropsFromTool = modalState.result || {};
    const initialArgsToPass = modalPropsFromTool.initialArgs || modalState.arguments || {};
    const actionDetailsToPass = modalPropsFromTool.actionDetails || {};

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
        viralTrendFinder: ViralTrendFinderModal,
        imageGeneration: ImageGenerationModal,
        campaignEmailGenerator: SendEmailCampaignModal,
        abandonedCartEmailGenerator: SendEmailCampaignModal,
        winBackFlowEmailGenerator: SendEmailCampaignModal,
        postPurchaseFlowEmailGenerator: SendEmailCampaignModal,
        facebookAdsWriter: SocialMediaPostModal,
        xPostGenerator: SocialMediaPostModal,
        faqGenerator: ContentGeneratorModal,
        productManualGenerator: ContentGeneratorModal,
        blogPostWriter: ContentGeneratorModal,
        seoBlogWriter: ContentGeneratorModal,
        youtubeScriptWriter: ContentGeneratorModal,
        productDescriptionWriter: ContentGeneratorModal,
        scheduleCreator: PlannerModal,
        marketingStrategyGenerator: MarketingStrategyModal,
        socialMediaStrategy: MarketingStrategyModal,
        salesContractGenerator: BusinessDocumentGeneratorModal,
        financialReporter: FinancialReporterModal,
        linkedInSender: LinkedInSenderModal,
        reelsScriptWriter: SocialMediaPostModal,
        tikTokWriter: SocialMediaPostModal,
        marketingBuddy: PlannerModal,
        salesForecaster: FinancialReporterModal,
    };

    const SpecificModal = ModalComponents[modalState.functionName];

    if (!SpecificModal) {
        console.warn(`No modal component defined for function: ${modalState.functionName}. Closing modal.`);
        return null;
    }

    const detailsToPass = modalState.result && modalState.result.action_details ? modalState.result.action_details : {};

    return (
        <SpecificModal
            isOpen={true}
            onConfirm={(modifiedArgs: ModifiedToolArgs) => onModalAction('confirmed', modifiedArgs, modalState)}
            onCancel={() => onModalAction('cancelled', undefined, modalState)}
            actionDetails={detailsToPass}
            initialArgs={initialArgsToPass}
            t={t}
        />
    );
};

export default ActionModalManager;