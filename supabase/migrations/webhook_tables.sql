-- Supabase Migration: Webhook Processing Tables
-- This migration creates tables needed for Shopify and Slack webhook processing
-- Run in Supabase SQL Editor or via migration tool

-- =============================================
-- SHOPIFY TABLES
-- =============================================

-- Shopify GDPR Requests
CREATE TABLE IF NOT EXISTS shopify_gdpr_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL CHECK (type IN ('data_request', 'customer_redact', 'shop_redact')),
  shop_domain TEXT NOT NULL,
  customer_id TEXT,
  customer_email TEXT,
  request_data JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX idx_shopify_gdpr_shop_domain ON shopify_gdpr_requests(shop_domain);
CREATE INDEX idx_shopify_gdpr_status ON shopify_gdpr_requests(status);
CREATE INDEX idx_shopify_gdpr_created_at ON shopify_gdpr_requests(created_at DESC);

-- Shopify Shops
CREATE TABLE IF NOT EXISTS shopify_shops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_domain TEXT UNIQUE NOT NULL,
  shop_name TEXT,
  email TEXT,
  shop_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX idx_shopify_shops_domain ON shopify_shops(shop_domain);

-- Shopify Orders
CREATE TABLE IF NOT EXISTS shopify_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_domain TEXT NOT NULL,
  order_id TEXT NOT NULL,
  order_number TEXT,
  customer_id TEXT,
  total_price NUMERIC,
  currency TEXT,
  financial_status TEXT,
  fulfillment_status TEXT,
  order_data JSONB NOT NULL,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(shop_domain, order_id)
);

CREATE INDEX idx_shopify_orders_shop ON shopify_orders(shop_domain);
CREATE INDEX idx_shopify_orders_customer ON shopify_orders(customer_id);
CREATE INDEX idx_shopify_orders_created ON shopify_orders(created_at DESC);

-- Shopify Products
CREATE TABLE IF NOT EXISTS shopify_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_domain TEXT NOT NULL,
  product_id TEXT NOT NULL,
  title TEXT,
  vendor TEXT,
  product_type TEXT,
  handle TEXT,
  status TEXT,
  product_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(shop_domain, product_id)
);

CREATE INDEX idx_shopify_products_shop ON shopify_products(shop_domain);
CREATE INDEX idx_shopify_products_status ON shopify_products(status);

-- Shopify Customers
CREATE TABLE IF NOT EXISTS shopify_customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_domain TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  email TEXT,
  first_name TEXT,
  last_name TEXT,
  orders_count INTEGER DEFAULT 0,
  total_spent NUMERIC,
  customer_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(shop_domain, customer_id)
);

CREATE INDEX idx_shopify_customers_shop ON shopify_customers(shop_domain);
CREATE INDEX idx_shopify_customers_email ON shopify_customers(email);

-- =============================================
-- SLACK TABLES
-- =============================================

-- Slack Messages
CREATE TABLE IF NOT EXISTS slack_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  message_ts TEXT NOT NULL,
  text TEXT,
  message_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(team_id, channel_id, message_ts)
);

CREATE INDEX idx_slack_messages_team ON slack_messages(team_id);
CREATE INDEX idx_slack_messages_channel ON slack_messages(channel_id);
CREATE INDEX idx_slack_messages_user ON slack_messages(user_id);
CREATE INDEX idx_slack_messages_created ON slack_messages(created_at DESC);

-- Slack Mentions
CREATE TABLE IF NOT EXISTS slack_mentions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  message_ts TEXT NOT NULL,
  text TEXT,
  event_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(team_id, channel_id, message_ts)
);

CREATE INDEX idx_slack_mentions_team ON slack_mentions(team_id);
CREATE INDEX idx_slack_mentions_channel ON slack_mentions(channel_id);

-- Slack Reactions
CREATE TABLE IF NOT EXISTS slack_reactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_ts TEXT NOT NULL,
  user_id TEXT NOT NULL,
  reaction TEXT NOT NULL,
  action TEXT CHECK (action IN ('added', 'removed')),
  event_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(team_id, channel_id, message_ts, user_id, reaction)
);

CREATE INDEX idx_slack_reactions_team ON slack_reactions(team_id);
CREATE INDEX idx_slack_reactions_message ON slack_reactions(channel_id, message_ts);

-- Slack Channels
CREATE TABLE IF NOT EXISTS slack_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  channel_name TEXT,
  is_channel BOOLEAN DEFAULT true,
  is_private BOOLEAN DEFAULT false,
  channel_data JSONB,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  UNIQUE(team_id, channel_id)
);

CREATE INDEX idx_slack_channels_team ON slack_channels(team_id);
CREATE INDEX idx_slack_channels_name ON slack_channels(channel_name);

-- Slack Channel Members
CREATE TABLE IF NOT EXISTS slack_channel_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  is_member BOOLEAN DEFAULT true,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at TIMESTAMPTZ,
  UNIQUE(team_id, channel_id, user_id)
);

CREATE INDEX idx_slack_channel_members_team ON slack_channel_members(team_id);
CREATE INDEX idx_slack_channel_members_channel ON slack_channel_members(channel_id);

-- Slack Files
CREATE TABLE IF NOT EXISTS slack_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  channel_id TEXT,
  event_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(team_id, file_id)
);

CREATE INDEX idx_slack_files_team ON slack_files(team_id);
CREATE INDEX idx_slack_files_user ON slack_files(user_id);

-- Slack Users
CREATE TABLE IF NOT EXISTS slack_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT,
  real_name TEXT,
  email TEXT,
  user_data JSONB,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(team_id, user_id)
);

CREATE INDEX idx_slack_users_team ON slack_users(team_id);
CREATE INDEX idx_slack_users_email ON slack_users(email);

-- =============================================
-- FUNCTIONS AND TRIGGERS
-- =============================================

-- Function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply updated_at trigger to all tables
CREATE TRIGGER update_shopify_gdpr_requests_updated_at
  BEFORE UPDATE ON shopify_gdpr_requests
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_shopify_shops_updated_at
  BEFORE UPDATE ON shopify_shops
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_shopify_orders_updated_at
  BEFORE UPDATE ON shopify_orders
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_shopify_products_updated_at
  BEFORE UPDATE ON shopify_products
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_shopify_customers_updated_at
  BEFORE UPDATE ON shopify_customers
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_slack_messages_updated_at
  BEFORE UPDATE ON slack_messages
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_slack_mentions_updated_at
  BEFORE UPDATE ON slack_mentions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_slack_channels_updated_at
  BEFORE UPDATE ON slack_channels
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_slack_users_updated_at
  BEFORE UPDATE ON slack_users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- =============================================
-- ROW LEVEL SECURITY (Optional - uncomment if needed)
-- =============================================

-- Enable RLS on all tables
-- ALTER TABLE shopify_gdpr_requests ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE shopify_shops ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE shopify_orders ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE shopify_products ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE shopify_customers ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE slack_messages ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE slack_mentions ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE slack_reactions ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE slack_channels ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE slack_channel_members ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE slack_files ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE slack_users ENABLE ROW LEVEL SECURITY;

-- =============================================
-- GRANTS (Adjust based on your setup)
-- =============================================

-- Grant access to service role (used by workers)
-- Replace 'service_role' with your actual service role name if different

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- =============================================
-- COMMENTS
-- =============================================

COMMENT ON TABLE shopify_gdpr_requests IS 'GDPR data requests, redactions for Shopify';
COMMENT ON TABLE shopify_orders IS 'Shopify orders synced via webhooks';
COMMENT ON TABLE shopify_products IS 'Shopify products synced via webhooks';
COMMENT ON TABLE shopify_customers IS 'Shopify customers synced via webhooks';
COMMENT ON TABLE slack_messages IS 'Slack messages captured from events';
COMMENT ON TABLE slack_mentions IS 'Slack bot mentions';
COMMENT ON TABLE slack_reactions IS 'Slack message reactions';
COMMENT ON TABLE slack_channels IS 'Slack channels the bot has access to';
COMMENT ON TABLE slack_users IS 'Slack workspace users';
