# Software Requirements Specification (SRS)
# StorelyAI Platform

**Version:** 1.0  
**Date:** October 16, 2025  
**Project:** StorelyAI - AI-Powered Business Intelligence & Automation Platform

---

## Table of Contents

1. [Introduction](#1-introduction)
2. [System Overview](#2-system-overview)
3. [Technology Stack](#3-technology-stack)
4. [Core Features](#4-core-features)
5. [AI Assistants](#5-ai-assistants)
6. [Webhooks System](#6-webhooks-system)
7. [Integration Architecture](#7-integration-architecture)
8. [Knowledge Base (Brain) System](#8-knowledge-base-brain-system)
9. [Authentication & Authorization](#9-authentication--authorization)
10. [Database Architecture](#10-database-architecture)
11. [Code Structure](#11-code-structure)
12. [API Endpoints](#12-api-endpoints)
13. [Security Implementation](#13-security-implementation)
14. [Workflow Diagrams](#14-workflow-diagrams)

---

## 1. Introduction

### 1.1 Purpose
StorelyAI is an advanced AI-powered platform designed to provide business intelligence, automation, and assistance through multiple specialized AI agents. The platform integrates with various third-party services (Shopify, Gmail, Slack, Outlook, Meta/Facebook) to automate workflows, provide insights, and enhance productivity.

### 1.2 Scope
This SRS document covers:
- All AI assistant functionalities
- Webhook implementations and workflows
- Integration with external platforms
- Knowledge base system
- Authentication and security measures
- API architecture and endpoints

### 1.3 Target Audience
- Developers maintaining or extending the platform
- System architects planning integrations
- DevOps engineers deploying the system
- Product managers understanding feature capabilities

---

## 2. System Overview

### 2.1 High-Level Architecture
```
┌─────────────────────────────────────────────────────────────┐
│                    Frontend (Next.js App)                   │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐  │
│  │  Sofia   │  │   Ciro   │  │   Echo   │  │   Mara   │  │
│  └──────────┘  └──────────┘  └──────────┘  └──────────┘  │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐                 │
│  │  Tariq   │  │  Thalia  │  │   Drop   │                 │
│  └──────────┘  └──────────┘  └──────────┘                 │
└─────────────────────────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│                    API Layer (Next.js API Routes)           │
│  ┌─────────────────┐  ┌─────────────────┐                  │
│  │  AI Endpoints   │  │   Webhooks      │                  │
│  └─────────────────┘  └─────────────────┘                  │
│  ┌─────────────────┐  ┌─────────────────┐                  │
│  │  Integrations   │  │   Brain API     │                  │
│  └─────────────────┘  └─────────────────┘                  │
└─────────────────────────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│                    Services Layer                           │
│  ┌─────────────┐  ┌─────────────┐  ┌──────────────┐       │
│  │ OpenAI API  │  │   Supabase  │  │  Clerk Auth  │       │
│  └─────────────┘  └─────────────┘  └──────────────┘       │
│  ┌─────────────┐  ┌─────────────┐  ┌──────────────┐       │
│  │   Redis     │  │   Stripe    │  │  PostgreSQL  │       │
│  └─────────────┘  └─────────────┘  └──────────────┘       │
└─────────────────────────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│              External Integrations                          │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐  │
│  │ Shopify  │  │  Gmail   │  │  Slack   │  │ Outlook  │  │
│  └──────────┘  └──────────┘  └──────────┘  └──────────┘  │
│  ┌──────────┐  ┌──────────┐                               │
│  │   Meta   │  │  Google  │                               │
│  └──────────┘  └──────────┘                               │
└─────────────────────────────────────────────────────────────┘
```

---

## 3. Technology Stack

### 3.1 Frontend
- **Framework:** Next.js 15.3.3 (App Router)
- **UI Library:** React 19.1.0
- **Styling:** Tailwind CSS 4.1.7 + CSS Modules
- **Animation:** Framer Motion 12.16.0
- **State Management:** React Context API
- **UI Components:** NextUI 2.6.11, Radix UI

### 3.2 Backend
- **Runtime:** Node.js with TypeScript
- **API:** Next.js API Routes
- **AI Integration:** OpenAI API 4.103.0
- **Authentication:** Clerk 6.23.1
- **Database:** PostgreSQL (via Supabase)
- **Vector Database:** pgvector 0.2.1
- **Caching:** Redis (Upstash) 1.35.1, ioredis 5.8.1

### 3.3 Integrations
- **Payment:** Stripe 18.0.0
- **Email:** Gmail API (googleapis 150.0.1), Outlook Graph API
- **Communication:** Slack SDK
- **E-commerce:** Shopify App Bridge 3.7.10
- **Social Media:** Meta/Facebook Webhooks
- **Document Processing:** pdf-parse, mammoth, xlsx

### 3.4 DevOps & Tools
- **Job Queue:** BullMQ 5.61.0
- **Web Scraping:** Cheerio 1.1.0, Playwright 1.53.2
- **OCR:** Tesseract.js 6.0.1
- **3D Graphics:** Three.js 0.175.0, React Three Fiber

---

## 4. Core Features

### 4.1 AI Assistant Chat Interface
- **Multi-modal conversations** (text, images, files)
- **Streaming responses** using Server-Sent Events (SSE)
- **Context-aware conversations** with message history
- **File attachment support** (PDF, DOCX, XLSX, images)
- **Session management** with save/load capabilities
- **Message regeneration** and feedback system
- **Knowledge base integration** (Brain system)

### 4.2 Knowledge Base (Brain)
- **Document ingestion** from multiple sources
- **Vector embeddings** using OpenAI embeddings
- **Semantic search** with pgvector
- **Context retrieval** for AI assistants
- **Multi-format support** (text, links, files, tool definitions)
- **Category and source tracking**

### 4.3 Integration Management
- **OAuth 2.0 flows** for third-party services
- **Token management** with automatic refresh
- **Webhook subscriptions** and management
- **Real-time event processing**
- **Integration status monitoring**

### 4.4 Analytics & Insights
- **Business metrics tracking**
- **Conversation analytics**
- **Integration usage statistics**
- **Performance monitoring**

### 4.5 User Management
- **Authentication** via Clerk
- **User profiles** with customization
- **Multi-language support** (i18n)
- **Dark/Light mode** themes
- **Subscription management** via Stripe

---

## 5. AI Assistants

### 5.1 Sofia - Personal Trainer & Organizer
**Primary Role:** Productivity and organization assistant

**Capabilities:**
- Task management and scheduling
- Calendar integration
- Email organization
- Goal setting and tracking
- Time management recommendations

**Technical Implementation:**
- **Endpoint:** `/api/sofia/route.ts`
- **Model:** GPT-4 with function calling
- **Tools:** Calendar API, Task management, Email classification
- **Context:** Brain integration for personalized recommendations

**Key Features:**
- Intent detection for query routing
- Tool selection based on user intent
- Contextual summary generation
- Action confirmation modals

### 5.2 Ciro - Life Coach & Balance Assistant
**Primary Role:** Personal well-being and life balance

**Capabilities:**
- Proactive insights and alerts
- Email classification (high-value filtering)
- Financial workflow automation
- CRM integration
- Context-aware recommendations

**Technical Implementation:**
- **Endpoint:** `/api/ciro/route.ts`
- **Model:** GPT-4o (multimodal)
- **Special Features:** Pinnable chat sessions, proactive alerts
- **Integration:** Gmail, Outlook webhooks for email processing

**Workflow:**
```
User Email Received → Webhook Trigger → AI Classification
    ↓                                           ↓
High Value? → Process & Alert        Low Value? → Filter Out
    ↓                                           ↓
Workflow Dispatch (Finance/CRM)         End
```

### 5.3 Echo - Creative Companion
**Primary Role:** Creative ideation and content generation

**Capabilities:**
- Content generation (text, ideas)
- Brainstorming assistance
- Creative writing support
- Image analysis and description

**Technical Implementation:**
- **Endpoint:** `/api/echo/route.ts`
- **Model:** GPT-4 with creative parameters
- **Features:** Image upload support, creative prompts

### 5.4 Mara - [Specialized Assistant]
**Primary Role:** [To be documented based on implementation]

**Technical Implementation:**
- **Endpoint:** `/api/mara/route.ts`

### 5.5 Tariq - [Specialized Assistant]
**Primary Role:** [To be documented based on implementation]

**Capabilities:**
- Action execution with confirmation modals
- Tool integration

**Technical Implementation:**
- **Endpoint:** `/api/tariq/route.ts`

### 5.6 Thalia - [Specialized Assistant]
**Primary Role:** [To be documented based on implementation]

**Technical Implementation:**
- **Endpoint:** `/api/thalia/route.ts`

### 5.7 Drop - [Specialized Assistant]
**Primary Role:** [To be documented based on implementation]

**Technical Implementation:**
- **Endpoint:** `/api/drop/route.ts`

---

## 6. Webhooks System

### 6.1 Webhook Architecture Overview

The webhook system follows a **critical design pattern** for reliability and performance:

**Core Principles:**
1. **Immediate Response:** Return `200 OK` or `202 Accepted` immediately
2. **Asynchronous Processing:** Handle business logic without blocking the response
3. **Security Verification:** Validate webhook signatures before processing
4. **Error Isolation:** Prevent internal errors from affecting webhook reliability

**General Flow:**
```
External Service → Webhook Endpoint
                        ↓
                Security Validation
                        ↓
            [Valid?] → No → Return 401 Unauthorized
                ↓ Yes
            Return 200 OK (immediately)
                ↓
        Async Processing (non-blocking)
                ↓
    Business Logic Execution
                ↓
        Database Updates
                ↓
    Workflow Triggers
```

### 6.2 Slack Webhooks

**Location:** `/app/api/integrations/slack/webhooks/listener/route.ts`

**Purpose:** Receive real-time events from Slack workspaces

**Supported Events:**
- `message` - New messages in channels or DMs
- `app_mention` - Bot mentions in channels
- Channel events (join, leave)
- Reaction events

**Security Implementation:**
```typescript
function verifySlackSignature(request: Request, body: string): boolean {
    const signature = request.headers.get('x-slack-signature');
    const timestamp = request.headers.get('x-slack-request-timestamp');
    
    // 1. Check timestamp (prevent replay attacks)
    const fiveMinutesAgo = Math.floor(Date.now() / 1000) - (60 * 5);
    if (parseInt(timestamp, 10) < fiveMinutesAgo) {
        return false;
    }
    
    // 2. Generate HMAC-SHA256 signature
    const base = `v0:${timestamp}:${body}`;
    const hmac = crypto.createHmac('sha256', SLACK_SIGNING_SECRET);
    hmac.update(base);
    const expectedSignature = `v0=${hmac.digest('hex')}`;
    
    // 3. Timing-safe comparison
    return crypto.timingSafeEqual(
        Buffer.from(signature),
        Buffer.from(expectedSignature)
    );
}
```

**Workflow:**
```
Slack Event → POST /api/integrations/slack/webhooks/listener
                ↓
        Verify Signature (HMAC-SHA256)
                ↓
        [Valid?] → No → Return 401
                ↓ Yes
        Return 200 OK
                ↓
    processSlackEventAsync() [Non-blocking]
                ↓
        Route Message Based on Type
                ↓
    ├─→ Channel Message → routeMessage()
    │       ↓
    │   Check for Keywords (urgent, help, etc.)
    │       ↓
    │   Trigger Workflows
    │       ↓
    │   Post Response (chat.postMessage)
    │
    ├─→ Direct Message → routeMessage()
    │       ↓
    │   Check for Commands
    │       ↓
    │   Send DM Response
    │
    └─→ Other Events → Log & Handle
```

**Key Features:**
- Keyword-based message routing
- Automatic bot responses
- Integration with bot token service
- Thread support for replies

### 6.3 Shopify Webhooks

**Location:** `/app/api/integrations/shopify/webhooks/listener/route.ts`

**Purpose:** Receive e-commerce events from Shopify stores

**Supported Topics:**
- `orders/create` - New order placed
- `orders/updated` - Order status changed
- `products/create` - New product added
- `products/update` - Product modified
- `inventory_levels/update` - Stock level changed
- `customers/create` - New customer registered

**Security Implementation:**
```typescript
// File: /lib/webhooks/security/shopify/security.ts
export function verifyShopifyWebhook(request: Request, rawBody: string): boolean {
    const hmacHeader = request.headers.get('x-shopify-hmac-sha256');
    
    // Generate expected hash
    const generatedHash = crypto
        .createHmac('sha256', SHOPIFY_API_SECRET)
        .update(rawBody)
        .digest('base64');
    
    // Timing-safe comparison
    return crypto.timingSafeEqual(
        Buffer.from(hmacHeader, 'base64'),
        Buffer.from(generatedHash, 'base64')
    );
}
```

**Workflow:**
```
Shopify Event → POST /api/integrations/shopify/webhooks/listener
                    ↓
        Read Headers (x-shopify-topic, x-shopify-shop-domain)
                    ↓
        Verify HMAC-SHA256 Signature
                    ↓
        [Valid?] → No → Return 401
                    ↓ Yes
        Return 200 OK (Critical: Immediate response)
                    ↓
    processShopifyWebhookAsync() [Non-blocking]
                    ↓
        Route by Topic
                    ↓
    ├─→ orders/create
    │       ↓
    │   Extract Order Data
    │       ↓
    │   Trigger Welcome Workflow
    │       ↓
    │   Update CRM/Slack
    │
    ├─→ products/update
    │       ↓
    │   Check Price/Description Changes
    │       ↓
    │   Reindex in Search Engine
    │       ↓
    │   AI Classification
    │
    ├─→ inventory_levels/update
    │       ↓
    │   Check Stock Levels
    │       ↓
    │   [Stock < 5?] → Trigger Low Stock Alert
    │
    └─→ Other Topics → Log & Process
```

**Headers:**
- `x-shopify-topic`: Event type (e.g., "orders/create")
- `x-shopify-shop-domain`: Store domain
- `x-shopify-hmac-sha256`: Signature for verification
- `x-shopify-webhook-id`: Unique event ID

### 6.4 Gmail Webhooks

**Location:** `/app/api/integrations/gmail/webhooks/listener/route.ts`

**Purpose:** Receive push notifications for Gmail inbox changes via Google Cloud Pub/Sub

**Architecture:**
```
Gmail Watch API → Google Cloud Pub/Sub → Webhook Listener
                                               ↓
                                    Process New Emails
```

**Security Implementation:**
- Uses Google Cloud Pub/Sub authentication
- Base64-encoded message data
- No additional signature verification (handled by Pub/Sub)

**Workflow:**
```
Gmail Change → Pub/Sub Push → POST /api/integrations/gmail/webhooks/listener
                                        ↓
                            Decode Base64 Message
                                        ↓
                            Extract emailAddress & historyId
                                        ↓
                            Return 200 OK (immediately)
                                        ↓
                    processGmailWebhookAsync() [Non-blocking]
                                        ↓
                        Fetch User Context (userId, tokens)
                                        ↓
                        Get Access Token (with refresh)
                                        ↓
                    Call Gmail API: history.list()
                                        ↓
                        For Each New Message:
                                        ↓
                        Fetch Message Details
                                        ↓
                AI Classification (classifyEmailValue)
                                        ↓
        [High Value?] → Process            [Low Value?] → Filter
                ↓                                   ↓
    Dispatch Workflows:                        End
    - Finance (FACTURACION)
    - CRM (VENTAS_ALTO_VALOR)
    - Alerts
                ↓
        Update Database (proactive_alerts)
                ↓
        Update history_id
```

**Processor Location:** `/lib/webhooks/gmail/webhook-processor.ts`

**Key Functions:**
- `processGmailWebhookAsync()`: Main async processor
- `processSingleMessage()`: Handles individual email classification
- `classifyEmailValue()`: AI-powered email classification

**Email Classifications:**
- `FACTURACION` - Invoices and payments
- `VENTAS_ALTO_VALOR` - High-value sales opportunities
- `BANAL` - Newsletter and low-priority emails (filtered)
- `SPAM` - Spam emails (filtered)
- `MISC` - General emails

### 6.5 Outlook Webhooks

**Location:** `/app/api/integrations/outlook/webhooks/listener/route.ts`

**Purpose:** Receive change notifications from Microsoft Graph API

**Supported Resources:**
- `/me/messages` - Email messages
- `/me/events` - Calendar events
- `/me/todo/lists` - Tasks and to-do items

**Validation Request Handling:**
```typescript
// Microsoft Graph requires endpoint validation before subscription
export async function POST(request: Request) {
    const requestUrl = new URL(request.url);
    
    // Handle validation request
    if (requestUrl.searchParams.has('validationToken')) {
        const validationToken = requestUrl.searchParams.get('validationToken');
        return new NextResponse(validationToken, {
            status: 200,
            headers: { 'Content-Type': 'text/plain' }
        });
    }
    
    // Handle actual notifications...
}
```

**Workflow:**
```
Outlook Change → POST /api/integrations/outlook/webhooks/listener
                            ↓
                [Validation Request?]
                    ↓ Yes              ↓ No
        Return validationToken    Parse Notification Body
                                            ↓
                                    Return 202 Accepted
                                            ↓
                        processNotificationsAsync() [Non-blocking]
                                            ↓
                            Extract resourcePath & clientState
                                            ↓
                        Get userId from clientState
                                            ↓
                        Fetch Access Token
                                            ↓
                            Route by Resource Type
                                            ↓
        ├─→ Messages (Emails)
        │       ↓
        │   Fetch Email Details
        │       ↓
        │   AI Classification (classifyEmailValue)
        │       ↓
        │   [High Value?] → Process Workflows
        │       ↓
        │   Store Proactive Alerts
        │
        ├─→ Events (Calendar)
        │       ↓
        │   [changeType = created] → New Event Alert
        │       ↓
        │   [changeType = updated] → Schedule Conflict Check
        │       ↓
        │   Trigger Preparation Cards
        │
        └─→ Tasks (To-Do)
                ↓
            Check Task Status
                ↓
            [Completed?] → Trigger Follow-up Workflow
```

**Security:**
- Uses Microsoft Graph OAuth 2.0 tokens
- `clientState` parameter for user identification
- Token refresh handled by `getAccessTokenForService()`

### 6.6 Meta/Facebook Webhooks

**Location:** `/app/api/integrations/meta/webhooks/route.ts`

**Purpose:** Receive events from Facebook pages, Instagram, and Messenger

**Supported Events:**
- `messages` - New messages/DMs
- `feed` - Page posts and comments
- `messaging_postbacks` - Button interactions
- Page events (likes, follows)

**Verification Challenge:**
```typescript
export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    
    const mode = searchParams.get('hub.mode');
    const token = searchParams.get('hub.verify_token');
    const challenge = searchParams.get('hub.challenge');
    
    if (mode === 'subscribe' && token === FACEBOOK_VERIFY_TOKEN) {
        // Return challenge to verify endpoint
        return new NextResponse(challenge, {
            status: 200,
            headers: { 'Content-Type': 'text/plain' }
        });
    }
    
    return NextResponse.json({ message: 'Verification failed' }, { status: 403 });
}
```

**Security Implementation:**
```typescript
function verifySignature(request: Request, body: Buffer): boolean {
    const signature = request.headers.get('x-hub-signature-256');
    const [algorithm, hash] = signature.split('=');
    
    if (algorithm !== 'sha256') return false;
    
    const hmac = crypto.createHmac('sha256', FACEBOOK_APP_SECRET);
    hmac.update(body);
    const expectedHash = hmac.digest('hex');
    
    return expectedHash === hash;
}
```

**Workflow:**
```
Meta Event → POST /app/api/integrations/meta/webhooks
                    ↓
        [GET Request?] → Verification Challenge
                    ↓ No (POST)
        Read Raw Body (ArrayBuffer)
                    ↓
        Verify X-Hub-Signature-256
                    ↓
        [Valid?] → No → Return 401
                    ↓ Yes
        Return 200 OK
                    ↓
    processFacebookWebhookAsync() [Non-blocking]
                    ↓
        Extract entry & eventType
                    ↓
        Route by Event Type
                    ↓
    ├─→ messages
    │       ↓
    │   Extract Message Content
    │       ↓
    │   Trigger Chatbot Response
    │       ↓
    │   Store in Database
    │
    └─→ feed
            ↓
        Process Post/Comment
            ↓
        Engagement Analysis
```

### 6.7 Webhook Subscription Management

**Gmail Watch Setup:**
- **Endpoint:** `/api/integrations/gmail/webhooks/watch/route.ts`
- Creates watch request with Google Cloud Pub/Sub topic
- Renewal required every 7 days

**Outlook Subscription:**
- **Endpoint:** `/api/integrations/outlook/webhooks/subscribe/route.ts`
- Creates Microsoft Graph subscription
- Renewal required based on expiration

**Shopify Subscription:**
- **Endpoint:** `/api/integrations/shopify/webhooks/subscribe/route.ts`
- Registers webhook topics via Shopify Admin API
- Persistent until manually deleted

---

## 7. Integration Architecture

### 7.1 OAuth 2.0 Flow

**Token Service Location:** `/lib/oauth/tokenService.ts`

**Supported Services:**
- Gmail (Google OAuth)
- Outlook (Microsoft OAuth)
- Slack (Slack OAuth)
- Shopify (OAuth with custom app)

**Token Storage:**
```typescript
// Stored in Supabase (encrypted)
interface OAuthToken {
    user_id: string;
    service: 'gmail' | 'outlook' | 'slack' | 'shopify';
    access_token: string;
    refresh_token: string;
    expires_at: number;
    scope: string;
}
```

**Automatic Token Refresh:**
```typescript
async function getAccessTokenForService(
    userId: string,
    service: string
): Promise<{ accessToken: string | null; error: string | null }> {
    // 1. Fetch token from database
    const token = await fetchToken(userId, service);
    
    // 2. Check if expired
    if (isExpired(token)) {
        // 3. Refresh token
        const newToken = await refreshToken(token);
        
        // 4. Update database
        await updateToken(userId, service, newToken);
        
        return { accessToken: newToken.access_token, error: null };
    }
    
    return { accessToken: token.access_token, error: null };
}
```

### 7.2 Integration Status Monitoring

**Hook Location:** `/hooks/useIntegrationStatus.ts`

**Real-time Status Checking:**
- Polls integration endpoints
- Checks token validity
- Monitors webhook subscriptions
- Displays connection status in UI

---

## 8. Knowledge Base (Brain) System

### 8.1 Architecture

**Core Components:**
- **Ingestion:** Document processing and chunking
- **Embedding:** Vector generation using OpenAI embeddings
- **Storage:** PostgreSQL with pgvector extension
- **Retrieval:** Semantic search with similarity scoring

**Location:** `/lib/brain/`

### 8.2 Document Processing

**Supported Formats:**
- Text (.txt)
- PDF (.pdf)
- Word (.docx, .doc)
- Excel (.xlsx, .xls)
- Images (OCR via Tesseract.js)

**Processing Pipeline:**
```
Document Upload → Format Detection → Content Extraction
                                            ↓
                                    Text Chunking
                                            ↓
                                Embedding Generation (OpenAI)
                                            ↓
                            Store in PostgreSQL with pgvector
                                            ↓
                                Index for Fast Retrieval
```

### 8.3 Semantic Search

**Function:** `getBrainContext()`

**Location:** `/lib/brain/getBrainContext.ts`

**Process:**
```typescript
async function getBrainContext({
    userId,
    query,
    assistantId,
    topK = 5
}): Promise<string> {
    // 1. Generate query embedding
    const queryEmbedding = await generateEmbedding(query);
    
    // 2. Perform vector similarity search
    const chunks = await supabase.rpc('match_documents', {
        query_embedding: queryEmbedding,
        match_threshold: 0.7,
        match_count: topK,
        user_id: userId
    });
    
    // 3. Format context for AI
    const context = chunks
        .map(chunk => `[${chunk.type}] ${chunk.content}`)
        .join('\n\n');
    
    return context;
}
```

**Database Schema:**
```sql
CREATE TABLE brain_documents (
    document_id UUID PRIMARY KEY,
    user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    embedding vector(1536), -- OpenAI ada-002 dimension
    type TEXT,
    category TEXT,
    source TEXT,
    estimated_tokens INTEGER,
    metadata JSONB,
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX ON brain_documents 
USING ivfflat (embedding vector_cosine_ops)
WITH (lists = 100);
```

### 8.4 Context Integration

**AI Assistant Integration:**
```typescript
// In /api/sofia/route.ts
const intent = await detectSofiaIntent(prompt);

if (intent === 'context_question') {
    const brainContext = await getBrainContext({
        userId,
        query: prompt,
        assistantId: 'sofia',
        topK: 5
    });
    
    systemPrompt = `${baseSystemPrompt}\n\n${brainContext}`;
}
```

---

## 9. Authentication & Authorization

### 9.1 Clerk Integration

**Location:** Various `@clerk/nextjs` imports

**Features:**
- Email/password authentication
- Social login (Google, GitHub)
- Session management
- User profile management
- Multi-factor authentication (MFA)

**Middleware Protection:**
```typescript
// Protected routes
export default clerkMiddleware((auth, req) => {
    if (!auth().userId) {
        return redirectToSignIn();
    }
});
```

### 9.2 User Context

**Context Provider:** `/context/`

**Available Contexts:**
- `DarkModeContext` - Theme preferences
- `LanguageContext` - Internationalization

### 9.3 API Route Protection

**Pattern:**
```typescript
import { auth } from '@clerk/nextjs';

export async function POST(req: Request) {
    const { userId } = auth();
    
    if (!userId) {
        return NextResponse.json(
            { error: 'Unauthorized' },
            { status: 401 }
        );
    }
    
    // Proceed with authenticated request
}
```

---

## 10. Database Architecture

### 10.1 Supabase Configuration

**Client Location:** `/lib/supabase/`

**Services Used:**
- PostgreSQL database
- pgvector for embeddings
- Row Level Security (RLS)
- Realtime subscriptions

### 10.2 Key Tables

**Users & Authentication:**
- Managed by Clerk (external)

**Chat Sessions:**
```sql
CREATE TABLE chat_sessions (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL,
    assistant_name TEXT NOT NULL,
    summary TEXT,
    is_pinned BOOLEAN DEFAULT false,
    messages JSONB,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);
```

**Brain Documents:**
```sql
CREATE TABLE brain_documents (
    document_id UUID PRIMARY KEY,
    user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    embedding vector(1536),
    type TEXT,
    category TEXT,
    source TEXT,
    estimated_tokens INTEGER,
    metadata JSONB,
    created_at TIMESTAMP DEFAULT NOW()
);
```

**OAuth Tokens:**
```sql
CREATE TABLE oauth_tokens (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL,
    service TEXT NOT NULL,
    access_token TEXT NOT NULL,
    refresh_token TEXT,
    expires_at BIGINT,
    scope TEXT,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    UNIQUE(user_id, service)
);
```

**Webhook Subscriptions:**
```sql
CREATE TABLE gmail_watch_channels (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL,
    email_address TEXT NOT NULL,
    history_id TEXT,
    expiration BIGINT,
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE outlook_subscriptions (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL,
    subscription_id TEXT NOT NULL,
    resource_path TEXT NOT NULL,
    client_state TEXT NOT NULL,
    expiration_date TIMESTAMP,
    created_at TIMESTAMP DEFAULT NOW()
);
```

**Proactive Alerts:**
```sql
CREATE TABLE proactive_alerts (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL,
    summary TEXT,
    email_id TEXT,
    classification TEXT,
    keywords TEXT,
    created_at TIMESTAMP DEFAULT NOW()
);
```

---

## 11. Code Structure

### 11.1 Directory Organization

```
storelyAI/
├── app/                          # Next.js App Router
│   ├── api/                      # API Routes
│   │   ├── assistant-settings/   # Assistant configuration
│   │   ├── brain/                # Knowledge base API
│   │   ├── brain-access/         # Brain access control
│   │   ├── brain-processor/      # Document processing
│   │   ├── chat-sessions/        # Session management
│   │   ├── ciro/                 # Ciro assistant API
│   │   ├── echo/                 # Echo assistant API
│   │   ├── sofia/                # Sofia assistant API
│   │   ├── mara/                 # Mara assistant API
│   │   ├── tariq/                # Tariq assistant API
│   │   ├── thalia/               # Thalia assistant API
│   │   ├── drop/                 # Drop assistant API
│   │   ├── integrations/         # Integration endpoints
│   │   │   ├── gmail/
│   │   │   │   └── webhooks/
│   │   │   │       ├── listener/     # Gmail webhook handler
│   │   │   │       └── watch/        # Gmail watch setup
│   │   │   ├── outlook/
│   │   │   │   └── webhooks/
│   │   │   │       ├── listener/     # Outlook webhook handler
│   │   │   │       └── subscribe/    # Outlook subscription
│   │   │   ├── slack/
│   │   │   │   └── webhooks/
│   │   │   │       └── listener/     # Slack webhook handler
│   │   │   ├── shopify/
│   │   │   │   └── webhooks/
│   │   │   │       ├── listener/     # Shopify webhook handler
│   │   │   │       └── subscribe/    # Shopify subscription
│   │   │   └── meta/
│   │   │       └── webhooks/         # Meta webhook handler
│   │   ├── summarize/            # Text summarization
│   │   └── create-checkout-session/  # Stripe checkout
│   ├── dashboard/                # Dashboard pages
│   │   ├── sofia/                # Sofia interface
│   │   ├── ciro/                 # Ciro interface
│   │   ├── echo/                 # Echo interface
│   │   ├── mara/                 # Mara interface
│   │   ├── tariq/                # Tariq interface
│   │   ├── thalia/               # Thalia interface
│   │   ├── drop/                 # Drop interface
│   │   ├── analytics/            # Analytics dashboard
│   │   ├── integraciones/        # Integrations management
│   │   ├── settings/             # User settings
│   │   └── protools/             # Pro tools
│   ├── landing/                  # Landing page
│   ├── legal/                    # Legal pages (terms, privacy)
│   └── sign-in/, sign-up/        # Auth pages
├── components/                    # React components
│   ├── dashboard/
│   │   ├── chat/                 # Chat components
│   │   │   ├── ChatSofia.tsx
│   │   │   ├── ChatCiro.tsx
│   │   │   ├── ChatEcho.tsx
│   │   │   ├── ChatMara.tsx
│   │   │   ├── ChatTariq.tsx
│   │   │   └── ChatThalia.tsx
│   │   ├── sidebar/              # Sidebar components
│   │   ├── barchat/              # Chat input bars
│   │   ├── modals/               # Modal dialogs
│   │   │   └── ActionModalManager.tsx
│   │   ├── MarkdownMessage.tsx   # Markdown renderer
│   │   ├── MessageActions.tsx    # Message action buttons
│   │   └── FidgetSpinner.tsx     # Loading spinner
│   └── landing/                  # Landing page components
├── lib/                          # Library code
│   ├── ai/                       # AI logic
│   │   ├── clients/              # AI client implementations
│   │   │   ├── askSofia.ts
│   │   │   ├── askCiro.ts
│   │   │   └── ...
│   │   ├── intent/               # Intent detection
│   │   │   ├── sofia.ts
│   │   │   └── ...
│   │   ├── tools/                # AI function tools
│   │   │   ├── availableTools.ts
│   │   │   └── selectRelevantTools.ts
│   │   ├── utils/                # AI utilities
│   │   │   └── summary.ts
│   │   └── types.ts              # AI type definitions
│   ├── brain/                    # Knowledge base
│   │   ├── getBrainContext.ts    # Context retrieval
│   │   └── ...
│   ├── oauth/                    # OAuth implementation
│   │   └── tokenService.ts       # Token management
│   ├── webhooks/                 # Webhook utilities
│   │   ├── gmail/
│   │   │   └── webhook-processor.ts
│   │   └── security/             # Security verification
│   │       ├── slack/
│   │       │   └── security.ts
│   │       └── shopify/
│   │           └── security.ts
│   ├── outlook/                  # Outlook utilities
│   │   └── classifyEmailValue.ts
│   ├── shopify/                  # Shopify utilities
│   │   └── shopifyGqlClient.ts
│   ├── supabase/                 # Supabase client
│   ├── db/                       # Database utilities
│   │   └── client.ts
│   └── token-db.ts               # Token database
├── hooks/                        # Custom React hooks
│   ├── useIntegrationStatus.ts
│   ├── useKnowledgeStats.ts
│   ├── useMessageRefs.ts
│   └── useWindowWidth.tsx
├── context/                      # React contexts
│   ├── DarkModeContext.tsx
│   └── LanguageContext.tsx
├── styles/                       # CSS modules and styles
├── types/                        # TypeScript type definitions
├── utils/                        # Utility functions
├── public/                       # Static assets
│   ├── avatars/                  # Assistant avatars
│   ├── icons/                    # Icons
│   ├── images/                   # Images
│   ├── logos/                    # Logos
│   └── locales/                  # i18n translation files
└── scripts/                      # Build and deployment scripts
    └── index-tools.ts            # Tool indexing script
```

### 11.2 Key File Patterns

**API Routes:**
- `route.ts` - Next.js API route handler
- Exports: `GET`, `POST`, `PUT`, `DELETE`, `PATCH`

**Component Files:**
- `[ComponentName].tsx` - React component
- Co-located styles in `/styles/[ComponentName].module.css`

**Library Files:**
- `[feature]/[function].ts` - Utility functions
- `[feature]/types.ts` - Type definitions
- `[feature]/client.ts` - Client instances

---

## 12. API Endpoints

### 12.1 AI Assistant Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/sofia` | POST | Sofia assistant chat |
| `/api/ciro` | POST | Ciro assistant chat |
| `/api/echo` | POST | Echo assistant chat |
| `/api/mara` | POST | Mara assistant chat |
| `/api/tariq` | POST | Tariq assistant chat |
| `/api/thalia` | POST | Thalia assistant chat |
| `/api/drop` | POST | Drop assistant chat |
| `/api/[assistant]-summary` | POST | Generate chat summary |

**Request Body:**
```typescript
{
    prompt: string;
    userId: string;
    history: ChatMessage[];
    files?: AttachedFile[];
    isModalConfirmation?: boolean;
    isModalCancelled?: boolean;
    confirmedAction?: any;
}
```

**Response:**
- Streaming SSE (Server-Sent Events)
- Content-Type: `text/event-stream`
- Format: `data: [text chunk]\n\n`

### 12.2 Brain/Knowledge Base Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/brain` | POST | Add document to brain |
| `/api/brain` | GET | Query brain context |
| `/api/brain-access` | GET | Check brain access |
| `/api/brain-processor` | POST | Process uploaded document |

### 12.3 Integration Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/integrations/gmail/webhooks/listener` | POST | Gmail webhook receiver |
| `/api/integrations/gmail/webhooks/watch` | POST | Setup Gmail watch |
| `/api/integrations/outlook/webhooks/listener` | POST, GET | Outlook webhook receiver |
| `/api/integrations/outlook/webhooks/subscribe` | POST | Setup Outlook subscription |
| `/api/integrations/slack/webhooks/listener` | POST | Slack webhook receiver |
| `/api/integrations/shopify/webhooks/listener` | POST | Shopify webhook receiver |
| `/api/integrations/shopify/webhooks/subscribe` | POST | Setup Shopify webhook |
| `/api/integrations/meta/webhooks` | GET, POST | Meta webhook handler |

### 12.4 Chat Session Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/chat-sessions` | GET | List user sessions |
| `/api/chat-sessions` | POST | Create new session |
| `/api/chat-sessions/[id]` | GET | Get session details |
| `/api/chat-sessions/[id]` | PUT | Update session |
| `/api/chat-sessions/[id]` | DELETE | Delete session |

### 12.5 Payment Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/create-checkout-session` | POST | Create Stripe checkout |

---

## 13. Security Implementation

### 13.1 Webhook Security

**Critical Security Measures:**

1. **Signature Verification:**
   - HMAC-SHA256 for Shopify, Slack, Meta
   - Timing-safe comparison to prevent timing attacks
   - Timestamp validation to prevent replay attacks

2. **Token Protection:**
   - Encrypted storage in database
   - Automatic token refresh
   - Secure token transmission (HTTPS only)

3. **Request Validation:**
   - Origin verification
   - Content-Type checking
   - Body size limits

4. **Error Handling:**
   - Return 200 OK even on internal errors (for webhooks)
   - Log errors without exposing sensitive data
   - Graceful degradation

### 13.2 Environment Variables

**Required Variables:**
```env
# Clerk Authentication
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=

# OpenAI
OPENAI_API_KEY=

# Supabase
NEXT_PUBLIC_SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=

# Stripe
STRIPE_SECRET_KEY=
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=

# Slack
SLACK_SIGNING_SECRET=
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=

# Shopify
SHOPIFY_API_SECRET=
SHOPIFY_API_KEY=

# Gmail/Google
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

# Outlook/Microsoft
MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=

# Meta/Facebook
FACEBOOK_APP_SECRET=
FACEBOOK_WEBHOOK_VERIFY_TOKEN=

# Redis
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=
```

### 13.3 Data Protection

**Encryption:**
- OAuth tokens encrypted at rest
- Sensitive data in transit via HTTPS
- Environment variables never committed to repository

**Access Control:**
- Row Level Security (RLS) in Supabase
- User-specific data isolation
- API route authentication checks

---

## 14. Workflow Diagrams

### 14.1 AI Chat Flow

```
User Input → Frontend (ChatComponent)
                    ↓
            Validation & File Processing
                    ↓
        POST /api/[assistant]
                    ↓
        ┌───────────────────────┐
        │ Assistant Route       │
        │ 1. Auth Check         │
        │ 2. Intent Detection   │
        │ 3. Context Retrieval  │
        │ 4. Tool Selection     │
        └───────────────────────┘
                    ↓
        ┌───────────────────────┐
        │ OpenAI API Call       │
        │ - Streaming Response  │
        │ - Function Calling    │
        └───────────────────────┘
                    ↓
        SSE Stream → Frontend
                    ↓
        Display in Chat UI
                    ↓
        [Tool Call?]
            ↓ Yes              ↓ No
    Execute Tool           Display Message
            ↓                      ↓
    Action Modal           Save to Session
            ↓                      ↓
    [Confirmed?]              End
        ↓ Yes  ↓ No
    Execute  Cancel
        ↓       ↓
    Result  End
        ↓
    Display Result
        ↓
    Save to Session
        ↓
    End
```

### 14.2 Webhook Processing Flow

```
External Service → Webhook Endpoint
                        ↓
            ┌───────────────────────┐
            │ Security Validation   │
            │ - Signature Check     │
            │ - Timestamp Check     │
            │ - Token Verification  │
            └───────────────────────┘
                        ↓
            [Valid?] → No → Return 401
                ↓ Yes
            Return 200/202 OK (Immediate)
                        ↓
            ┌───────────────────────┐
            │ Async Processing      │
            │ (Non-blocking)        │
            └───────────────────────┘
                        ↓
            Parse Event Data
                        ↓
            Route by Event Type
                        ↓
        ┌───────────────────────────┐
        │ Business Logic            │
        │ - Fetch User Context      │
        │ - Get Access Tokens       │
        │ - AI Classification       │
        │ - Workflow Dispatch       │
        └───────────────────────────┘
                        ↓
        ┌───────────────────────────┐
        │ Actions                   │
        │ - Database Updates        │
        │ - API Calls               │
        │ - Notifications           │
        │ - Alerts                  │
        └───────────────────────────┘
                        ↓
            End (Logged)
```

### 14.3 Brain Context Retrieval Flow

```
AI Assistant Query
        ↓
Detect Intent → [Needs Context?]
                    ↓ Yes              ↓ No
            getBrainContext()     Continue without context
                    ↓
        Generate Query Embedding
                    ↓
        Vector Similarity Search (pgvector)
                    ↓
        Filter by Threshold (0.7)
                    ↓
        Rank by Similarity
                    ↓
        Return Top K Chunks
                    ↓
        Format Context String
                    ↓
        Append to System Prompt
                    ↓
        Send to OpenAI with Context
                    ↓
        Return Enhanced Response
```

### 14.4 OAuth Token Refresh Flow

```
API Call Requires Token
        ↓
getAccessTokenForService(userId, service)
        ↓
Fetch Token from Database
        ↓
[Token Expired?]
    ↓ No               ↓ Yes
Return Token    Refresh Token Flow
                        ↓
            POST to OAuth Provider
            (refresh_token grant)
                        ↓
            Receive New Access Token
                        ↓
            Update Database
                        ↓
            Return New Token
                        ↓
Use Token for API Call
```

---

## 15. Deployment & DevOps

### 15.1 Build & Development

**Development:**
```bash
npm run dev --turbo    # Start dev server with Turbo
```

**Production Build:**
```bash
npm run build          # Build Next.js app
npm run start          # Start production server
```

**Linting:**
```bash
npm run lint           # Run ESLint
```

### 15.2 Environment Setup

**Required Services:**
1. **Supabase Project** - Database & vector storage
2. **Clerk Account** - Authentication
3. **OpenAI API Key** - AI capabilities
4. **Stripe Account** - Payments
5. **Redis (Upstash)** - Caching & job queue
6. **Google Cloud Project** - Gmail integration
7. **Microsoft Azure App** - Outlook integration
8. **Slack App** - Slack integration
9. **Shopify App** - E-commerce integration
10. **Meta Developer App** - Facebook/Instagram integration

### 15.3 Database Migrations

**Initial Setup:**
```sql
-- Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- Create tables (see section 10.2)
-- Apply indexes
-- Set up RLS policies
```

### 15.4 Webhook Endpoint Configuration

**URLs to Configure:**

| Service | Endpoint URL | Method |
|---------|--------------|--------|
| Gmail | `https://[domain]/api/integrations/gmail/webhooks/listener` | POST |
| Outlook | `https://[domain]/api/integrations/outlook/webhooks/listener` | POST |
| Slack | `https://[domain]/api/integrations/slack/webhooks/listener` | POST |
| Shopify | `https://[domain]/api/integrations/shopify/webhooks/listener` | POST |
| Meta | `https://[domain]/api/integrations/meta/webhooks` | GET, POST |

---

## 16. Future Enhancements

### 16.1 Planned Features
- [ ] Advanced analytics dashboard
- [ ] Custom AI model fine-tuning
- [ ] Multi-workspace support
- [ ] Advanced workflow automation builder
- [ ] Mobile app (React Native)
- [ ] Voice input/output capabilities
- [ ] Real-time collaboration
- [ ] Advanced document versioning

### 16.2 Integration Roadmap
- [ ] Notion integration
- [ ] Asana/Trello task management
- [ ] Zoom meeting integration
- [ ] Twitter/X integration
- [ ] LinkedIn integration
- [ ] Salesforce CRM
- [ ] HubSpot integration

---

## 17. Troubleshooting

### 17.1 Common Issues

**Webhook Not Receiving Events:**
1. Verify endpoint URL is publicly accessible
2. Check signature/secret configuration
3. Verify SSL certificate is valid
4. Check service-specific webhook status

**Token Refresh Failing:**
1. Verify OAuth credentials
2. Check token expiration settings
3. Ensure refresh token is not revoked
4. Verify scopes are still granted

**AI Assistant Not Responding:**
1. Check OpenAI API key
2. Verify sufficient API credits
3. Check request rate limits
4. Review error logs for specific issues

**Vector Search Not Working:**
1. Verify pgvector extension is installed
2. Check embedding dimension matches (1536 for ada-002)
3. Ensure indexes are created
4. Verify embeddings are generated correctly

---

## 18. Glossary

| Term | Definition |
|------|------------|
| **Assistant** | AI agent specialized for specific tasks (Sofia, Ciro, etc.) |
| **Brain** | Knowledge base system for storing and retrieving context |
| **Webhook** | HTTP callback for real-time event notifications |
| **Embedding** | Vector representation of text for semantic search |
| **SSE** | Server-Sent Events for streaming responses |
| **OAuth** | Open standard for access delegation |
| **HMAC** | Hash-based Message Authentication Code |
| **pgvector** | PostgreSQL extension for vector operations |
| **Intent Detection** | AI-powered classification of user queries |
| **Tool Calling** | Function execution by AI assistants |
| **Context Window** | Amount of text AI can process in one request |
| **Async Processing** | Non-blocking execution of time-consuming tasks |

---

## 19. References

### 19.1 External Documentation
- [Next.js Documentation](https://nextjs.org/docs)
- [OpenAI API Reference](https://platform.openai.com/docs/api-reference)
- [Clerk Documentation](https://clerk.com/docs)
- [Supabase Documentation](https://supabase.com/docs)
- [Stripe API Docs](https://stripe.com/docs/api)
- [Slack API](https://api.slack.com/)
- [Shopify API](https://shopify.dev/docs/api)
- [Microsoft Graph API](https://docs.microsoft.com/en-us/graph/)
- [Gmail API](https://developers.google.com/gmail/api)
- [Meta for Developers](https://developers.facebook.com/)

### 19.2 Internal Documentation
- `/README.md` - Project setup instructions
- `/lib/ai/types.ts` - TypeScript type definitions
- Component-level JSDoc comments

---

## 20. Appendix

### 20.1 Code Examples

#### Example: Creating a New AI Assistant

```typescript
// 1. Create API route: /app/api/newassistant/route.ts
import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs';
import { askNewAssistant } from '@/lib/ai/clients/askNewAssistant';

export async function POST(req: Request) {
    const { userId } = auth();
    if (!userId) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { prompt, history } = await req.json();
    
    const response = await askNewAssistant(prompt, history, userId);
    
    return new Response(response, {
        headers: { 'Content-Type': 'text/event-stream' }
    });
}

// 2. Create AI client: /lib/ai/clients/askNewAssistant.ts
export async function askNewAssistant(
    prompt: string,
    history: ChatMessage[],
    userId: string
) {
    const stream = await openai.chat.completions.create({
        model: 'gpt-4',
        messages: [
            { role: 'system', content: 'You are NewAssistant...' },
            ...history,
            { role: 'user', content: prompt }
        ],
        stream: true
    });
    
    return streamToResponse(stream);
}

// 3. Create UI component: /app/dashboard/newassistant/page.tsx
export default function NewAssistantPage() {
    // Use existing chat component pattern
    return <ChatNewAssistant {...props} />;
}
```

#### Example: Adding a New Webhook Integration

```typescript
// 1. Create webhook listener: /app/api/integrations/newservice/webhooks/listener/route.ts
export async function POST(request: Request) {
    const body = await request.text();
    
    // Verify signature
    if (!verifySignature(request, body)) {
        return new NextResponse('Invalid signature', { status: 401 });
    }
    
    // Return 200 immediately
    const data = JSON.parse(body);
    processWebhookAsync(data);
    
    return new NextResponse(null, { status: 200 });
}

function processWebhookAsync(data: any) {
    // Handle event without blocking
    console.log('Processing:', data);
    // ... business logic
}

// 2. Create security verification: /lib/webhooks/security/newservice/security.ts
export function verifySignature(request: Request, body: string): boolean {
    const signature = request.headers.get('x-signature');
    const secret = process.env.NEWSERVICE_SECRET;
    
    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(body);
    const expected = hmac.digest('hex');
    
    return crypto.timingSafeEqual(
        Buffer.from(signature),
        Buffer.from(expected)
    );
}
```

---

## Document Version History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | Oct 16, 2025 | Development Team | Initial SRS creation |

---

**End of Document**
