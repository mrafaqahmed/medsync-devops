#!/usr/bin/env bash
# One-command AWS EC2 (Ubuntu 22.04/24.04 Free Tier t2.micro / t3.micro) bootstrap script
# Deploys MedSync container from public GHCR on port 80 + optional Prometheus/Grafana/Loki.
set -euo pipefail

echo "=== [1/4] Installing Docker & Docker Compose plugin ==="
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl git
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi
sudo systemctl enable --now docker

echo "=== [2/4] Pulling latest MedSync image from GHCR ==="
IMAGE="ghcr.io/mrafaqahmed/medsync:latest"
sudo docker pull "$IMAGE"

echo "=== [3/4] Starting MedSync on port 80 (auto-restart enabled) ==="
sudo docker rm -f medsync 2>/dev/null || true
sudo docker run -d \
  --name medsync \
  --restart unless-stopped \
  -p 80:3000 \
  -e PORT=3000 \
  -e NODE_ENV=production \
  "$IMAGE"

echo "=== [4/4] Verifying live /health endpoint ==="
sleep 3
curl -fsS http://127.0.0.1/health && echo ""
PUBLIC_IP=$(curl -s http://169.254.169.254/latest/meta-data/public-ipv4 || echo "<EC2-PUBLIC-IP>")
echo "MedSync is LIVE on AWS EC2: http://${PUBLIC_IP}"
echo "Health:  http://${PUBLIC_IP}/health"
echo "Metrics: http://${PUBLIC_IP}/metrics"
