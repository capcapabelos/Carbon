#!/bin/bash

#############################################################
# Meta Webhook URL Update Script
# 
# This script helps you quickly get the current ngrok URL
# and provides instructions for updating Meta Developer Console
#############################################################

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

# Header
echo ""
echo "============================================================"
echo -e "${CYAN}🔗 Meta Webhook URL Configuration Helper${NC}"
echo "============================================================"
echo ""

# Step 1: Check if ngrok is running
echo -e "${BLUE}🔍 Checking ngrok status...${NC}"
if ! pgrep -x "ngrok" > /dev/null; then
    echo -e "${RED}❌ Ngrok is not running!${NC}"
    echo ""
    echo -e "${YELLOW}Please start ngrok first:${NC}"
    echo -e "   ${GREEN}ngrok http 3000${NC}"
    echo ""
    exit 1
fi
echo -e "${GREEN}✅ Ngrok is running${NC}"
echo ""

# Step 2: Get ngrok public URL
echo -e "${BLUE}🔍 Getting ngrok public URL...${NC}"
NGROK_URL=$(curl -s http://localhost:4040/api/tunnels 2>/dev/null | grep -o '"public_url":"https://[^"]*"' | head -1 | cut -d'"' -f4)

if [ -z "$NGROK_URL" ]; then
    echo -e "${RED}❌ Could not retrieve ngrok URL${NC}"
    echo -e "${YELLOW}Make sure ngrok is running and try again${NC}"
    exit 1
fi

echo -e "${GREEN}✅ Got ngrok URL: ${NGROK_URL}${NC}"
echo ""

# Step 3: Construct webhook URL
WEBHOOK_URL="${NGROK_URL}/api/integrations/meta/webhooks"

# Step 4: Get verify token from .env
VERIFY_TOKEN=$(grep "FACEBOOK_WEBHOOK_VERIFY_TOKEN" .env 2>/dev/null | cut -d'=' -f2)
if [ -z "$VERIFY_TOKEN" ]; then
    VERIFY_TOKEN="[NOT SET - Check your .env file]"
fi

# Step 5: Get App ID from .env
APP_ID=$(grep "FACEBOOK_APP_ID" .env 2>/dev/null | cut -d'=' -f2)
if [ -z "$APP_ID" ]; then
    APP_ID="[NOT SET]"
fi

# Display configuration
echo "============================================================"
echo -e "${CYAN}📋 Your Meta Webhook Configuration${NC}"
echo "============================================================"
echo ""
echo -e "${GREEN}Webhook Callback URL:${NC}"
echo -e "   ${WEBHOOK_URL}"
echo ""
echo -e "${GREEN}Verify Token:${NC}"
echo -e "   ${VERIFY_TOKEN}"
echo ""
echo -e "${GREEN}Facebook App ID:${NC}"
echo -e "   ${APP_ID}"
echo ""

# Step 6: Provide instructions
echo "============================================================"
echo -e "${CYAN}🛠️  How to Update Meta Developer Console${NC}"
echo "============================================================"
echo ""
echo -e "${YELLOW}1. Go to Meta Developer Console:${NC}"
if [ "$APP_ID" != "[NOT SET]" ]; then
    echo -e "   ${BLUE}https://developers.facebook.com/apps/${APP_ID}/webhooks/${NC}"
else
    echo -e "   ${BLUE}https://developers.facebook.com/apps${NC}"
fi
echo ""
echo -e "${YELLOW}2. Click on 'Webhooks' in the left sidebar${NC}"
echo ""
echo -e "${YELLOW}3. For each product (Page, Instagram, etc.):${NC}"
echo -e "   ${BLUE}a) Click 'Edit Subscription' or 'Add Subscription'${NC}"
echo -e "   ${BLUE}b) Paste the Callback URL above${NC}"
echo -e "   ${BLUE}c) Enter the Verify Token above${NC}"
echo -e "   ${BLUE}d) Select the webhook fields you need:${NC}"
echo ""
echo -e "      ${GREEN}For Facebook Pages:${NC}"
echo -e "      ✓ messages"
echo -e "      ✓ feed"
echo -e "      ✓ message_reads"
echo -e "      ✓ messaging_postbacks"
echo ""
echo -e "      ${GREEN}For Instagram:${NC}"
echo -e "      ✓ messages"
echo -e "      ✓ messaging_postbacks"
echo -e "      ✓ message_echoes"
echo -e "      ✓ mentions"
echo -e "      ✓ story_insights"
echo ""
echo -e "   ${BLUE}e) Click 'Verify and Save'${NC}"
echo ""

# Step 7: Test endpoint
echo "============================================================"
echo -e "${CYAN}🧪 Quick Test${NC}"
echo "============================================================"
echo ""
echo -e "${YELLOW}Test the webhook endpoint locally:${NC}"
echo ""
echo -e "${GREEN}npx ts-node scripts/test-meta-webhook.ts${NC}"
echo ""

# Step 8: Important notes
echo "============================================================"
echo -e "${CYAN}⚠️  Important Notes${NC}"
echo "============================================================"
echo ""
echo -e "${RED}1. Ngrok URL changes every restart!${NC}"
echo -e "   Run this script again after restarting ngrok"
echo ""
echo -e "${YELLOW}2. For permanent URL, consider:${NC}"
echo -e "   • Ngrok paid plan (permanent subdomain)"
echo -e "   • Deploy to production (Vercel/Netlify)"
echo ""
echo -e "${YELLOW}3. Check your .env file has these set:${NC}"
echo -e "   • FACEBOOK_APP_ID"
echo -e "   • FACEBOOK_APP_SECRET"
echo -e "   • FACEBOOK_WEBHOOK_VERIFY_TOKEN"
echo ""

# Step 9: Copy to clipboard (macOS only)
if command -v pbcopy &> /dev/null; then
    echo "$WEBHOOK_URL" | pbcopy
    echo -e "${GREEN}✅ Webhook URL copied to clipboard!${NC}"
    echo ""
fi

echo "============================================================"
echo ""
