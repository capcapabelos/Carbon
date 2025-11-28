#!/bin/bash
# Script to configure Grafana Prometheus data source

echo "⏳ Configuring Grafana data source..."

# Wait for Grafana to be ready
echo "Waiting for Grafana to be ready..."
until curl -s http://localhost:3003/api/health > /dev/null 2>&1; do
    echo "  Still waiting..."
    sleep 2
done

echo "✅ Grafana is ready!"

# Create Prometheus data source
echo "Creating Prometheus data source..."

curl -X POST \
  http://admin:admin@localhost:3003/api/datasources \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "Prometheus",
    "type": "prometheus",
    "url": "http://prometheus:9090",
    "access": "proxy",
    "isDefault": true,
    "jsonData": {
      "timeInterval": "15s",
      "httpMethod": "POST"
    }
  }'

echo ""
echo "✅ Prometheus data source configured!"
echo ""
echo "📊 Now import the dashboard:"
echo "   1. Open http://localhost:3003"
echo "   2. Go to: Dashboards → Import"
echo "   3. Upload: monitoring/grafana-dashboard.json"
echo "   4. Select 'Prometheus' as data source"
echo "   5. Click Import"
echo ""
