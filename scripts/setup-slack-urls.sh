#!/bin/bash

# Slack Integration Quick Setup Script
# This script automates the update of ngrok URLs in the environment

echo "🚀 Slack Integration Quick Setup"
echo "=================================="
echo ""

# Check if ngrok is running
if ! curl -s http://localhost:4040/api/tunnels > /dev/null 2>&1; then
    echo "❌ ngrok is not running!"
    echo "Please start ngrok first: ngrok http 3000"
    exit 1
fi

echo "✅ ngrok is running"

# Get current ngrok URL
NGROK_URL=$(curl -s http://localhost:4040/api/tunnels | grep -o '"public_url":"https://[^"]*"' | head -1 | cut -d'"' -f4)

if [ -z "$NGROK_URL" ]; then
    echo "❌ Could not retrieve ngrok URL"
    echo "Make sure ngrok is running on port 3000"
    exit 1
fi

echo "📍 Current ngrok URL: $NGROK_URL"
echo ""

# Update .env file
ENV_FILE=".env"

if [ ! -f "$ENV_FILE" ]; then
    echo "❌ .env file not found!"
    exit 1
fi

echo "📝 Updating .env file..."

# Backup .env file
cp "$ENV_FILE" "${ENV_FILE}.backup"

# Update URLs in .env
if [[ "$OSTYPE" == "darwin"* ]]; then
    # macOS
    sed -i '' "s|SLACK_REDIRECT_URI=https://[^/]*|SLACK_REDIRECT_URI=${NGROK_URL}|g" "$ENV_FILE"
    sed -i '' "s|SLACK_WEBHOOK_URL=https://[^/]*|SLACK_WEBHOOK_URL=${NGROK_URL}/api/integrations/slack/webhooks/listener|g" "$ENV_FILE"
else
    # Linux
    sed -i "s|SLACK_REDIRECT_URI=https://[^/]*|SLACK_REDIRECT_URI=${NGROK_URL}|g" "$ENV_FILE"
    sed -i "s|SLACK_WEBHOOK_URL=https://[^/]*|SLACK_WEBHOOK_URL=${NGROK_URL}/api/integrations/slack/webhooks/listener|g" "$ENV_FILE"
fi

echo "✅ .env file updated"
echo ""

# Display the URLs
echo "📋 Updated URLs:"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "Webhook URL:"
echo "  ${NGROK_URL}/api/integrations/slack/webhooks/listener"
echo ""
echo "OAuth Redirect URL:"
echo "  ${NGROK_URL}/api/integrations/slack/callback"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

# Run tests
echo "🧪 Running webhook tests..."
echo ""
npx tsx scripts/test-slack-webhook.ts

echo ""
echo "📝 Manual Steps Required:"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "1. Go to https://api.slack.com/apps"
echo "2. Select your app"
echo "3. Update Event Subscriptions Request URL to:"
echo "   ${NGROK_URL}/api/integrations/slack/webhooks/listener"
echo ""
echo "4. Update OAuth Redirect URL to:"
echo "   ${NGROK_URL}/api/integrations/slack/callback"
echo ""
echo "5. If using Interactivity, update Request URL to:"
echo "   ${NGROK_URL}/api/integrations/slack/actions"
echo ""
echo "6. Save all changes in Slack App Dashboard"
echo "7. If you added/removed scopes, reinstall the app"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
echo "💡 Tip: Bookmark this URL for easy access:"
echo "   http://localhost:4040/inspect/http (ngrok inspector)"
echo ""
