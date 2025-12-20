<<<<<<< HEAD
-- Supabase Migration: Webhook Processing Tables
-- This migration creates tables needed for all webhook integrations
-- Includes: Shopify, Slack, Gmail, Outlook, and Meta (Facebook/Instagram)
-- Run in Supabase SQL Editor or via migration tool
=======

>>>>>>> origin/main

-- =============================================
-- GMAIL TABLES
-- =============================================

<<<<<<< HEAD
-- Shopify GDPR Requests
CREATE TABLE IF NOT EXISTS gdpr_requests (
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

CREATE INDEX idx_shopify_gdpr_shop_domain ON gdpr_requests(shop_domain);
CREATE INDEX idx_shopify_gdpr_status ON gdpr_requests(status);
CREATE INDEX idx_shopify_gdpr_created_at ON gdpr_requests(created_at DESC);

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
  deleted_at TIMESTAMPTZ,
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
=======
-- Gmail Messages
CREATE TABLE IF NOT EXISTS gmail_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
>>>>>>> origin/main
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  thread_id TEXT,
  history_id TEXT,
  label_ids TEXT[],
  snippet TEXT,
  from_email TEXT,
  to_emails TEXT[],
  subject TEXT,
  body_text TEXT,
  body_html TEXT,
  received_at TIMESTAMPTZ,
  message_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, message_id)
);

CREATE INDEX idx_gmail_messages_user ON gmail_messages(user_id);
CREATE INDEX idx_gmail_messages_thread ON gmail_messages(thread_id);
CREATE INDEX idx_gmail_messages_from ON gmail_messages(from_email);
CREATE INDEX idx_gmail_messages_received ON gmail_messages(received_at DESC);
CREATE INDEX idx_gmail_messages_subject ON gmail_messages USING gin(to_tsvector('english', subject));

-- Gmail Threads
CREATE TABLE IF NOT EXISTS gmail_threads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  snippet TEXT,
  message_count INTEGER DEFAULT 1,
  thread_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, thread_id)
);

CREATE INDEX idx_gmail_threads_user ON gmail_threads(user_id);

-- Gmail Labels
CREATE TABLE IF NOT EXISTS gmail_labels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  label_id TEXT NOT NULL,
  label_name TEXT,
  label_type TEXT,
  label_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, label_id)
);

CREATE INDEX idx_gmail_labels_user ON gmail_labels(user_id);
CREATE INDEX idx_gmail_labels_name ON gmail_labels(label_name);

-- Gmail Attachments
CREATE TABLE IF NOT EXISTS gmail_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  attachment_id TEXT NOT NULL,
  filename TEXT,
  mime_type TEXT,
  size_bytes INTEGER,
  attachment_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, message_id, attachment_id)
);

CREATE INDEX idx_gmail_attachments_user ON gmail_attachments(user_id);
CREATE INDEX idx_gmail_attachments_message ON gmail_attachments(message_id);

-- Gmail Watch Channels
CREATE TABLE IF NOT EXISTS gmail_watch_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  email_address TEXT,
  history_id TEXT NOT NULL,
  expiration TIMESTAMPTZ,
  topic_name TEXT,
  last_updated TIMESTAMPTZ,
  watch_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id)
);

CREATE INDEX idx_gmail_watch_user ON gmail_watch_channels(user_id);
CREATE INDEX idx_gmail_watch_email ON gmail_watch_channels(email_address);
CREATE INDEX idx_gmail_watch_expiration ON gmail_watch_channels(expiration);

-- =============================================
-- OUTLOOK TABLES
-- =============================================

-- Outlook Messages
CREATE TABLE IF NOT EXISTS outlook_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  conversation_id TEXT,
  subject TEXT,
  from_email TEXT,
  to_emails TEXT[],
  cc_emails TEXT[],
  body_preview TEXT,
  body_content TEXT,
  has_attachments BOOLEAN DEFAULT false,
  importance TEXT,
  is_read BOOLEAN DEFAULT false,
  received_at TIMESTAMPTZ,
  message_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, message_id)
);

CREATE INDEX idx_outlook_messages_user ON outlook_messages(user_id);
CREATE INDEX idx_outlook_messages_conversation ON outlook_messages(conversation_id);
CREATE INDEX idx_outlook_messages_from ON outlook_messages(from_email);
CREATE INDEX idx_outlook_messages_received ON outlook_messages(received_at DESC);
CREATE INDEX idx_outlook_messages_subject ON outlook_messages USING gin(to_tsvector('english', subject));

-- Outlook Folders
CREATE TABLE IF NOT EXISTS outlook_folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  folder_name TEXT,
  parent_folder_id TEXT,
  child_folder_count INTEGER DEFAULT 0,
  unread_item_count INTEGER DEFAULT 0,
  total_item_count INTEGER DEFAULT 0,
  folder_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, folder_id)
);

CREATE INDEX idx_outlook_folders_user ON outlook_folders(user_id);
CREATE INDEX idx_outlook_folders_parent ON outlook_folders(parent_folder_id);

-- Outlook Attachments
CREATE TABLE IF NOT EXISTS outlook_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  attachment_id TEXT NOT NULL,
  filename TEXT,
  content_type TEXT,
  size_bytes INTEGER,
  is_inline BOOLEAN DEFAULT false,
  attachment_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, message_id, attachment_id)
);

CREATE INDEX idx_outlook_attachments_user ON outlook_attachments(user_id);
CREATE INDEX idx_outlook_attachments_message ON outlook_attachments(message_id);

-- Outlook Calendar Events
CREATE TABLE IF NOT EXISTS outlook_calendar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  subject TEXT,
  organizer_email TEXT,
  attendees TEXT[],
  start_time TIMESTAMPTZ,
  end_time TIMESTAMPTZ,
  location TEXT,
  is_all_day BOOLEAN DEFAULT false,
  is_cancelled BOOLEAN DEFAULT false,
  event_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, event_id)
);

CREATE INDEX idx_outlook_events_user ON outlook_calendar_events(user_id);
CREATE INDEX idx_outlook_events_start ON outlook_calendar_events(start_time);
CREATE INDEX idx_outlook_events_organizer ON outlook_calendar_events(organizer_email);

-- Outlook Processed Emails
CREATE TABLE IF NOT EXISTS outlook_processed_emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  subject TEXT,
  from_email TEXT,
  classification TEXT[],
  keywords TEXT[],
  processed_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, message_id)
);

CREATE INDEX idx_outlook_processed_user ON outlook_processed_emails(user_id);
CREATE INDEX idx_outlook_processed_message ON outlook_processed_emails(message_id);
CREATE INDEX idx_outlook_processed_at ON outlook_processed_emails(processed_at DESC);

-- Outlook Subscriptions
CREATE TABLE IF NOT EXISTS outlook_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  resource TEXT NOT NULL,
  change_type TEXT NOT NULL,
  notification_url TEXT,
  expiration_datetime TIMESTAMPTZ,
  client_state TEXT,
  subscription_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, subscription_id)
);

CREATE INDEX idx_outlook_subscriptions_user ON outlook_subscriptions(user_id);
CREATE INDEX idx_outlook_subscriptions_expiration ON outlook_subscriptions(expiration_datetime);

-- =============================================
-- META (FACEBOOK/INSTAGRAM) TABLES
-- =============================================

-- Meta Pages
CREATE TABLE IF NOT EXISTS meta_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT UNIQUE NOT NULL,
  page_name TEXT,
  page_category TEXT,
  access_token TEXT,
  page_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_meta_pages_name ON meta_pages(page_name);

-- Meta Posts
CREATE TABLE IF NOT EXISTS meta_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  message TEXT,
  story TEXT,
  post_type TEXT,
  permalink_url TEXT,
  created_time TIMESTAMPTZ,
  post_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, post_id)
);

CREATE INDEX idx_meta_posts_page ON meta_posts(page_id);
CREATE INDEX idx_meta_posts_created ON meta_posts(created_time DESC);
CREATE INDEX idx_meta_posts_type ON meta_posts(post_type);

-- Meta Comments
CREATE TABLE IF NOT EXISTS meta_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  parent_comment_id TEXT,
  from_id TEXT,
  from_name TEXT,
  message TEXT,
  created_time TIMESTAMPTZ,
  comment_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, comment_id)
);

CREATE INDEX idx_meta_comments_page ON meta_comments(page_id);
CREATE INDEX idx_meta_comments_post ON meta_comments(post_id);
CREATE INDEX idx_meta_comments_parent ON meta_comments(parent_comment_id);
CREATE INDEX idx_meta_comments_created ON meta_comments(created_time DESC);

-- Meta Reactions
CREATE TABLE IF NOT EXISTS meta_reactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  post_id TEXT,
  comment_id TEXT,
  reaction_type TEXT NOT NULL,
  from_id TEXT,
  from_name TEXT,
  reaction_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, post_id, comment_id, from_id)
);

CREATE INDEX idx_meta_reactions_page ON meta_reactions(page_id);
CREATE INDEX idx_meta_reactions_post ON meta_reactions(post_id);
CREATE INDEX idx_meta_reactions_type ON meta_reactions(reaction_type);

-- Meta Messages (Messenger)
CREATE TABLE IF NOT EXISTS meta_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  sender_id TEXT,
  recipient_id TEXT,
  message_text TEXT,
  message_type TEXT,
  timestamp_ms BIGINT,
  message_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, message_id)
);

CREATE INDEX idx_meta_messages_page ON meta_messages(page_id);
CREATE INDEX idx_meta_messages_sender ON meta_messages(sender_id);
CREATE INDEX idx_meta_messages_timestamp ON meta_messages(timestamp_ms DESC);

-- Instagram Media (when connected via Meta)
CREATE TABLE IF NOT EXISTS meta_instagram_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  media_id TEXT NOT NULL,
  media_type TEXT,
  caption TEXT,
  media_url TEXT,
  permalink TEXT,
  thumbnail_url TEXT,
  timestamp TIMESTAMPTZ,
  like_count INTEGER DEFAULT 0,
  comments_count INTEGER DEFAULT 0,
  media_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, media_id)
);

CREATE INDEX idx_meta_instagram_page ON meta_instagram_media(page_id);
CREATE INDEX idx_meta_instagram_type ON meta_instagram_media(media_type);
CREATE INDEX idx_meta_instagram_timestamp ON meta_instagram_media(timestamp DESC);

-- Instagram Comments
CREATE TABLE IF NOT EXISTS meta_instagram_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  media_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  from_username TEXT,
  text TEXT,
  timestamp TIMESTAMPTZ,
  comment_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
<<<<<<< HEAD
  removed_at TIMESTAMPTZ,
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
=======
>>>>>>> origin/main
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, comment_id)
);

CREATE INDEX idx_meta_ig_comments_page ON meta_instagram_comments(page_id);
CREATE INDEX idx_meta_ig_comments_media ON meta_instagram_comments(media_id);
CREATE INDEX idx_meta_ig_comments_timestamp ON meta_instagram_comments(timestamp DESC);

-- Meta Feed Events
CREATE TABLE IF NOT EXISTS meta_feed_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  post_id TEXT,
  verb TEXT NOT NULL,
  item TEXT,
  data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_meta_feed_events_page ON meta_feed_events(page_id);
CREATE INDEX idx_meta_feed_events_post ON meta_feed_events(post_id);
CREATE INDEX idx_meta_feed_events_verb ON meta_feed_events(verb);
CREATE INDEX idx_meta_feed_events_created ON meta_feed_events(created_at DESC);

-- Meta Comment Events
CREATE TABLE IF NOT EXISTS meta_comment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  post_id TEXT,
  verb TEXT NOT NULL,
  message TEXT,
  from_id TEXT,
  from_name TEXT,
  data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_meta_comment_events_page ON meta_comment_events(page_id);
CREATE INDEX idx_meta_comment_events_comment ON meta_comment_events(comment_id);
CREATE INDEX idx_meta_comment_events_post ON meta_comment_events(post_id);
CREATE INDEX idx_meta_comment_events_verb ON meta_comment_events(verb);
CREATE INDEX idx_meta_comment_events_created ON meta_comment_events(created_at DESC);

-- Meta Webhook Events (for tracking all webhook events)
CREATE TABLE IF NOT EXISTS meta_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT,
  event_type TEXT NOT NULL,
  object_type TEXT NOT NULL,
  changed_fields TEXT[],
  event_data JSONB NOT NULL,
  processed BOOLEAN DEFAULT false,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_meta_webhook_events_page ON meta_webhook_events(page_id);
CREATE INDEX idx_meta_webhook_events_type ON meta_webhook_events(event_type);
CREATE INDEX idx_meta_webhook_events_processed ON meta_webhook_events(processed);
CREATE INDEX idx_meta_webhook_events_created ON meta_webhook_events(created_at DESC);

-- =============================================
-- GMAIL TABLES
-- =============================================

-- Gmail Messages
CREATE TABLE IF NOT EXISTS gmail_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  thread_id TEXT,
  history_id TEXT,
  label_ids TEXT[],
  snippet TEXT,
  from_email TEXT,
  to_emails TEXT[],
  subject TEXT,
  body_text TEXT,
  body_html TEXT,
  received_at TIMESTAMPTZ,
  message_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, message_id)
);

CREATE INDEX idx_gmail_messages_user ON gmail_messages(user_id);
CREATE INDEX idx_gmail_messages_thread ON gmail_messages(thread_id);
CREATE INDEX idx_gmail_messages_from ON gmail_messages(from_email);
CREATE INDEX idx_gmail_messages_received ON gmail_messages(received_at DESC);
CREATE INDEX idx_gmail_messages_subject ON gmail_messages USING gin(to_tsvector('english', subject));

-- Gmail Threads
CREATE TABLE IF NOT EXISTS gmail_threads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  snippet TEXT,
  message_count INTEGER DEFAULT 1,
  thread_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, thread_id)
);

CREATE INDEX idx_gmail_threads_user ON gmail_threads(user_id);

-- Gmail Labels
CREATE TABLE IF NOT EXISTS gmail_labels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  label_id TEXT NOT NULL,
  label_name TEXT,
  label_type TEXT,
  label_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, label_id)
);

CREATE INDEX idx_gmail_labels_user ON gmail_labels(user_id);
CREATE INDEX idx_gmail_labels_name ON gmail_labels(label_name);

-- Gmail Attachments
CREATE TABLE IF NOT EXISTS gmail_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  attachment_id TEXT NOT NULL,
  filename TEXT,
  mime_type TEXT,
  size_bytes INTEGER,
  attachment_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, message_id, attachment_id)
);

CREATE INDEX idx_gmail_attachments_user ON gmail_attachments(user_id);
CREATE INDEX idx_gmail_attachments_message ON gmail_attachments(message_id);

-- Gmail Watch Channels
CREATE TABLE IF NOT EXISTS gmail_watch_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  email_address TEXT,
  history_id TEXT NOT NULL,
  expiration TIMESTAMPTZ,
  topic_name TEXT,
  last_updated TIMESTAMPTZ,
  watch_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id)
);

CREATE INDEX idx_gmail_watch_user ON gmail_watch_channels(user_id);
CREATE INDEX idx_gmail_watch_email ON gmail_watch_channels(email_address);
CREATE INDEX idx_gmail_watch_expiration ON gmail_watch_channels(expiration);

-- =============================================
-- OUTLOOK TABLES
-- =============================================

-- Outlook Messages
CREATE TABLE IF NOT EXISTS outlook_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  conversation_id TEXT,
  subject TEXT,
  from_email TEXT,
  to_emails TEXT[],
  cc_emails TEXT[],
  body_preview TEXT,
  body_content TEXT,
  has_attachments BOOLEAN DEFAULT false,
  importance TEXT,
  is_read BOOLEAN DEFAULT false,
  received_at TIMESTAMPTZ,
  message_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, message_id)
);

CREATE INDEX idx_outlook_messages_user ON outlook_messages(user_id);
CREATE INDEX idx_outlook_messages_conversation ON outlook_messages(conversation_id);
CREATE INDEX idx_outlook_messages_from ON outlook_messages(from_email);
CREATE INDEX idx_outlook_messages_received ON outlook_messages(received_at DESC);
CREATE INDEX idx_outlook_messages_subject ON outlook_messages USING gin(to_tsvector('english', subject));

-- Outlook Folders
CREATE TABLE IF NOT EXISTS outlook_folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  folder_name TEXT,
  parent_folder_id TEXT,
  child_folder_count INTEGER DEFAULT 0,
  unread_item_count INTEGER DEFAULT 0,
  total_item_count INTEGER DEFAULT 0,
  folder_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, folder_id)
);

CREATE INDEX idx_outlook_folders_user ON outlook_folders(user_id);
CREATE INDEX idx_outlook_folders_parent ON outlook_folders(parent_folder_id);

-- Outlook Attachments
CREATE TABLE IF NOT EXISTS outlook_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  attachment_id TEXT NOT NULL,
  filename TEXT,
  content_type TEXT,
  size_bytes INTEGER,
  is_inline BOOLEAN DEFAULT false,
  attachment_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, message_id, attachment_id)
);

CREATE INDEX idx_outlook_attachments_user ON outlook_attachments(user_id);
CREATE INDEX idx_outlook_attachments_message ON outlook_attachments(message_id);

-- Outlook Calendar Events
CREATE TABLE IF NOT EXISTS outlook_calendar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  subject TEXT,
  organizer_email TEXT,
  attendees TEXT[],
  start_time TIMESTAMPTZ,
  end_time TIMESTAMPTZ,
  location TEXT,
  is_all_day BOOLEAN DEFAULT false,
  is_cancelled BOOLEAN DEFAULT false,
  event_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, event_id)
);

CREATE INDEX idx_outlook_events_user ON outlook_calendar_events(user_id);
CREATE INDEX idx_outlook_events_start ON outlook_calendar_events(start_time);
CREATE INDEX idx_outlook_events_organizer ON outlook_calendar_events(organizer_email);

-- Outlook Processed Emails
CREATE TABLE IF NOT EXISTS outlook_processed_emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  subject TEXT,
  from_email TEXT,
  classification TEXT[],
  keywords TEXT[],
  processed_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, message_id)
);

CREATE INDEX idx_outlook_processed_user ON outlook_processed_emails(user_id);
CREATE INDEX idx_outlook_processed_message ON outlook_processed_emails(message_id);
CREATE INDEX idx_outlook_processed_at ON outlook_processed_emails(processed_at DESC);

-- Outlook Subscriptions
CREATE TABLE IF NOT EXISTS outlook_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  resource TEXT NOT NULL,
  change_type TEXT NOT NULL,
  notification_url TEXT,
  expiration_datetime TIMESTAMPTZ,
  client_state TEXT,
  subscription_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, subscription_id)
);

CREATE INDEX idx_outlook_subscriptions_user ON outlook_subscriptions(user_id);
CREATE INDEX idx_outlook_subscriptions_expiration ON outlook_subscriptions(expiration_datetime);

-- =============================================
-- META (FACEBOOK/INSTAGRAM) TABLES
-- =============================================

-- Meta Pages
CREATE TABLE IF NOT EXISTS meta_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT UNIQUE NOT NULL,
  page_name TEXT,
  page_category TEXT,
  access_token TEXT,
  page_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_meta_pages_name ON meta_pages(page_name);

-- Meta Posts
CREATE TABLE IF NOT EXISTS meta_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  message TEXT,
  story TEXT,
  post_type TEXT,
  permalink_url TEXT,
  created_time TIMESTAMPTZ,
  post_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, post_id)
);

CREATE INDEX idx_meta_posts_page ON meta_posts(page_id);
CREATE INDEX idx_meta_posts_created ON meta_posts(created_time DESC);
CREATE INDEX idx_meta_posts_type ON meta_posts(post_type);

-- Meta Comments
CREATE TABLE IF NOT EXISTS meta_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  parent_comment_id TEXT,
  from_id TEXT,
  from_name TEXT,
  message TEXT,
  created_time TIMESTAMPTZ,
  comment_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, comment_id)
);

CREATE INDEX idx_meta_comments_page ON meta_comments(page_id);
CREATE INDEX idx_meta_comments_post ON meta_comments(post_id);
CREATE INDEX idx_meta_comments_parent ON meta_comments(parent_comment_id);
CREATE INDEX idx_meta_comments_created ON meta_comments(created_time DESC);

-- Meta Reactions
CREATE TABLE IF NOT EXISTS meta_reactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  post_id TEXT,
  comment_id TEXT,
  reaction_type TEXT NOT NULL,
  from_id TEXT,
  from_name TEXT,
  reaction_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, post_id, comment_id, from_id)
);

CREATE INDEX idx_meta_reactions_page ON meta_reactions(page_id);
CREATE INDEX idx_meta_reactions_post ON meta_reactions(post_id);
CREATE INDEX idx_meta_reactions_type ON meta_reactions(reaction_type);

-- Meta Messages (Messenger)
CREATE TABLE IF NOT EXISTS meta_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  sender_id TEXT,
  recipient_id TEXT,
  message_text TEXT,
  message_type TEXT,
  timestamp_ms BIGINT,
  message_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, message_id)
);

CREATE INDEX idx_meta_messages_page ON meta_messages(page_id);
CREATE INDEX idx_meta_messages_sender ON meta_messages(sender_id);
CREATE INDEX idx_meta_messages_timestamp ON meta_messages(timestamp_ms DESC);

-- Instagram Media (when connected via Meta)
CREATE TABLE IF NOT EXISTS meta_instagram_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  media_id TEXT NOT NULL,
  media_type TEXT,
  caption TEXT,
  media_url TEXT,
  permalink TEXT,
  thumbnail_url TEXT,
  timestamp TIMESTAMPTZ,
  like_count INTEGER DEFAULT 0,
  comments_count INTEGER DEFAULT 0,
  media_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, media_id)
);

CREATE INDEX idx_meta_instagram_page ON meta_instagram_media(page_id);
CREATE INDEX idx_meta_instagram_type ON meta_instagram_media(media_type);
CREATE INDEX idx_meta_instagram_timestamp ON meta_instagram_media(timestamp DESC);

-- Instagram Comments
CREATE TABLE IF NOT EXISTS meta_instagram_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  media_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  from_username TEXT,
  text TEXT,
  timestamp TIMESTAMPTZ,
  comment_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(page_id, comment_id)
);

CREATE INDEX idx_meta_ig_comments_page ON meta_instagram_comments(page_id);
CREATE INDEX idx_meta_ig_comments_media ON meta_instagram_comments(media_id);
CREATE INDEX idx_meta_ig_comments_timestamp ON meta_instagram_comments(timestamp DESC);

-- Meta Feed Events
CREATE TABLE IF NOT EXISTS meta_feed_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  post_id TEXT,
  verb TEXT NOT NULL,
  item TEXT,
  data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_meta_feed_events_page ON meta_feed_events(page_id);
CREATE INDEX idx_meta_feed_events_post ON meta_feed_events(post_id);
CREATE INDEX idx_meta_feed_events_verb ON meta_feed_events(verb);
CREATE INDEX idx_meta_feed_events_created ON meta_feed_events(created_at DESC);

-- Meta Comment Events
CREATE TABLE IF NOT EXISTS meta_comment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  post_id TEXT,
  verb TEXT NOT NULL,
  message TEXT,
  from_id TEXT,
  from_name TEXT,
  data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_meta_comment_events_page ON meta_comment_events(page_id);
CREATE INDEX idx_meta_comment_events_comment ON meta_comment_events(comment_id);
CREATE INDEX idx_meta_comment_events_post ON meta_comment_events(post_id);
CREATE INDEX idx_meta_comment_events_verb ON meta_comment_events(verb);
CREATE INDEX idx_meta_comment_events_created ON meta_comment_events(created_at DESC);

-- Meta Webhook Events (for tracking all webhook events)
CREATE TABLE IF NOT EXISTS meta_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id TEXT,
  event_type TEXT NOT NULL,
  object_type TEXT NOT NULL,
  changed_fields TEXT[],
  event_data JSONB NOT NULL,
  processed BOOLEAN DEFAULT false,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_meta_webhook_events_page ON meta_webhook_events(page_id);
CREATE INDEX idx_meta_webhook_events_type ON meta_webhook_events(event_type);
CREATE INDEX idx_meta_webhook_events_processed ON meta_webhook_events(processed);
CREATE INDEX idx_meta_webhook_events_created ON meta_webhook_events(created_at DESC);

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
CREATE TRIGGER update_gdpr_requests_updated_at
  BEFORE UPDATE ON gdpr_requests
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

CREATE TRIGGER update_gmail_messages_updated_at
  BEFORE UPDATE ON gmail_messages
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_gmail_threads_updated_at
  BEFORE UPDATE ON gmail_threads
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_gmail_labels_updated_at
  BEFORE UPDATE ON gmail_labels
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_gmail_watch_channels_updated_at
  BEFORE UPDATE ON gmail_watch_channels
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_outlook_messages_updated_at
  BEFORE UPDATE ON outlook_messages
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_outlook_folders_updated_at
  BEFORE UPDATE ON outlook_folders
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_outlook_calendar_events_updated_at
  BEFORE UPDATE ON outlook_calendar_events
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_outlook_subscriptions_updated_at
  BEFORE UPDATE ON outlook_subscriptions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_meta_pages_updated_at
  BEFORE UPDATE ON meta_pages
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_meta_posts_updated_at
  BEFORE UPDATE ON meta_posts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_meta_comments_updated_at
  BEFORE UPDATE ON meta_comments
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_meta_instagram_media_updated_at
  BEFORE UPDATE ON meta_instagram_media
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_meta_instagram_comments_updated_at
  BEFORE UPDATE ON meta_instagram_comments
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

<<<<<<< HEAD
=======


>>>>>>> origin/main
-- =============================================
-- ROW LEVEL SECURITY (ACTIVADO)
-- =============================================

<<<<<<< HEAD
-- Enable RLS on all tables
-- ALTER TABLE gdpr_requests ENABLE ROW LEVEL SECURITY;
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
-- ALTER TABLE gmail_messages ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE gmail_threads ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE gmail_labels ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE gmail_attachments ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE gmail_watch_channels ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE outlook_messages ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE outlook_folders ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE outlook_attachments ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE outlook_calendar_events ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE outlook_subscriptions ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE meta_pages ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE meta_posts ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE meta_comments ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE meta_reactions ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE meta_messages ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE meta_instagram_media ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE meta_instagram_comments ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE meta_webhook_events ENABLE ROW LEVEL SECURITY;
=======
-- Primero habilitamos RLS en cada tabla
ALTER TABLE gdpr_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE shopify_shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE shopify_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE shopify_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE shopify_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE slack_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE slack_mentions ENABLE ROW LEVEL SECURITY;
ALTER TABLE slack_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE slack_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE slack_channel_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE slack_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE slack_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE gmail_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE gmail_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE gmail_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE gmail_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE gmail_watch_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE outlook_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE outlook_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE outlook_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE outlook_calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE outlook_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_instagram_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_instagram_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_webhook_events ENABLE ROW LEVEL SECURITY;
>>>>>>> origin/main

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

COMMENT ON TABLE gdpr_requests IS 'GDPR data requests, redactions for Shopify';
COMMENT ON TABLE shopify_orders IS 'Shopify orders synced via webhooks';
COMMENT ON TABLE shopify_products IS 'Shopify products synced via webhooks';
COMMENT ON TABLE shopify_customers IS 'Shopify customers synced via webhooks';
COMMENT ON TABLE slack_messages IS 'Slack messages captured from events';
COMMENT ON TABLE slack_mentions IS 'Slack bot mentions';
COMMENT ON TABLE slack_reactions IS 'Slack message reactions';
COMMENT ON TABLE slack_channels IS 'Slack channels the bot has access to';
COMMENT ON TABLE slack_users IS 'Slack workspace users';
COMMENT ON TABLE gmail_messages IS 'Gmail messages received via Push Notifications API';
COMMENT ON TABLE gmail_threads IS 'Gmail conversation threads';
COMMENT ON TABLE gmail_labels IS 'Gmail labels/folders';
COMMENT ON TABLE gmail_attachments IS 'Gmail message attachments metadata';
COMMENT ON TABLE gmail_watch_channels IS 'Gmail Push Notification watch subscriptions';
COMMENT ON TABLE outlook_messages IS 'Outlook/Office 365 email messages';
COMMENT ON TABLE outlook_folders IS 'Outlook mail folders';
COMMENT ON TABLE outlook_attachments IS 'Outlook message attachments';
COMMENT ON TABLE outlook_calendar_events IS 'Outlook calendar events and meetings';
COMMENT ON TABLE outlook_subscriptions IS 'Microsoft Graph webhook subscriptions';
COMMENT ON TABLE meta_pages IS 'Facebook Pages connected to the app';
COMMENT ON TABLE meta_posts IS 'Facebook Page posts';
COMMENT ON TABLE meta_comments IS 'Comments on Facebook posts';
COMMENT ON TABLE meta_reactions IS 'Reactions on Facebook posts and comments';
COMMENT ON TABLE meta_messages IS 'Facebook Messenger messages';
COMMENT ON TABLE meta_instagram_media IS 'Instagram media (posts, stories, reels)';
COMMENT ON TABLE meta_instagram_comments IS 'Comments on Instagram media';
COMMENT ON TABLE meta_webhook_events IS 'Raw Meta webhook events for tracking and debugging';
<<<<<<< HEAD
=======





>>>>>>> origin/main
