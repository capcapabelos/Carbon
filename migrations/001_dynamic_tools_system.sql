-- ============================================================================
-- MIGRATION: Dynamic Tools System
-- Version: 1.0.0
-- Description: Creates tables for dynamic tool definitions and user integrations
-- ============================================================================

-- Enable necessary extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- ENUM TYPES
-- ============================================================================

-- Handler types for tools
CREATE TYPE tool_handler_type AS ENUM (
  'http',
  'workflow', 
  'code',
  'database',
  'mcp',
  'internal'
);

-- Tool execution status
CREATE TYPE tool_execution_status AS ENUM (
  'pending',
  'running',
  'success',
  'error',
  'timeout'
);

-- ============================================================================
-- TABLE: tool_definitions
-- Stores all available tool definitions (master catalog)
-- ============================================================================

CREATE TABLE IF NOT EXISTS tool_definitions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  
  -- Identity
  name VARCHAR(64) NOT NULL,
  display_name VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  
  -- Classification
  category VARCHAR(100) NOT NULL, -- e.g., 'action:shopify', 'query:notion'
  handler_type tool_handler_type NOT NULL,
  
  -- Schema & Configuration (JSON)
  parameters_schema JSONB NOT NULL DEFAULT '{"type": "object", "properties": {}}',
  handler_config JSONB NOT NULL DEFAULT '{}',
  
  -- Status
  is_active BOOLEAN NOT NULL DEFAULT true,
  version VARCHAR(20) NOT NULL DEFAULT '1.0.0',
  
  -- Metadata
  metadata JSONB,
  
  -- Timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  
  -- Constraints
  CONSTRAINT tool_name_unique UNIQUE (name, version),
  CONSTRAINT valid_tool_name CHECK (name ~ '^[a-zA-Z][a-zA-Z0-9_-]{0,63}$'),
  CONSTRAINT valid_category CHECK (category ~ '^[a-z]+:[a-z]+$')
);

-- Indexes for tool_definitions
CREATE INDEX idx_tool_definitions_category ON tool_definitions(category);
CREATE INDEX idx_tool_definitions_handler_type ON tool_definitions(handler_type);
CREATE INDEX idx_tool_definitions_is_active ON tool_definitions(is_active);
CREATE INDEX idx_tool_definitions_name ON tool_definitions(name);

-- ============================================================================
-- TABLE: user_integrations
-- Links users to tools with their credentials
-- ============================================================================

CREATE TABLE IF NOT EXISTS user_integrations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  
  -- Relations
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tool_id UUID NOT NULL REFERENCES tool_definitions(id) ON DELETE CASCADE,
  
  -- Credentials (encrypted at application level)
  -- In production, use vault or separate secrets management
  credentials JSONB NOT NULL DEFAULT '{}',
  
  -- Status
  is_active BOOLEAN NOT NULL DEFAULT true,
  
  -- User-specific settings for this tool
  settings JSONB,
  
  -- Usage tracking
  last_used_at TIMESTAMPTZ,
  usage_count INTEGER NOT NULL DEFAULT 0,
  
  -- Timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  
  -- Constraints
  CONSTRAINT user_tool_unique UNIQUE (user_id, tool_id)
);

-- Indexes for user_integrations
CREATE INDEX idx_user_integrations_user_id ON user_integrations(user_id);
CREATE INDEX idx_user_integrations_tool_id ON user_integrations(tool_id);
CREATE INDEX idx_user_integrations_is_active ON user_integrations(is_active);
CREATE INDEX idx_user_integrations_user_active ON user_integrations(user_id, is_active);

-- ============================================================================
-- TABLE: tool_execution_logs
-- Audit trail for tool executions
-- ============================================================================

CREATE TABLE IF NOT EXISTS tool_execution_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  
  -- Relations
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tool_id UUID NOT NULL REFERENCES tool_definitions(id) ON DELETE CASCADE,
  workflow_id UUID REFERENCES proposed_workflows(id) ON DELETE SET NULL,
  
  -- Execution data
  input_params JSONB NOT NULL DEFAULT '{}',
  output_result JSONB,
  
  -- Status
  status tool_execution_status NOT NULL DEFAULT 'pending',
  error_message TEXT,
  
  -- Performance
  execution_time_ms INTEGER,
  tokens_used INTEGER,
  
  -- Context
  context JSONB, -- Additional context (signal IDs, etc.)
  
  -- Timestamp
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for tool_execution_logs
CREATE INDEX idx_tool_execution_logs_user_id ON tool_execution_logs(user_id);
CREATE INDEX idx_tool_execution_logs_tool_id ON tool_execution_logs(tool_id);
CREATE INDEX idx_tool_execution_logs_workflow_id ON tool_execution_logs(workflow_id);
CREATE INDEX idx_tool_execution_logs_status ON tool_execution_logs(status);
CREATE INDEX idx_tool_execution_logs_created_at ON tool_execution_logs(created_at DESC);

-- Partial index for recent errors (for monitoring)
CREATE INDEX idx_tool_execution_logs_recent_errors 
  ON tool_execution_logs(created_at DESC) 
  WHERE status = 'error';

-- ============================================================================
-- TABLE: tool_categories
-- Optional: Normalized category management
-- ============================================================================

CREATE TABLE IF NOT EXISTS tool_categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  
  -- Identity
  code VARCHAR(100) PRIMARY KEY, -- e.g., 'action:shopify'
  display_name VARCHAR(255) NOT NULL,
  description TEXT,
  icon VARCHAR(50), -- Icon name or emoji
  
  -- Hierarchy
  parent_code VARCHAR(100) REFERENCES tool_categories(code),
  
  -- Status
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  
  -- Timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- FUNCTIONS
-- ============================================================================

-- Function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Function to increment usage count
CREATE OR REPLACE FUNCTION increment_tool_usage(p_user_id UUID, p_tool_id UUID)
RETURNS VOID AS $$
BEGIN
  UPDATE user_integrations
  SET 
    usage_count = usage_count + 1,
    last_used_at = NOW()
  WHERE user_id = p_user_id AND tool_id = p_tool_id;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- TRIGGERS
-- ============================================================================

-- Auto-update updated_at for tool_definitions
CREATE TRIGGER trigger_tool_definitions_updated_at
  BEFORE UPDATE ON tool_definitions
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Auto-update updated_at for user_integrations
CREATE TRIGGER trigger_user_integrations_updated_at
  BEFORE UPDATE ON user_integrations
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================================

-- Enable RLS
ALTER TABLE tool_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE tool_execution_logs ENABLE ROW LEVEL SECURITY;

-- Policies for tool_definitions (read-only for all authenticated users)
CREATE POLICY "tool_definitions_select_policy" ON tool_definitions
  FOR SELECT
  TO authenticated
  USING (is_active = true);

-- Policies for user_integrations (users can only see/modify their own)
CREATE POLICY "user_integrations_select_policy" ON user_integrations
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "user_integrations_insert_policy" ON user_integrations
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "user_integrations_update_policy" ON user_integrations
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "user_integrations_delete_policy" ON user_integrations
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- Policies for tool_execution_logs (users can only see their own)
CREATE POLICY "tool_execution_logs_select_policy" ON tool_execution_logs
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "tool_execution_logs_insert_policy" ON tool_execution_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

-- ============================================================================
-- SEED DATA: Sample Tool Definitions
-- ============================================================================

-- Shopify Tools
INSERT INTO tool_definitions (name, display_name, description, category, handler_type, parameters_schema, handler_config) VALUES
(
  'createShopifyProduct',
  'Create Shopify Product',
  'Creates a new product in your Shopify store. Use this when you need to add new products to inventory.',
  'action:shopify',
  'http',
  '{
    "type": "object",
    "properties": {
      "name": {"type": "string", "description": "Product name (e.g., ''Cotton T-Shirt'')"},
      "price": {"type": "number", "description": "Sale price (e.g., 25.99)"},
      "description": {"type": "string", "description": "Detailed product description"}
    },
    "required": ["name", "price", "description"]
  }',
  '{
    "http": {
      "method": "POST",
      "baseUrl": "https://{{shop}}.myshopify.com",
      "endpoint": "/admin/api/2024-01/products.json",
      "authType": "bearer"
    }
  }'
),
(
  'getShopifySalesSummary',
  'Get Shopify Sales Summary',
  'Retrieves sales summary including revenue, orders, and average order value for a specified time period.',
  'query:shopify',
  'http',
  '{
    "type": "object",
    "properties": {
      "period": {
        "type": "string",
        "description": "Time period for summary",
        "enum": ["today", "yesterday", "last_7_days", "this_month", "last_month", "this_year"]
      }
    },
    "required": ["period"]
  }',
  '{
    "http": {
      "method": "GET",
      "baseUrl": "https://{{shop}}.myshopify.com",
      "endpoint": "/admin/api/2024-01/orders.json",
      "authType": "bearer"
    }
  }'
),
(
  'getShopifyOrders',
  'Get Shopify Orders',
  'Retrieves list of orders. Can filter by status: open, closed, cancelled, unfulfilled, fulfilled.',
  'query:shopify',
  'http',
  '{
    "type": "object",
    "properties": {
      "status": {
        "type": "string",
        "description": "Order status filter",
        "enum": ["any", "open", "closed", "cancelled", "unfulfilled", "fulfilled"]
      },
      "limit": {
        "type": "integer",
        "description": "Maximum orders to return",
        "default": 5
      }
    },
    "required": []
  }',
  '{
    "http": {
      "method": "GET",
      "baseUrl": "https://{{shop}}.myshopify.com",
      "endpoint": "/admin/api/2024-01/orders.json",
      "authType": "bearer"
    }
  }'
);

-- Slack Tools
INSERT INTO tool_definitions (name, display_name, description, category, handler_type, parameters_schema, handler_config) VALUES
(
  'sendSlackMessage',
  'Send Slack Message',
  'Sends a message to a Slack channel or user. Use this to notify team members or post updates.',
  'action:slack',
  'http',
  '{
    "type": "object",
    "properties": {
      "channel": {"type": "string", "description": "Channel ID or name (e.g., #general or C1234567890)"},
      "message": {"type": "string", "description": "Message text to send"},
      "thread_ts": {"type": "string", "description": "Thread timestamp to reply to (optional)"}
    },
    "required": ["channel", "message"]
  }',
  '{
    "http": {
      "method": "POST",
      "baseUrl": "https://slack.com",
      "endpoint": "/api/chat.postMessage",
      "authType": "bearer"
    }
  }'
);

-- Notion Tools
INSERT INTO tool_definitions (name, display_name, description, category, handler_type, parameters_schema, handler_config) VALUES
(
  'createNotionPage',
  'Create Notion Page',
  'Creates a new page in a Notion database or as a child of another page.',
  'action:notion',
  'http',
  '{
    "type": "object",
    "properties": {
      "parent_id": {"type": "string", "description": "Parent page or database ID"},
      "title": {"type": "string", "description": "Page title"},
      "content": {"type": "string", "description": "Page content in markdown format"}
    },
    "required": ["parent_id", "title"]
  }',
  '{
    "http": {
      "method": "POST",
      "baseUrl": "https://api.notion.com",
      "endpoint": "/v1/pages",
      "authType": "bearer",
      "headers": {"Notion-Version": "2022-06-28"}
    }
  }'
),
(
  'queryNotionDatabase',
  'Query Notion Database',
  'Queries a Notion database with optional filters and sorting.',
  'query:notion',
  'http',
  '{
    "type": "object",
    "properties": {
      "database_id": {"type": "string", "description": "Notion database ID"},
      "filter": {"type": "object", "description": "Filter object (optional)"},
      "sorts": {"type": "array", "description": "Sort array (optional)"},
      "page_size": {"type": "integer", "description": "Number of results", "default": 10}
    },
    "required": ["database_id"]
  }',
  '{
    "http": {
      "method": "POST",
      "baseUrl": "https://api.notion.com",
      "endpoint": "/v1/databases/{database_id}/query",
      "authType": "bearer",
      "headers": {"Notion-Version": "2022-06-28"}
    }
  }'
);

-- Google Calendar Tool
INSERT INTO tool_definitions (name, display_name, description, category, handler_type, parameters_schema, handler_config) VALUES
(
  'createCalendarEvent',
  'Create Calendar Event',
  'Creates a new event in Google Calendar.',
  'action:calendar',
  'http',
  '{
    "type": "object",
    "properties": {
      "summary": {"type": "string", "description": "Event title"},
      "description": {"type": "string", "description": "Event description"},
      "start_time": {"type": "string", "description": "Start time in ISO 8601 format"},
      "end_time": {"type": "string", "description": "End time in ISO 8601 format"},
      "attendees": {"type": "array", "items": {"type": "string"}, "description": "List of attendee emails"}
    },
    "required": ["summary", "start_time", "end_time"]
  }',
  '{
    "http": {
      "method": "POST",
      "baseUrl": "https://www.googleapis.com",
      "endpoint": "/calendar/v3/calendars/primary/events",
      "authType": "oauth2"
    }
  }'
);

-- Email Tool
INSERT INTO tool_definitions (name, display_name, description, category, handler_type, parameters_schema, handler_config) VALUES
(
  'sendEmail',
  'Send Email',
  'Sends an email using the configured email provider.',
  'action:email',
  'http',
  '{
    "type": "object",
    "properties": {
      "to": {"type": "string", "description": "Recipient email address"},
      "subject": {"type": "string", "description": "Email subject line"},
      "body": {"type": "string", "description": "Email body (HTML or plain text)"},
      "cc": {"type": "string", "description": "CC recipients (comma-separated)"},
      "bcc": {"type": "string", "description": "BCC recipients (comma-separated)"}
    },
    "required": ["to", "subject", "body"]
  }',
  '{
    "http": {
      "method": "POST",
      "baseUrl": "{{email_provider_url}}",
      "endpoint": "/send",
      "authType": "api_key"
    }
  }'
);

-- ============================================================================
-- VIEWS
-- ============================================================================

-- View: Active tools with usage stats
CREATE OR REPLACE VIEW v_tools_with_stats AS
SELECT 
  td.id,
  td.name,
  td.display_name,
  td.description,
  td.category,
  td.handler_type,
  td.is_active,
  COUNT(DISTINCT ui.user_id) as connected_users,
  COALESCE(SUM(ui.usage_count), 0) as total_usage,
  MAX(ui.last_used_at) as last_used_at
FROM tool_definitions td
LEFT JOIN user_integrations ui ON td.id = ui.tool_id AND ui.is_active = true
GROUP BY td.id;

-- View: User's available tools
CREATE OR REPLACE VIEW v_user_tools AS
SELECT 
  ui.user_id,
  td.id as tool_id,
  td.name,
  td.display_name,
  td.description,
  td.category,
  td.handler_type,
  td.parameters_schema,
  td.handler_config,
  ui.settings as user_settings,
  ui.usage_count,
  ui.last_used_at
FROM user_integrations ui
JOIN tool_definitions td ON ui.tool_id = td.id
WHERE ui.is_active = true AND td.is_active = true;

-- ============================================================================
-- COMMENTS
-- ============================================================================

COMMENT ON TABLE tool_definitions IS 'Master catalog of all available tools in the system';
COMMENT ON TABLE user_integrations IS 'Links users to tools with their credentials and settings';
COMMENT ON TABLE tool_execution_logs IS 'Audit trail for all tool executions';
COMMENT ON COLUMN tool_definitions.parameters_schema IS 'JSON Schema defining the tool input parameters';
COMMENT ON COLUMN tool_definitions.handler_config IS 'Configuration for the tool handler (HTTP, workflow, etc.)';
COMMENT ON COLUMN user_integrations.credentials IS 'Encrypted credentials for the integration';