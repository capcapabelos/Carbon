#!/bin/bash
# Quick Reference - Meta Webhook Setup
# Run this anytime you need the current configuration

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "🔗 META WEBHOOK QUICK REFERENCE"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

# Get ngrok URL
NGROK_URL=$(curl -s http://localhost:4040/api/tunnels 2>/dev/null | grep -o '"public_url":"https://[^"]*"' | head -1 | cut -d'"' -f4)

if [ -z "$NGROK_URL" ]; then
    echo "❌ Ngrok not running!"
    echo ""
    echo "Start with:"
    echo "  ngrok http 3000"
    exit 1
fi

# Get config from .env
VERIFY_TOKEN=$(grep "FACEBOOK_WEBHOOK_VERIFY_TOKEN" .env 2>/dev/null | cut -d'=' -f2)
APP_ID=$(grep "FACEBOOK_APP_ID" .env 2>/dev/null | cut -d'=' -f2)

# Display
echo "📍 WEBHOOK URL (copy this):"
echo "   ${NGROK_URL}/api/integrations/meta/webhooks"
echo ""
echo "🔑 VERIFY TOKEN:"
echo "   ${VERIFY_TOKEN}"
echo ""
echo "🆔 APP ID:"
echo "   ${APP_ID}"
echo ""
echo "📝 META CONSOLE:"
echo "   https://developers.facebook.com/apps/${APP_ID}/webhooks/"
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""

# Copy to clipboard if on macOS
if command -v pbcopy &> /dev/null; then
    echo "${NGROK_URL}/api/integrations/meta/webhooks" | pbcopy
    echo "✅ Webhook URL copied to clipboard!"
    echo ""
fi
