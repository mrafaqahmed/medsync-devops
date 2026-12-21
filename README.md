# MedSync – AI-Driven Perioperative Care Continuity (DevOps Phase‑2 MVP)

Team: **Afaq Ahmed (55241)**, **Usama bin Ahmed (56340)**  ·  Phase‑1 idea: MedSync (RIXON '26, Healthcare track)

**AWS EC2 Live URL:** http://34.234.93.8 · **Health:** http://34.234.93.8/health · **Metrics:** http://34.234.93.8/metrics  
**Render Live URL:** https://medsync-devops.onrender.com · **Demo Video:** https://youtu.be/KG6oJIdQpyA

MedSync gives hospitals auto‑generated 10‑step pre‑op readiness checklists, a cancellation‑risk score, and post‑discharge home check‑in triage (recall surgeon on red flags). This repo turns the idea into a containerised, Kubernetes‑deployed MVP with a full CI/CD pipeline and Prometheus/Grafana/Loki observability – 100% free tier.

## Architecture

![MedSync End-to-End DevOps Architecture](docs/architecture.svg)

```mermaid
flowchart LR
  Dev[Developer] -->|feature branch + PR| GH[GitHub repo]
  GH -->|push/merge to main| GA[GitHub Actions]
  GA --> L[Lint + Unit tests] --> B[Docker build] --> T[Trivy scan] --> P[Push to GHCR :latest + :sha]
  P --> D[kubectl apply / rolling update]
  D --> K8s[(Kubernetes: K3s/Minikube)]
  K8s --> App[MedSync pods x2]
  App -->|/metrics| Prom[Prometheus]
  App -->|stdout logs| Prl[Promtail] --> Loki[Loki]
  Prom --> Graf[Grafana dashboards + alerts]
  Loki --> Graf
```

## Repo layout
| Path | Purpose |
|---|---|
| `src/` | Node.js/Express API + web UI, Prometheus instrumentation, unit tests |
| `docker/Dockerfile` | Multi‑stage, non‑root image |
| `docker-compose.yml` | Whole stack locally (app+Prometheus+Grafana+Loki+Promtail) |
| `k8s/` | Namespace, ConfigMap, Secret template, Deployment, Service, Ingress, ServiceMonitor, alert rule |
| `.github/workflows/cicd.yml` | Lint → test → build → Trivy → push → deploy |
| `monitoring/` | Prometheus config, alert rules, Loki/Promtail, Grafana dashboard JSON, Helm install script |

## Run locally (one command)
```bash
docker compose up --build
```
App http://localhost:3000 · Prometheus http://localhost:9090 · Grafana http://localhost:3001 (admin / `$GRAFANA_PASSWORD`, default `admin`; dashboard *MedSync → MedSync Observability*)

Without Docker: `cd src && npm install && npm test && npm start`.

## API
| Method | Path | Description |
|---|---|---|
| GET | `/health` | `{status, version, build}` – used for probes and live verification |
| GET | `/metrics` | Prometheus metrics (`http_requests_total`, `http_request_duration_seconds`, `medsync_triage_total`, process/CPU/memory) |
| GET | `/api/patients` | Patients with checklist + risk score |
| POST | `/api/patients` | `{name, age, comorbidities?}` → creates 10‑step plan |
| PATCH | `/api/patients/:id/tasks/:taskId` | Toggle checklist item |
| POST | `/api/patients/:id/checkin` | `{painLevel, temperature}` → `OK` / `WATCH` / `RECALL_SURGEON` |
| GET | `/api/simulate-error` | Returns 500 – used to demo the 5xx alert |

## Kubernetes deployment (Minikube / Kind / K3s)
```bash
kubectl apply -f k8s/app.yaml            # set image owner first (ghcr.io/<you>/medsync)
bash monitoring/install-k8s.sh            # Prometheus, Grafana, Loki, Promtail via Helm
kubectl -n medsync get pods
```
Zero‑downtime: `RollingUpdate` with `maxUnavailable: 0`, readiness/liveness probes on `/health`, 2 replicas.
For a public URL use a free Oracle Cloud K3s VM (NodePort `30080`) or Civo credits.

## CI/CD setup
1. Create a **public** repo, push this code, enable branch protection on `main` (require PR + review).
2. Repo **Secrets**: `KUBE_CONFIG_B64` (`base64 -w0 kubeconfig`; server must be reachable from GitHub runners, otherwise use a self‑hosted runner), `DB_URL`, `APP_URL` (e.g. `http://<public-ip>:30080`).
3. Make the GHCR package public after first push; set image owner in `k8s/app.yaml` (CD rewrites it to the commit SHA tag).

## Live verification (Task 2.5)
Edit [`src/version.js`](src/version.js) → `App Version: v1.0.1 - Live Change Verified`, open a PR, merge to `main`. Watch the pipeline `test → build → scan → push → deploy`, then refresh the app footer or `/health`: the new string appears with no downtime.

## Observability
* **Dashboard** (`monitoring/grafana/dashboards/medsync.json`): request rate, P95/P99 latency, 5xx %, CPU/Memory, live Loki log search.
* **Alert**: `HighHttp5xxErrorRate` – 5xx ratio > 5% for 2 min (`monitoring/alert-rules.yml`, `k8s/monitoring-crds.yaml`). Trigger it: `for /l %i in (1,1,200) do curl http://localhost:3000/api/simulate-error`.

![Grafana Live Metrics Dashboard](docs/grafana-metrics.png)

![Grafana Live Loki Log Stream](docs/grafana-loki-logs.png)

## Security
No secrets in the repo (Secret manifest is a placeholder; real values come from GitHub Secrets), non‑root containers, Trivy scan fails the build on CRITICAL CVEs.

## Team contributions
| Member | Contribution |
|---|---|
| Afaq Ahmed (55241) | Application, Docker, Kubernetes manifests |
| Usama bin Ahmed (56340) | CI/CD pipeline, monitoring stack, documentation |

## Deliverables checklist
Repo URL · live URL · Grafana dashboard JSON + screenshots · architecture diagram (above / `docs/`) · 3‑5 min demo video · this README.
