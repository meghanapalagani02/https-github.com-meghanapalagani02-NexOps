# NEXOPS – Intelligent DevOps Risk & Memory Platform

**Analyze • Remember • Prevent**

**NEXOPS** is an Intelligent DevOps Risk & Memory Platform that remembers deployment failures and what caused them, so engineering teams and students can identify recurring failure patterns, assess deployment risk before production, and apply preventive actions grounded in past evidence.

---

## Core Memory Workflow

```
Deployment Outcome → Hindsight RETAIN → Upcoming Deployment Request → Hindsight RECALL → AI Risk Reasoning (Groq) → Preventive Recommendations → Outcome Recorded → RETAIN Again
```

Every dashboard view directly supports this loop:
- **Overview:** Pipeline health, deployment outcomes by service, recent incidents, recent infrastructure changes, AI risk insight, and Guided Demo entry point.
- **Deployment Intelligence:** Record releases, infrastructure/configuration changes, pipeline stages (Build → Test → Staging → Production), outcomes, failure logs, root causes, and side-by-side deployment comparison.
- **AI DevOps Agent:** Conversational agent backed by Groq (`openai/gpt-oss-120b` or `qwen/qwen3-32b`) that retrieves historical Hindsight memory evidence before answering and surfaces cited incidents alongside each recommendation.
- **Hindsight Memory Center:** Real `@vectorize-io/hindsight-client` integration supporting **RETAIN**, **RECALL**, and **REFLECT**, memory bank initialization, honest live/demo connection status, and searchable memory history.
- **Risk Analysis:** Pre-deployment heuristic evidence score (0–100, explicitly distinct from a calibrated failure probability) with side-by-side **Without Memory vs With Hindsight Memory** comparison.
- **Incidents & RCA:** Incident timelines, affected services, error details, root causes, resolutions, lessons learned, and one-click retention into Hindsight.
- **Settings & Integrations:** Live health checks for Hindsight Cloud, Groq API, and Firebase Auth/Firestore, model selection, and synthetic demo workspace controls.

---

## Architecture

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Recharts, Lucide React (built to `dist/` via Vite)
- **Local / Standalone Backend:** Express (`server.ts`) mounting Vite middleware in development and serving `dist/` in production
- **Vercel Serverless Backend:** `api/index.ts` wraps the same Express `apiRouter` as a stateless Node.js serverless function configured by `vercel.json`
- **Auth & Persistence:** Firebase Authentication (Google Sign-In + Email/Password + Reset) and Cloud Firestore (`users/{uid}/...` strictly owner-scoped via `firestore.rules`) across 10 collections: `users`, `projects`, `deployments`, `incidents`, `memoryLogs`, `agentMessages`, `problemAnalyses`, `riskAssessments`, `memoryReferences`, and `activityLogs`
- **API Route Protection:** Server-side Firebase ID token verification using Google public JWKS and Node `crypto`, per-user AI rate limiting, structured secret-scrubbed logging, and strict CORS
- **Memory Engine:** Official `@vectorize-io/hindsight-client` SDK (Hindsight Cloud default, optional self-hosted URL) with honest fallback to local Firestore mirror when unconfigured
- **LLM Provider:** Groq OpenAI-compatible Chat Completions API (`https://api.groq.com/openai/v1/chat/completions`) with transient retry, Zod JSON validation, and honest evidence-based fallback when `GROQ_API_KEY` is missing or rate-limited
- **Problem & GitHub Analyzer:** Server-side public URL and GitHub repository reader (`POST /api/github/analyze`, `POST /api/problem/analyze`) with strict SSRF public-address validation, paired with Hindsight recall and Groq explanation

---

## Environment Variables (Server-Side Secrets)

Configure these in **Vercel → Project Settings → Environment Variables** (or local `.env` — never commit `.env` or expose private keys with a `VITE_` prefix):

| Variable | Required | Default / Notes |
| --- | --- | --- |
| `HINDSIGHT_API_KEY` | For live Hindsight Cloud | API key from `https://ui.hindsight.vectorize.io` |
| `HINDSIGHT_API_URL` | Optional | Defaults to `https://api.hindsight.vectorize.io` (override for self-hosted Docker) |
| `HINDSIGHT_BANK_ID` | Optional | Defaults to `nexops-pipeline-agent` |
| `GROQ_API_KEY` | For live Groq LLM | API key from `https://console.groq.com` |
| `GROQ_MODEL` | Optional | `openai/gpt-oss-120b` (default) or `qwen/qwen3-32b` |
| `FIREBASE_PROJECT_ID` | Optional override | Defaults to `firebase-applet-config.json` (bundled via `vercel.json`) |
| `FIREBASE_DATABASE_ID` | Optional override | Defaults to `firebase-applet-config.json` (bundled via `vercel.json`) |
| `ALLOWED_ORIGINS` | Optional | Comma-separated trusted origins only if hosting frontend and API on separate domains |
| `APP_URL` | Optional | Your public HTTPS deployment URL (e.g. `https://your-app.vercel.app`) |
| `VITE_API_BASE_URL` | Optional | Leave empty for standard same-origin Vercel deployment |
| `CRON_SECRET` | For scheduled monitoring | Protects `GET /api/cron/monitor` (returns `503` if unset, `401` on mismatch) |

> **Firebase Auth Setup Note:** After deploying to Vercel, open Firebase Console → **Authentication** → **Settings** → **Authorized domains** and add your Vercel domain (e.g. `your-app.vercel.app`) and any custom domain — otherwise Google Sign-In will fail with `auth/unauthorized-domain`. Also ensure **Email/Password** is enabled under **Sign-in method** if using email login/signup.

> **Scheduled Monitoring Note (Vercel Hobby):** `vercel.json` configures `GET /api/cron/monitor` with `"schedule": "0 0 * * *"` (**once daily at 00:00 UTC**) to comply with the Vercel Hobby plan. Frequent automated checks (e.g. every 15 minutes) are **not** available via Vercel Hobby Cron; shorter per-target intervals only run automatically on a persistent Node server (`server.ts`, ticking every 5 minutes by default when `ENABLE_BACKGROUND_MONITOR` is not `false`). Because serverless deployments keep the schedule registry in memory, cold starts clear registered targets until signed-in users open a session and re-sync. Manual user-triggered checks remain available anytime.

---

## Deploying to GitHub & Vercel

- **Framework Preset:** Vite
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Vercel Cron:** `GET /api/cron/monitor` runs once daily (`0 0 * * *` UTC) and requires `CRON_SECRET`.
- **Separate Backend Host Needed?** **No.** All `/api/*` endpoints are stateless and run directly on Vercel via `api/index.ts`. (Note: `vercel.json` requests `maxDuration: 60` for slower combined URL fetch + Hindsight + Groq calls in Problem Analyzer; plans with shorter serverless timeout limits may time out on slow external sites.)

### Steps
1. Push the repository to a GitHub repo (confirm `.env*` files are ignored by `.gitignore`; `firebase-applet-config.json` contains public web client config and should remain tracked).
2. In **Vercel**, click **Add New → Project** and import your GitHub repository.
3. Verify settings match `vercel.json` (`Vite`, build command `npm run build`, output directory `dist`).
4. Add the server-side environment variables listed above (`HINDSIGHT_API_KEY`, `HINDSIGHT_API_URL`, `HINDSIGHT_BANK_ID`, `GROQ_API_KEY`, `GROQ_MODEL`) under **Production** (and **Preview** if desired).
5. Click **Deploy**.
6. Add the resulting `*.vercel.app` domain (and custom domain, if any) to **Firebase Console → Authentication → Settings → Authorized domains**.
7. Verify the live deployment:
   - `GET https://<your-domain>/api/health` returns `{ "ok": true, "service": "nexops-api" }`.
   - Unauthenticated `GET https://<your-domain>/api/integrations/status` returns `401`.
   - Sign in and open **Settings & Integrations** to run live checks for Hindsight and Groq.

---

## Running Locally

```bash
npm install
npm run dev                  # Starts Express + Vite on http://localhost:3000
npm run lint                 # Runs TypeScript type-checking
npx tsx --test tests/nexops.test.ts  # Runs automated backend & security tests
npm run build                # Builds production frontend bundle to dist/
npm start                    # Starts production server on port 3000
```

---

## Guided Before-vs-After Demo Instructions

1. Sign in via Google or Email/Password.
2. On **Overview**, click **Load Synthetic Demo** (all synthetic records are clearly labelled `Demo`).
3. Click **Launch Guided Demo** (or open **Hindsight Memory Center**).
4. Step through:
   - Inspect `payments-api v2.11.4` PgBouncer failure log.
   - **RETAIN** its root cause and verified resolution into the memory bank.
   - Submit the similar upcoming release `payments-api v2.14.0` to production.
   - **RECALL** matching historical memory evidence.
   - Compare the **Without Memory** baseline score vs **With NEXOPS Memory** score and preventive actions.
   - Record the prevented outcome and **RETAIN** the new learning.

---

## Hackathon Compliance & External References (HackWithHyd)

> **Important:** BAND Desktop is a separate hackathon desktop requirement and is **not** embedded inside or integrated into this web application.

- **BAND Desktop Installation:** https://www.band.ai
- **Hindsight Documentation:** https://hindsight.vectorize.io/
- **Hindsight Cloud:** https://ui.hindsight.vectorize.io
- **Hindsight GitHub:** https://github.com/vectorize-io/hindsight
- **Groq:** https://groq.com

### Compliance Checklist
- [ ] Download and install BAND Desktop separately from https://www.band.ai
- [ ] Create a Hindsight Cloud API key at https://ui.hindsight.vectorize.io and add `HINDSIGHT_API_KEY` to server secrets
- [ ] Create a Groq API key at https://console.groq.com and add `GROQ_API_KEY` to server secrets
- [ ] Verify live `RETAIN`, `RECALL`, and `REFLECT` status in **Settings & Integrations**
- [ ] Enable Email/Password provider in Firebase Console if testing email sign-up alongside Google Sign-In

---

## Security Notes

- API keys (`HINDSIGHT_API_KEY`, `GROQ_API_KEY`) are read strictly on the Node.js server from `process.env` and never exposed to client bundles or stored in Firestore.
- All `/api/*` endpoints (except minimal `/api/health`) require a verified Firebase ID token via `Authorization: Bearer <token>`.
- `firestore.rules` enforces strict owner isolation (`request.auth.uid == userId`) with a default-deny catch-all rule. Review and harden field-level rules further before broad production deployment.
