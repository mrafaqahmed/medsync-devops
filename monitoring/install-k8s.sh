#!/usr/bin/env bash
# Installs Prometheus + Grafana (kube-prometheus-stack) and Loki + Promtail (loki-stack) on the cluster.
set -euo pipefail
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo add grafana https://grafana.github.io/helm-charts
helm repo update
kubectl create namespace monitoring --dry-run=client -o yaml | kubectl apply -f -

helm upgrade --install kube-prometheus-stack prometheus-community/kube-prometheus-stack \
  -n monitoring -f monitoring/k8s/kube-prometheus-values.yaml
helm upgrade --install loki grafana/loki-stack -n monitoring \
  --set promtail.enabled=true,grafana.enabled=false,loki.persistence.enabled=false

kubectl apply -f k8s/monitoring-crds.yaml
# Import dashboard as a ConfigMap picked up by the Grafana sidecar
kubectl -n monitoring create configmap medsync-dashboard \
  --from-file=medsync.json=monitoring/grafana/dashboards/medsync.json \
  --dry-run=client -o yaml | kubectl apply -f -
kubectl -n monitoring label configmap medsync-dashboard grafana_dashboard=1 --overwrite
echo "Grafana: kubectl -n monitoring port-forward svc/kube-prometheus-stack-grafana 3001:80"
