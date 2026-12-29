
<div align="center">

# 🚀 Rwaft

**Autonomous Distributed Web Deployment & AI Application Generation Platform**

[![Architecture: Distributed Microservices](https://img.shields.io/badge/Architecture-Event--Driven%20Microservices-blue.svg)](#-system-architecture)
[![Runtime: Bun & Node.js](https://img.shields.io/badge/Runtime-Bun%20%7C%20Node.js%2020-f472b6.svg)](https://bun.sh)
[![Queue: Redis](https://img.shields.io/badge/Queue-Redis%20BLMOVE-red.svg)](https://redis.io)
[![Storage: Cloudinary CDN](https://img.shields.io/badge/Storage-Cloudinary%20CDN-3b82f6.svg)](https://cloudinary.com)
[![AI Engine: Gemini](https://img.shields.io/badge/AI%20Engine-Gemini-10b981.svg)](https://ai.google.dev)
[![Frontend: Next.js 16](https://img.shields.io/badge/Frontend-Next.js%2016%20(App%20Router)-black.svg)](https://nextjs.org)

<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/4624d7ed-1581-45a0-9114-85e39e807bb5" />

</div>

**Rwaft** is an end-to-end cloud platform and build orchestration system designed to deploy production web applications from two distinct sources:
1. **Public Git Repositories** (React, Vite, Create React App).
2. **Natural Language Prompts** via an autonomous, multi-turn AI coding engine featuring a closed-loop build verification and repair cycle.

The platform is engineered around an **event-driven, queue-based microservices architecture** that decouples frontend user interactions, API ingress, worker sandboxes, and CDN asset delivery.

---
<img width="5227" height="2127" alt="Untitled-2026-07-16-0001 (2)" src="https://github.com/user-attachments/assets/a8b143d8-2686-4478-8517-020a6bc1a6c8" />
<?xml version="1.0" standalone="no"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">


## 📑 Table of Contents

1. [High-Level System Design](#-high-level-system-design)
2. [Detailed Component Architecture](#-detailed-component-architecture)
   - [1. Frontend Layer (Edge Ingress & UI)](#1-frontend-layer-edge-ingress--ui)
   - [2. Backend API Gateway & Dynamic Reverse Proxy](#2-backend-api-gateway--dynamic-reverse-proxy)
   - [3. Redis Asynchronous Message Bus](#3-redis-asynchronous-message-bus)
   - [4. Distributed Build & Compilation Worker](#4-distributed-build--compilation-worker)
   - [5. Autonomous AI Engine with Self-Healing Build Loop](#5-autonomous-ai-engine-with-self-healing-build-loop)
   - [6. Two-Tier Cloud Storage & Asset Distribution](#6-two-tier-cloud-storage--asset-distribution)
3. [Deep-Dive Sequence Diagrams](#-deep-dive-sequence-diagrams)
   - [A. Git Deployment Flow](#a-git-deployment-lifecycle)
   - [B. Prompt-Driven AI Self-Healing Flow](#b-prompt-driven-ai-generation--repair-lifecycle)
   - [C. Edge Asset Serving & Dynamic Resolution](#c-edge-asset-serving--dynamic-resolution)
4. [System Resilience & Fault Tolerance](#-system-resilience--fault-tolerance)
5. [Engineering Decision Log (Trade-offs & Rationale)](#-engineering-decision-log)
6. [Repository & Directory Structure](#-repository--directory-structure)
7. [Environment Variables Reference](#-environment-variables-reference)
8. [Live Build Logs](#-live-build-logs)
9. [Local Development & Quickstart](#-local-development--quickstart)
10. [Production Deployment Guide (Render, Docker & Vercel)](#-production-deployment-guide)

---

## 🏛️ High-Level System Design

The system separates high-frequency user I/O from long-running, CPU-intensive build tasks. Rather than tying up HTTP connections during multi-minute compiles, Rwaft uses an asynchronous worker pattern with atomic state management.

```mermaid
flowchart TB
    subgraph ClientLayer ["Client & Edge Layer"]
        UserBrowser["🌐 User Browser"]
        VercelEdge["▲ Vercel Edge / Next.js UI"]
    end

    subgraph IngressGateway ["API Gateway & Reverse Proxy (backend-services)"]
        ExpressApp["⚡ Express API Gateway"]
        GitCloner["🐙 Git Ingestion Engine"]
        ProxyRouter["🔀 Subdomain / Path Reverse Proxy"]
        CorsGuard["🛡️ CORS & Security Middleware"]
    end

    subgraph MessageBus ["Event Bus & State Store"]
        RedisQueue["📬 Redis Lists (rwaft:deploy / rwaft:prompt)"]
        RedisState["📊 Postgres job status (kv status:*)"]
    end

    subgraph WorkerPool ["Build Services Worker (build-services)"]
        DeployWorker["🔨 Deploy Worker (CRA / Vite Builder)"]
        PromptWorker["🤖 Prompt Worker (AI Scaffolder & Repair Loop)"]
        AIEngine["🧠 Gemini Tool Call Controller"]
        BuildSandbox["📦 Sandboxed Build Filesystem"]
    end

    subgraph StorageLayer ["Cloud Storage & Edge CDN"]
        CloudinaryRaw["☁️ Cloudinary: Raw Source Staging (rwaft/<id>)"]
        CloudinaryDist["🚀 Cloudinary: Production Assets (rwaft-dist/<id>)"]
    end

    %% Interactions
    UserBrowser -->|1. Submit Repo / Prompt| VercelEdge
    VercelEdge -->|2. Direct CORS calls to /deploy & /prompt| ExpressApp
    
    ExpressApp -->|3a. Clone Git Repo| GitCloner
    GitCloner -->|3b. Stage Raw Files| CloudinaryRaw
    ExpressApp -->|4a. Enqueue Task ID| RedisQueue
    ExpressApp -->|4b. Set Status = 'building'| RedisState
    ExpressApp -->|5. Return Instant Deployment URL| UserBrowser

    DeployWorker <-->|6a. BLMOVE Deploy Queue| RedisQueue
    PromptWorker <-->|6b. BLMOVE Prompt Queue| RedisQueue

    DeployWorker -->|7a. Fetch Raw Code| CloudinaryRaw
    DeployWorker -->|7b. Compile & Bundle| BuildSandbox

    PromptWorker -->|8a. Scaffold Template & Call AI| AIEngine
    AIEngine -->|8b. Apply Code Operations| BuildSandbox
    PromptWorker -->|8c. Compile & Auto-Repair TS Errors| BuildSandbox

    DeployWorker -->|9. Upload Dist Bundle| CloudinaryDist
    PromptWorker -->|9. Upload Dist Bundle| CloudinaryDist

    DeployWorker -->|10. Set Status = 'ready'| RedisState
    PromptWorker -->|10. Set Status = 'ready'| RedisState

    UserBrowser -->|11. Access <id>.domain.com| ProxyRouter
    ProxyRouter -->|12. Query Status| RedisState
    ProxyRouter -->|13. Stream Static Assets On-Demand| CloudinaryDist
```

---

## 🔍 Detailed Component Architecture

### 1. Frontend Layer (Edge Ingress & UI)
- **Framework**: Next.js 16 with React 19 and Tailwind CSS v4.
- **Role**: Provides a developer-centric console for configuring Git repos or entering natural language application specifications.
- **Direct API calls**: The browser calls the API origin directly using `NEXT_PUBLIC_BACKEND_URL`, governed by the API's `FRONTEND_ORIGIN` CORS allowlist. Proxying through Next.js rewrites was removed because it risks the edge buffering the Server-Sent Events log stream. No secrets reach the browser either way — the frontend holds no credentials.
- **Live build log**: Subscribes to `GET /logs/:userId` over `EventSource` and renders worker output as it happens.
- **State Polling & Instant Feedback**: Automatically parses the generated deployment URL and displays real-time building state indicators.

### 2. Backend API Gateway & Dynamic Reverse Proxy
- **Framework**: Express on Bun/Node runtime.
- **Endpoints**:
  - `POST /deploy`: Ingests repository URLs, performs shallow clone using `simple-git`, batches raw files into Cloudinary staging storage, records its status in Postgres, pushes to the queue, and returns an immediate response `<id>.<domain>/`.
  - `POST /prompt`: Generates a unique deployment ID, pushes the prompt payload directly to `rwaft:prompt`, and sets status to `building`.
  - `GET /{*splat}` (Wildcard Reverse Proxy):
    - **Subdomain Extraction**: Resolves target deployment ID either from subdomains (`<id>.domain.com`) or fallback path params (`domain.com/<id>/index.html`).
    - **Live State Polling**: If the build is still in progress (`building`), renders a lightweight HTML page with an automatic `<meta http-equiv="refresh" content="3">` tag. If `failed`, returns clean error messaging.
    - **Dynamic Asset Streaming**: Fetches compiled HTML, CSS, JS, SVG, and image assets on-demand from Cloudinary CDN (`rwaft-dist/<id>/...`) and pipes them with proper MIME types and `Content-Disposition: inline`.

### 3. Redis Asynchronous Message Bus
- **Engine**: Redis with atomic list operations (`rPush`, `BLMOVE`) and key expiration. `BLMOVE` moves a claimed job onto a companion `:processing` list, so a worker that dies mid-build leaves the job recoverable instead of losing it; the entry is acknowledged with `lRem` only after the job settles, and orphans are requeued at worker startup.
- **Only queues**: Redis holds the job queues and their schedules (place in line, check watches, token deadlines) and nothing else. Accounts, credits, sessions, statuses, deployments, saved source and build logs live in Postgres (`backend-services/lib/db.ts`) — see [Live Build Logs](#-live-build-logs).
- **Queues**:
  - `rwaft:deploy`: Ingests IDs of Git projects ready for compilation.
  - `rwaft:prompt`: Ingests `{ id, prompt }` payloads for AI generation.
- **Permanent links**: a project's first build gives it its address. When a follow-up change goes live, the worker points that address at the new version (`rwaft.sites`, `lib/sites.ts` in both services) and the proxy serves it from there; while the change builds, or if it fails, the address keeps serving the version before. Every version also answers at its own `<id>`, and the first one at `<id>-v1` once the address has moved on. A generated site's source is kept for 30 days after each build (`SOURCE_TTL_SECONDS`), which is how long it can be changed.
- **Status Registry**: rows `status:<id>` (`queued` | `building` | `ready` | `failed`) in Postgres's expiring key-value table, kept for 24 hours (`STATUS_TTL_SECONDS`).

### 4. Distributed Build & Compilation Worker
- **Lifecycle Management**:
  - Runs continuous polling loops via `BLMOVE` with automated exponential backoff recovery and a bounded block so shutdown stays responsive.
  - **Sandboxing & Isolation**: Each job operates in an isolated temporary directory `builds/<id>`.
  - **Process Management**: Monitors spawned child processes with hard command timeouts (`COMMAND_TIMEOUT_MS`) and overall job timeouts (`JOB_TIMEOUT_MS`).
  - **Resource Reclamation (`releaseJobState`)**: Automatically sweeps and terminates orphan processes, cleans up environment overlays, and deletes build artifacts upon job completion or failure.
- **Framework-Specific Build Adapters**:
  - **Vite**: Seamless modern bundling with TypeScript compilation.
  - **Create React App (CRA)**: Automatic webpack patching to disable Jest-worker parallel Terser minification (preventing node 20+ thread worker crashes), disabling ESLint build blockers, and suppressing source-map overhead.

### 5. AI Engine: Plan → Design Schema → Pages
Generation follows the pattern the open-source app builders converge on (Bolt's single-response artifacts, Dyad's `<dyad-write>` tags, open-lovable's `<file>` blocks, Lovable's "design system first"): the model is handed everything it needs and answers with whole files, instead of exploring the project through tool calls.

1. **Plan** (`lib/plan.ts`, 1 call, runs *during* `npm install`): the request becomes a JSON plan: name, tagline, layout (`site` with header/footer, or `bare` full-screen for games and tools), the page list with ordered sections, shared data notes, and the **design schema** (14 palette roles, a font pair from a vetted Google Fonts list, a radius). Every field is validated; colours are contrast-checked and corrected (≥ 7:1 body text, ≥ 4.5:1 on buttons).
2. **Foundation** (`lib/foundation.ts`, 0 calls): code writes `src/design.ts` (the schema the site reads), Tailwind v4 tokens in `src/index.css` (`bg-primary`, `text-muted-foreground`, `font-heading`, `rounded-ui`), a themed component kit (`Button`, `Card`, `Badge`, `Input`, `Section`), the layout with responsive navigation, and the router.
3. **Pages** (`lib/pages.ts`, 1 call per page, in parallel): each page writer gets the plan, the tokens, the kit's exact imports and the other routes, and returns complete files in `<file path="...">` tags. Raw colours are forbidden, so every page stays on one palette.
4. **Checks** (0 calls unless something is broken): every file is parsed with Bun's TSX parser; invented `lucide-react` icons are aliased to a real one; dangling imports are caught. Only a broken file goes back to the model, alone, with the exact error and position.
5. **Build**: `vite build`; a failure that names a file gets a single-file repair. The agentic tool loop (`generateToolCalls`) remains only as the last resort, and now applies each edit as it makes it.

A one-page game typically costs **2 model calls** (plan + page); a 4-page site costs 5, written concurrently.

### 6. Two-Tier Cloud Storage & Asset Distribution
- **Tier 1 — Source Staging (`rwaft/<id>/`)**: Raw source files are uploaded from Git clones in concurrent chunks (`UPLOAD_BATCH_SIZE = 10`) to Cloudinary raw storage, allowing worker nodes to fetch sources independently of API servers.
- **Tier 2 — Compiled CDN Distribution (`rwaft-dist/<id>/`)**: The built production output (`dist/` or `build/`) is scanned recursively and uploaded with concurrent batching (`UPLOAD_BATCH_SIZE = 8`), ready for edge proxying.

---

## 🔄 Deep-Dive Sequence Diagrams

### A. Git Deployment Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor Developer as User
    participant Front as Frontend (Next.js)
    participant API as Backend Gateway
    participant Redis as Redis Queue
    participant DB as Postgres
    participant Cloud as Cloudinary
    participant Worker as Build Worker

    Developer->>Front: Enter GitHub Repo URL
    Front->>API: POST /deploy { url }
    API->>API: Generate Unique ID (e.g. "a1b2c3d4")
    API->>API: Git Clone into Temp Sandbox
    API->>Cloud: Upload Raw Files to rwaft/a1b2c3d4/* (Batched)
    API->>API: Remove Local Git Clone
    API->>DB: status:a1b2c3d4 = "building"
    API->>Redis: RPUSH rwaft:deploy "a1b2c3d4"
    API-->>Front: 200 OK { id, url: "http://a1b2c3d4.domain.com" }
    Front-->>Developer: Show Loading / Status Screen

    Worker->>Redis: BLMOVE rwaft:deploy -> :processing
    Redis-->>Worker: "a1b2c3d4"
    Worker->>Cloud: Download Raw Files to Sandbox
    Worker->>Worker: npm install --legacy-peer-deps
    Worker->>Worker: Apply CRA/Vite compatibility patches
    Worker->>Worker: npm run build
    Worker->>Cloud: Upload dist/ to rwaft-dist/a1b2c3d4/*
    Worker->>DB: status:a1b2c3d4 = "ready"
    Worker->>Worker: Cleanup local builds/a1b2c3d4
```

### B. Prompt-Driven AI Generation & Repair Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor Developer as User
    participant Front as Frontend (Next.js)
    participant API as Backend Gateway
    participant Redis as Redis Queue
    participant DB as Postgres
    participant Worker as Build Worker
    participant AI as Gemini
    participant Cloud as Cloudinary

    Developer->>Front: "Build an interactive Kanban board in Dark Mode"
    Front->>API: POST /prompt { prompt }
    API->>API: Generate ID ("k9x2m1p0")
    API->>DB: status:k9x2m1p0 = "building"
    API->>Redis: RPUSH rwaft:prompt { id, prompt }
    API-->>Front: 200 OK { id, url }

    Worker->>Redis: BLMOVE rwaft:prompt -> :processing
    Redis-->>Worker: { id: "k9x2m1p0", prompt }
    Worker->>Worker: Scaffold Vite + React 19 + TS Template
    Worker->>AI: generateToolCalls(prompt, fileTree)
    AI-->>Worker: Tool Operations (Write / Patch / Add packages)
    Worker->>Worker: Apply operations to filesystem

    loop Build & Repair Loop (Up to 6 Attempts)
        Worker->>Worker: npm run build
        alt Build Succeeded
            Worker->>Worker: Break loop
        else Build Failed
            Worker->>Worker: Parse compiler diagnostic errors
            Worker->>AI: Send Diagnostics & Request Multi-File Fix
            AI-->>Worker: Targeted File Patches
            Worker->>Worker: Apply Patches
        end
    end

    Worker->>Cloud: Upload dist/ to rwaft-dist/k9x2m1p0/*
    Worker->>DB: status:k9x2m1p0 = "ready"
    Worker->>Worker: releaseJobState("k9x2m1p0")
```

### C. Edge Asset Serving & Dynamic Resolution

```mermaid
sequenceDiagram
    autonumber
    actor User as Visitor
    participant Gateway as Backend Reverse Proxy
    participant Redis as Postgres Status
    participant Cloud as Cloudinary CDN

    User->>Gateway: GET http://a1b2c3d4.domain.com/index.html
    Gateway->>Gateway: Extract Subdomain: "a1b2c3d4"
    Gateway->>Redis: SELECT status:a1b2c3d4

    alt Status == "building"
        Redis-->>Gateway: "building"
        Gateway-->>User: 202 Accepted (HTML with <meta http-equiv="refresh" content="3">)
    else Status == "failed"
        Redis-->>Gateway: "failed"
        Gateway-->>User: 503 Service Unavailable ("Deployment failed")
    else Status == "ready"
        Redis-->>Gateway: "ready"
        Gateway->>Cloud: Fetch rwaft-dist/a1b2c3d4/index.html
        Cloud-->>Gateway: Raw HTML Binary Buffer
        Gateway-->>User: 200 OK (Content-Type: text/html, inline stream)
    end
```

---

## 🛡️ System Resilience & Fault Tolerance

| Threat / Failure Mode | Architectural Mitigation |
| :--- | :--- |
| **Worker Process Crash** | Workers are wrapped in `runWorkerForever` with exponential backoff (2s → 30s) ensuring automatic loop recovery without restarting the container. |
| **Infinite Build Loops / Deadlocks** | Command executions enforce `COMMAND_TIMEOUT_MS` (60s default). Entire jobs enforce `JOB_TIMEOUT_MS` (10m default) managed via `AbortController` and `Promise.race`. |
| **Memory / Zombie Process Leaks** | `releaseJobState` explicitly tracks and kills child processes associated with each project directory upon termination and clears per-job environment overlays. |
| **Path Traversal Attacks** | The AI sandbox enforces `safePath()` boundary checks, throwing strict exceptions if any tool tries to read or write files outside `builds/<id>`. |
| **Terser Minification Thread Crashes** | Automated regex patcher (`disableCraParallelMinification`) rewrites Webpack configurations inside CRA `node_modules` before builds run. |
| **TypeScript / Build Errors in AI Prompts** | Closed-loop heuristic classifier feeds compiler error stacks back into the AI provider, repairing syntax and type discrepancies across up to 6 iterations. |
| **Graceful Container Termination** | Each image runs `tini` as PID 1 so `SIGTERM` reaches the app. The API drains open connections; the worker finishes its current job, flushes logs, and leaves unfinished work on the `:processing` list for recovery. |

---

## 💡 Engineering Decision Log

### Why Bun + Node.js Dual Runtime?
- **Bun**: Used as the primary runtime for both backend and worker services because of its native TypeScript execution (no transpilation step or ts-node overhead), instant startup times, and high-throughput HTTP handling.
- **Node.js + npm**: Kept in the container environment because external React repositories, Create React App scripts, and Vite builds require standard Node.js APIs and npm ecosystem compatibility.

### Why Redis Queues instead of HTTP Webhooks?
Direct HTTP worker invocation suffers from timeout vulnerabilities during long installs. Redis `BLMOVE` creates a **pull-based worker architecture** where workers consume tasks at their own capacity. If traffic spikes, jobs queue cleanly in Redis without dropping connections or overloading CPU.

### Why Cloudinary for Static Artifact Storage?
Cloudinary acts as both an object store and an edge CDN. Storing compiled assets under `rwaft-dist/<id>/` allows the reverse proxy to stream files dynamically with automatic gzip/brotli compression and global edge caching without maintaining dedicated S3/GCS buckets.

---

## 📂 Repository & Directory Structure

```
rwaft/
├── backend-services/                 # Express API gateway & deployment proxy
│   ├── lib/
│   │   ├── cloudinary.ts             # Cloudinary client & asset URL resolution
│   │   ├── constants.ts              # Queue/key names shared with the worker
│   │   ├── logstream.ts              # Per-user SSE from Postgres log_events
│   │   ├── middleware.ts             # CORS allowlist & security headers
│   │   ├── ratelimit.ts              # In-memory per-user/IP rate limiting
│   │   ├── db.ts                     # Postgres: schema, queries, expiring key-value
│   │   ├── redis.ts                  # Lazy, self-healing Redis connection (queues only)
│   │   ├── upload.ts                 # Cloudinary uploader
│   │   └── utils.ts                  # CSPRNG ids, repo URL validation, file crawler
│   ├── index.ts                      # Routes: /deploy /prompt /logs /status /session + site proxy
│   └── package.json
│
├── build-services/                   # Asynchronous build & AI generation worker
│   ├── lib/
│   │   ├── ai.ts                     # Gemini tool declarations & response parser
│   │   ├── config.ts                 # Redis & Cloudinary config, shared queue names
│   │   ├── helper.ts                 # Recursive file crawler
│   │   ├── joblog.ts                 # Per-user log pub/sub (AsyncLocalStorage job context)
│   │   ├── run.ts                    # Process-group-safe runner; install/build timeouts
│   │   ├── tools.ts                  # Sandboxed file operations & process tracking
│   │   └── upload.ts                 # Cloudinary distribution uploader
│   ├── index.ts                      # Reliable deploy/prompt queues with AI auto-repair loop
│   └── package.json
│
├── frontend/                         # Next.js web console
│   ├── app/
│   │   ├── layout.tsx                # Root layout & fonts
│   │   ├── page.tsx                  # Deployment console + live build log
│   │   └── globals.css               # Design system
│   ├── lib/
│   │   ├── config.ts                 # Backend origin resolution
│   │   ├── useBuildLogs.ts           # EventSource subscription & de-duplication
│   │   └── useUserId.ts              # Per-visitor id, issued once and persisted
│   ├── next.config.ts                # Security headers (API is called directly)
│   └── package.json
│
├── .github/workflows/
│   └── docker-publish.yml            # CI: builds and pushes both images
├── Dockerfile.api                    # API image (Bun + git, non-root)
├── Dockerfile.worker                 # Worker image (Bun + Node/npm + git, non-root)
├── render.yaml                       # Render blueprint: API + worker + Redis
├── vercel.json                       # Frontend deployment settings
├── .dockerignore                     # Build context exclusions
└── README.md                         # System documentation
```

---
## ⚙️ Environment Variables Reference

Copy the `.env.example` in each service directory and fill it in. Real `.env`
files are git-ignored and are excluded from Docker images.

### API (`backend-services`)

| Variable | Type | Required | Description | Default |
| :--- | :---: | :---: | :--- | :--- |
| `REDIS_URL` | `string` | **Yes** | Redis connection URI, for the job queues (local, Upstash, Render Key Value) | — |
| `DATABASE_URL` | `string` | **Yes** | Postgres connection URI (local, Neon): accounts, credits, sessions, deployments, saved source, logs | — |
| `DB_SCHEMA` | `string` | No | Schema for rwaft's tables, created on first use | `rwaft` |
| `CLOUDINARY_CLOUD_NAME` | `string` | **Yes** | Cloudinary account name | — |
| `CLOUDINARY_API_KEY` | `string` | **Yes**\* | Cloudinary API key (signed uploads) | — |
| `CLOUDINARY_API_SECRET` | `string` | **Yes**\* | Cloudinary API secret | — |
| `CLOUDINARY_UPLOAD_PRESET` | `string` | No | Unsigned-upload preset, \*used instead of key/secret | — |
| `FRONTEND_ORIGIN` | `string` | **Yes** (prod) | Comma-separated exact browser origins allowed to call this API *cross-origin*. **No wildcard default in production** — unset means every cross-origin browser request is blocked. Same-origin requests are always allowed, so a deployed site can load its own assets without being listed here | dev localhost origins |
| `PUBLIC_BASE_URL` | `string` | **Yes** (prod) | Externally reachable URL of this service; deployment URLs are built from it | request host |
| `PORT` | `number` | No | HTTP port (the platform usually injects this) | `3000` |
| `DEPLOYMENT_DOMAIN` | `string` | No | Root domain for subdomain-style deployment URLs | — |
| `DEPLOYMENT_WILDCARD` | `bool` | No | Set `true` **only** with real wildcard DNS + wildcard TLS. Otherwise URLs stay path-based | `false` |
| `SITE_BADGE` | `bool` | No | Adds a "Made with rwaft" corner link, to the first `FRONTEND_ORIGIN` with `?ref=badge`, to every hosted page as it is served. `false` leaves pages untouched | `true` |
| `DEPLOY_RATE_LIMIT` | `number` | No | `/deploy` requests per account/IP per hour | `5` free, `20` with `PROD=true` |
| `PROMPT_RATE_LIMIT` | `number` | No | `/prompt` requests per account/IP per hour. Keep it above `SIGNUP_TOKENS`, or new users are rate-limited before they can spend their free credits | `3` free, `20` with `PROD=true` |
| `ALLOWED_REPO_HOSTS` | `string` | No | Hosts `/deploy` may clone from; `*` allows any public host | `github.com,gitlab.com,bitbucket.org` |
| `MAX_PROMPT_CHARS` | `number` | No | Longest accepted prompt | `8000` |
| `JSON_BODY_LIMIT` | `string` | No | Max request body size | `64kb` |
| `STATUS_TTL_SECONDS` | `number` | No | How long deployment status is retained | `86400` |
| `SSE_HISTORY_LIMIT` | `number` | No | Log events replayed to a reconnecting browser | `300` |
| `TRUST_PROXY_HOPS` | `number` | No | Proxy hops to trust for client IP and protocol | `1` |
| `PROD` | `bool` | No | `true` meters builds: Google sign-in required, each build costs tokens, failed builds are refunded. `false` keeps every build free and anonymous use working | `false` |
| `GOOGLE_CLIENT_ID` | `string` | **Yes** (`PROD=true`) | OAuth Web client ID. Add each frontend origin under *Authorized JavaScript origins*. Sign-in is hidden without it | — |
| `DEPLOY_TOKEN_COST` / `PROMPT_TOKEN_COST` | `number` | No | Credits charged per repo deploy / prompt build (one message) | `1` / `1` |
| `SIGNUP_TOKENS` | `number` | No | Credits granted once when an account is created | `2` |
| `DODO_PAYMENTS_API_KEY` / `DODO_PAYMENTS_WEBHOOK_KEY` | `string` | No | Enable **Buy credits** (with `DODO_PRODUCTS`). Webhook endpoint: `<PUBLIC_BASE_URL>/billing/webhook` (`payment.succeeded`) | — |
| `DODO_PAYMENTS_ENVIRONMENT` | `string` | No | `test_mode` or `live_mode`; must match the key's prefix | `test_mode` |
| `DODO_PRODUCTS` | `string` | No | Pack id → Dodo one-time product id, e.g. `starter:pdt_…,builder:pdt_…`. Packs without one are hidden | — |
| `TOKEN_PACKS` | `string` | No | `id:tokens:price-in-cents`, comma separated | `starter:50:500,builder:150:1200,studio:400:2800` |
| `BILLING_CURRENCY` | `string` | No | Currency pack prices are displayed in; match the Dodo products | `usd` |

### Build worker (`build-services`)

| Variable | Type | Required | Description | Default |
| :--- | :---: | :---: | :--- | :--- |
| `REDIS_URL` | `string` | **Yes** | Same Redis instance as the API | — |
| `DATABASE_URL` | `string` | **Yes** | Same Postgres database as the API | — |
| `CLOUDINARY_*` | `string` | **Yes** | Same Cloudinary settings as the API | — |
| `GEMINI_API_KEY` | `string` | **Yes**† | Google Gemini key. `GEMINI_API_KEY1`…`9` add rotation across free-tier keys | — |
| `AI_MODEL` | `string` | No | Preferred Gemini model | `gemini-3.8-flash` |
| `BUILD_ROOT` | `string` | No | Scratch space for user builds — keep this off the app directory | `<tmp>/rwaft-builds` |
| `INSTALL_TIMEOUT_MS` | `number` | No | Timeout for `npm install` | `600000` (10 min) |
| `BUILD_TIMEOUT_MS` | `number` | No | Timeout for `npm run build` | `600000` (10 min) |
| `COMMAND_TIMEOUT_MS` | `number` | No | Timeout for one-off commands the AI runs | `120000` (2 min) |
| `JOB_TIMEOUT_MS` | `number` | No | Hard ceiling for one complete job | `900000` (15 min) |
| `MAX_BUILD_REPAIRS` | `number` | No | AI repair attempts before a build is failed | `6` |
| `PORT` | `number` | No | Only set if the host requires an open port; enables a `/health` probe | unset |

† A Gemini key is required for the `/prompt` flow.

### Frontend (`frontend`)

| Variable | Type | Required | Description | Default |
| :--- | :---: | :---: | :--- | :--- |
| `NEXT_PUBLIC_BACKEND_URL` | `string` | **Yes** (prod) | Origin of the API. Inlined at build time, so it must be set **before** the production build runs. There is no hardcoded production fallback. The home page also reads `/auth/config` from it (hourly) to render pricing for search engines | dev `http://localhost:3000` |
| `NEXT_PUBLIC_SITE_URL` | `string` | No | Canonical origin for canonical links, Open Graph, sitemap and robots | `https://rwaft.live` |
| `NEXT_PUBLIC_CONTACT_X` | `string` | No | X handle for privacy and support requests, shown in the footer and on `/privacy` and `/terms` | `soumya_7708` |
| `NEXT_PUBLIC_SOURCE_REPO_URL` | `string` | No | Public source repository, named in the Organization `sameAs`; empty leaves it out | `https://github.com/nios-x/rwaft` |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` / `NEXT_PUBLIC_BING_SITE_VERIFICATION` | `string` | No | Search Console / Bing Webmaster ownership tags | — |

---

## 🎟️ Accounts, Tokens & the Build Line

- **Sign-in.** The browser gets a Google ID token from Google Identity Services and posts it to `POST /auth/google`. The API verifies it against Google's published keys (signature, issuer, audience, expiry, verified email), creates the account on first sign-in (a row in `rwaft.accounts`), and returns an opaque session token. Only the token's SHA-256 is stored.
- **Metering (`PROD=true`).** `/deploy` and `/prompt` require a session and atomically deduct tokens (one transaction, after any weekly top-up that is due) before any work starts, so two tabs cannot spend the same balance. The charge rides on the job; if the build fails, the worker refunds it exactly once per job, even if a crash makes the job run twice. `PROD=false` skips all of this.
- **Buying tokens.** `POST /billing/checkout` creates a Dodo Payments Checkout Session for the pack's Dodo product and the browser is redirected to Dodo. Tokens are credited only from the signed `payment.succeeded` webhook (Standard Webhooks signature), at most once per payment, with the amount taken from the server's own pack map rather than the payload. All provider-specific code lives in `backend-services/lib/billing.ts`.
- **Place in line.** A worker works on `JOB_CONCURRENCY` jobs at once (3), and runs `BUILD_CONCURRENCY` installs or bundlers at once across them (1); a repository deploy runs alone, because its scripts are someone else's code. Every job joins a shared sorted set when it is queued and leaves it when its build starts, so `GET /queue/:id` returns its position, how many are waiting and how many are running. The console and the "still building" page both show it.
- **Granting tokens by hand:** `update rwaft.accounts set tokens = tokens + 50 where id = 'g-<google-sub>';`

---

## 📡 Live Build Logs

Build output streams from the worker to the browser in near real time, isolated
per user.

```
worker jobLog()
      │  buffered, one insert per batch (≤ every 250 ms)
      ▼
Postgres rwaft.log_events             (newest 500 per user, 24h)
      │  one poller per user (1 s), only while someone is watching
      ▼
API    GET /logs/:userId             (Server-Sent Events)
      ▼
Browser EventSource → live console
```

**How a user is identified.** On first visit the browser calls `GET /session`,
which returns a unique id (`u-` + 128 random bits). It is kept in
`localStorage`, sent with every `/deploy` and `/prompt` request, and carried
through the queue payload to the worker. The worker writes every event under
that id, so one person's build output is never visible in another's console.

**Design notes**

- **SSE, not WebSockets** — the traffic is one-way, it passes through ordinary
  HTTP proxies, and `EventSource` reconnects on its own.
- **History replay** — each connection replays recent events before following
  new ones, so a refresh or a dropped connection mid-build resumes
  instead of showing an empty console. Duplicates are expected and the client
  de-dupes on the server-assigned `jobId:seq`.
- **One poller per user** — every open stream for a user shares one poller,
  which stops when the last one closes, so an idle database can suspend.
- **Batched writes** — a build can print thousands of npm lines; they are
  written in batches rather than one request per line.
- **Best-effort** — a log write failure never fails a build.

| Endpoint | Purpose |
| :--- | :--- |
| `GET /session` | Issue a new user id |
| `GET /logs/:userId` | SSE stream of that user's build log |
| `DELETE /logs/:userId` | Clear that user's retained history |
| `GET /status/:id` | Poll a deployment's status (fallback when SSE is unavailable) |

---

## 🚀 Local Development & Quickstart

### Prerequisites
- **[Bun](https://bun.sh)** (v1.1+) — runs the API and worker
- **[Node.js](https://nodejs.org)** (v20+) and npm — the worker shells out to npm to build user projects
- **[Git](https://git-scm.com)**
- **[Redis](https://redis.io)** locally or on Upstash, for the job queues
- **[Postgres](https://www.postgresql.org)** locally or on Neon, for everything else
- **Cloudinary** credentials, and a **Gemini** API key

### Step 1: Clone
```bash
git clone https://github.com/nios-x/rwaft.git
cd rwaft
```

### Step 2: Start Redis
```bash
docker run -d -p 6379:6379 --name rwaft-redis redis:alpine
```

### Step 3: Configure environment
```bash
cp backend-services/.env.example backend-services/.env
cp build-services/.env.example  build-services/.env
cp frontend/.env.example        frontend/.env.local
```
Then fill in the Cloudinary and AI keys.

### Step 4: Run the three services

**Terminal 1 — API:**
```bash
cd backend-services && bun install && bun run dev
```

**Terminal 2 — build worker:**
```bash
cd build-services && bun install && bun run dev
```

**Terminal 3 — frontend:**
```bash
cd frontend && npm install && npm run dev
```

Visit **[http://localhost:3001](http://localhost:3001)**.

---

## 🚢 Production Deployment Guide

The API and the build worker are **separate services**. They have very different
resource profiles — the API is idle and latency-sensitive, the worker pegs a CPU
for minutes and needs disk — so they must scale and restart independently.

### Option 1: Render Blueprint (recommended)

[`render.yaml`](render.yaml) provisions all three resources at once: the API
(web service), the worker (background worker), and the Redis they share.

1. Push the repository to GitHub.
2. In Render, choose **New → Blueprint** and point it at the repo.
3. Render prompts for the secrets marked `sync: false` (Cloudinary, AI keys,
   `PUBLIC_BASE_URL`, `FRONTEND_ORIGIN`).
4. Deploy.

> **Redis naming:** Render renamed managed Redis to *Key Value*. If your account
> rejects `type: keyvalue`, change the three marked lines in `render.yaml` to
> `redis` — it is the same resource under its older name.

> **Worker sizing:** the worker runs real `npm install` and bundler builds. The
> free and starter tiers get OOM-killed part way through; `render.yaml` requests
> `standard` for that reason.

### Option 2: Docker

**Whole stack locally** (Redis, API, worker, frontend) with Docker Compose. It reads secrets from `backend-services/.env` and `build-services/.env` and points both services at its own Redis:

```bash
docker compose up --build             # free mode: http://localhost:3001
PROD=true docker compose up --build   # metered: Google sign-in + tokens
```

**Individual images**, built from the repository root:

```bash
docker build -f Dockerfile.api    -t rwaft-api .
docker build -f Dockerfile.worker -t rwaft-worker .

docker run -d -p 3000:3000 \
  -e REDIS_URL="rediss://..." \
  -e CLOUDINARY_CLOUD_NAME="..." \
  -e CLOUDINARY_API_KEY="..." \
  -e CLOUDINARY_API_SECRET="..." \
  -e PUBLIC_BASE_URL="https://api.example.com" \
  -e FRONTEND_ORIGIN="https://your-app.vercel.app" \
  --name rwaft-api rwaft-api

docker run -d \
  -e REDIS_URL="rediss://..." \
  -e CLOUDINARY_CLOUD_NAME="..." \
  -e CLOUDINARY_API_KEY="..." \
  -e CLOUDINARY_API_SECRET="..." \
  -e GEMINI_API_KEY="..." \
  --name rwaft-worker rwaft-worker
```

Both images run as a non-root user and use `tini` as PID 1 so `SIGTERM`
reaches the app and graceful shutdown actually runs.

### Option 3: Frontend on Vercel

1. **Add New Project** → import the repo.
2. **Root Directory**: `frontend`. Framework preset: Next.js.
3. **Environment Variables**: set `NEXT_PUBLIC_BACKEND_URL` to the API's public
   URL. This is inlined at build time, so it must be set *before* the build.
4. Deploy, then add the resulting Vercel URL to the API's `FRONTEND_ORIGIN`.

The browser calls the API directly rather than through Next.js rewrites, so the
API's CORS allowlist is what grants access — and the SSE log stream is not at
risk of being buffered by an edge proxy.

### Deployment URL shapes

| Mode | URL | Requirements |
| :--- | :--- | :--- |
| **Path-based** (default) | `https://api.example.com/<id>/` | none — works on `*.onrender.com` |
| **Subdomain** (opt-in) | `https://<id>.example.com/` | custom domain with **wildcard DNS** *and* **wildcard TLS** |

Path-based is the default because `*.onrender.com` provides neither wildcard DNS
nor a wildcard certificate, so subdomain URLs would simply not resolve. The API
passes the resulting asset base path to the worker, which applies it at build
time (Vite `--base`, CRA `PUBLIC_URL`) — otherwise a site served under `/<id>/`
would request its bundles from `/assets/...` and render a blank page.

### Production checklist

- [ ] `FRONTEND_ORIGIN` lists your exact frontend origin(s) — never `*`
- [ ] `PUBLIC_BASE_URL` is the API's externally reachable URL
- [ ] `NEXT_PUBLIC_BACKEND_URL` set in Vercel **before** the build
- [ ] Redis `maxmemory-policy` is `noeviction` — queues and in-flight jobs must
      not be evicted under memory pressure
- [ ] Rate limits reviewed: every `/deploy` and `/prompt` starts a real build,
      and prompts spend AI credits
- [ ] Worker plan has enough RAM and CPU for a real `npm install`
- [ ] Real `.env` files are not committed (they are git-ignored and
      `.dockerignore`d)
- [ ] **Google sign-in:** API `GOOGLE_CLIENT_ID` is the *Client ID*
      (`…apps.googleusercontent.com`), never the `GOCSPX-…` secret, and every
      console origin is listed under the OAuth client's **Authorized
      JavaScript origins**: `https://rwaft.live`, `https://rwaft.vercel.app`,
      and for local work both `http://localhost` and `http://localhost:3001`.
      A missing origin shows the button but fails with *"The given origin is
      not allowed for the given client ID"* in the browser console
- [ ] **OAuth consent screen** is *In production* (in *Testing*, only listed
      test users can sign in) with the home page, `https://rwaft.live/privacy`
      and `https://rwaft.live/terms` filled in. The `openid email profile`
      scopes need no Google verification
- [ ] **Legal pages** reviewed: `/privacy` and `/terms` are a starting point
      written from what the code does, not legal advice; set
      `NEXT_PUBLIC_CONTACT_X` so they name an account whose DMs are open
- [ ] **Search:** submit `https://rwaft.live/sitemap.xml` in Google Search
      Console and Bing Webmaster Tools (verify via DNS or the
      `NEXT_PUBLIC_*_SITE_VERIFICATION` variables)
- [ ] **Credits:** `PROD=true` on the API *after* sign-in works (with no
      client ID nobody can sign in, so nobody can build); defaults are 2 free
      credits and 1 per message (`SIGNUP_TOKENS`, `PROMPT_TOKEN_COST`)
- [ ] **Recharge:** one Dodo one-time product per pack (same price as
      `TOKEN_PACKS`), `DODO_PAYMENTS_API_KEY` + `DODO_PAYMENTS_WEBHOOK_KEY` +
      `DODO_PRODUCTS` set, `DODO_PAYMENTS_ENVIRONMENT=live_mode` with a live
      key, and a Dodo webhook for `payment.succeeded` pointing at
      `<PUBLIC_BASE_URL>/billing/webhook`; until then the recharge panel shows
      the packs as "Soon"
- [ ] `ALLOW_TEST_CREDITS` is **unset** in production (it mints free credits;
      it also switches itself off once Dodo is configured)
- [ ] **Worker AI keys:** `GEMINI_API_KEY` plus as many `GEMINI_API_KEY1…8` as
      you have; calls rotate across them round robin
- [ ] **Wildcard hosting:** `*.rwaft.live` DNS points at the API and is
      added as a custom domain on it, with `DEPLOYMENT_WILDCARD=true`
- [ ] **CI** (`.github/workflows/ci.yml`) is green before merging: Render and
      Vercel deploy `main` immediately

---

## 📜 License

Distributed under the **MIT License**. See `LICENSE` for more information.
