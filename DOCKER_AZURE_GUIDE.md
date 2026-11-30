# Docker & Azure Deployment Guide

## 1. Run on Any New PC (Local Portable Stack)

Includes **Neo4j 5 Community**, automatic CSV graph seeding (`neo4j-seed`), **FastAPI Backend** (`:8000`), and **Next.js Frontend** (`:3000`).

```powershell
# Optional: customize passwords or LLM keys
Copy-Item .env.docker.example .env.docker

# Build and start the entire stack
docker compose --env-file .env.docker up --build -d
```

- **Frontend:** http://localhost:3000
- **Backend API Docs:** http://localhost:8000/docs
- **Neo4j Browser:** http://localhost:7474 (`neo4j` / `neo4jpassword123`)
- **Host Ollama from Docker:** In the UI **LLM Setup → Ollama**, use `http://host.docker.internal:11434` (default in Docker Compose).

To stop everything:
```powershell
docker compose down
```
(Add `-v` if you also want to wipe the Neo4j and SQLite volumes.)

---

## 2. Deploy the Same Images to Azure (ACR + Azure Container Apps)

### A. Build & Push Images to Azure Container Registry (ACR)
```bash
RESOURCE_GROUP="rg-modernization-platform"
LOCATION="eastus"
ACR_NAME="impacr$(date +%s)"

az group create -n $RESOURCE_GROUP -l $LOCATION
az acr create -n $ACR_NAME -g $RESOURCE_GROUP --sku Basic --admin-enabled true
az acr login -n $ACR_NAME

ACR_LOGIN_SERVER=$(az acr show -n $ACR_NAME --query loginServer -o tsv)

# Build and push Backend
docker build -f backend/Dockerfile -t $ACR_LOGIN_SERVER/imp-backend:v1 .
docker push $ACR_LOGIN_SERVER/imp-backend:v1

# Build and push Frontend
docker build -f frontend/Dockerfile -t $ACR_LOGIN_SERVER/imp-frontend:v1 ./frontend
docker push $ACR_LOGIN_SERVER/imp-frontend:v1
```

### B. Provision Azure Container Apps Environment
```bash
ENV_NAME="imp-cae"
az containerapp env create -n $ENV_NAME -g $RESOURCE_GROUP -l $LOCATION
```

### C. Deploy Backend Container App
Point `NEO4J_URI` to **Neo4j Aura** (`neo4j+s://...`) or an Azure VM/ACI Neo4j instance, and set your **Azure OpenAI** credentials:
```bash
az containerapp create \
  -n imp-backend \
  -g $RESOURCE_GROUP \
  --environment $ENV_NAME \
  --image $ACR_LOGIN_SERVER/imp-backend:v1 \
  --registry-server $ACR_LOGIN_SERVER \
  --target-port 8000 \
  --ingress external \
  --env-vars \
    NEO4J_URI="neo4j+s://<your-aura-host>" \
    NEO4J_USERNAME="neo4j" \
    NEO4J_PASSWORD="<your-neo4j-password>" \
    NEO4J_DATABASE="neo4j" \
    LLM_PROVIDER="azure_openai" \
    AZURE_OPENAI_API_KEY="<your-azure-key>" \
    AZURE_OPENAI_ENDPOINT="https://<your-resource>.openai.azure.com/" \
    AZURE_OPENAI_DEPLOYMENT="gpt-4o" \
    AZURE_OPENAI_API_VERSION="2024-10-21" \
    NEO_PROMPT_VERSION="v1"
```

### D. Deploy Frontend Container App
Set `BACKEND_URL` to the backend's HTTPS FQDN from step C:
```bash
BACKEND_FQDN=$(az containerapp show -n imp-backend -g $RESOURCE_GROUP --query properties.configuration.ingress.fqdn -o tsv)

az containerapp create \
  -n imp-frontend \
  -g $RESOURCE_GROUP \
  --environment $ENV_NAME \
  --image $ACR_LOGIN_SERVER/imp-frontend:v1 \
  --registry-server $ACR_LOGIN_SERVER \
  --target-port 3000 \
  --ingress external \
  --env-vars BACKEND_URL="https://$BACKEND_FQDN"
```

> **Note:** For production persistence in Azure Container Apps, mount an Azure Files volume to `/app/backend/data` (SQLite chat history) and `/app/observability` (JSON traces), or swap `chat_store.py` to Azure SQL / Postgres later.
