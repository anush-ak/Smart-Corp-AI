# Smart Corp AI — Deployment & Configuration Guide

## Architecture Overview
- **Frontend**: React 18 + TypeScript + Vite + Tailwind CSS deployed on **Vercel** (`https://smart-corp-ai.vercel.app/`).
- **Backend**: FastAPI + Uvicorn + SQLAlchemy + ChromaDB + Gemini API deployed on **Render** (`https://smartcorp-ai-backend.onrender.com`).
- **Database**: PostgreSQL 16 (Neon) with additive safe schema migrations on startup (`run_safe_migrations()`).

---

## Backend Deployment (Render)

### Build & Start Commands
- **Build Command**: `pip install -r backend/requirements.txt`
- **Start Command**: `uvicorn backend.main:app --host 0.0.0.0 --port $PORT`

### Required Environment Variables (Set in Render Dashboard — NEVER commit `.env`)
| Variable | Purpose | Example / Notes |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (Neon) | `postgresql://user:password@host/smartcorp_db?sslmode=require` |
| `JWT_SECRET` | HS256 signing key for JWT & WebSocket auth | Long cryptographically random string |
| `GEMINI_API_KEY` | Google Gemini API key (`gemini-2.5-flash`) | Required for RAG synthesis, Unified AI Assistant, Meeting Intelligence, and Audio transcription |
| `ALLOWED_ORIGINS` | Comma-separated CORS origins | `https://smart-corp-ai.vercel.app,http://localhost:5173` |

### Health Check & Startup Behavior
- **Health Check Path**: `GET /api/health` → returns `{"status": "ok", "app": "SmartCorp AI", "version": "2.0.0"}`.
- On startup, `_background_bootstrap()` runs:
  1. `Base.metadata.create_all(bind=engine)`
  2. `run_safe_migrations()` (adds new columns safely to existing tables without modifying existing data)
  3. Non-destructive seed defaults (`ensure_new_feature_defaults()`)
  4. Auto-ingestion of sample policy PDFs from `backend/demo_docs/` if ChromaDB is empty.

---

## Frontend Deployment (Vercel)

### Build Settings
- **Root Directory**: `frontend`
- **Build Command**: `npm run build` (`tsc && vite build`)
- **Output Directory**: `dist`
- **SPA Routing**: Configured via `frontend/vercel.json` rewriting `/(.*)` to `/index.html`.

### Environment Variables
| Variable | Purpose | Local Default | Production |
| --- | --- | --- | --- |
| `VITE_API_URL` | Backend REST API URL | `http://localhost:8000` | `https://smartcorp-ai-backend.onrender.com` |
| `VITE_WS_URL` | Backend WebSocket URL | `ws://localhost:8000` | `wss://smartcorp-ai-backend.onrender.com` |

> `frontend/src/config.ts` centralizes API and WebSocket URLs and automatically routes non-localhost production deployments to `https://smartcorp-ai-backend.onrender.com` and `wss://smartcorp-ai-backend.onrender.com`.

---

## Local Verification Commands

### Backend Tests
```bash
.\backend\venv\Scripts\python.exe -m unittest backend.tests.test_enterprise_suite -v
```

### Frontend Production Build
```bash
cd frontend
npm run build
```

### Security Notes
- WebSocket connections (`/ws/{org_id}?token=<jwt>`) require a valid JWT whose `org_id` matches the room.
- Uploaded avatars and company policy documents are stored in `backend/uploads/` (gitignored) and served only to authenticated, authorized members of the same organization.
- Payslips and Audit Trail logs are strictly role-protected at the API layer.
