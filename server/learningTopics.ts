import type { ExplanationMode } from '../shared/types.ts';

export interface LearningTopic {
  id: string;
  title: string;
  triggers: RegExp;
  definition: string;
  whyUsed: string;
  howItWorks: string;
  realWorldExample: string;
  practicalExample: string;
  keyTerms: string[];
  advancedNote: string;
}

export const LEARNING_TOPICS: LearningTopic[] = [
  {
    id: 'devops',
    title: 'DevOps',
    triggers: /\b(what is devops|explain devops|devops\??$)\b/i,
    definition:
      'DevOps is the combination of practices and tools that help software developers (Dev) and operations teams (Ops) build, test, release, and monitor software reliably together.',
    whyUsed:
      'Without DevOps, code that works on a student laptop often breaks in production because testing, packaging, and deployment are done manually and inconsistently.',
    howItWorks:
      'Teams write code in version control, run automated tests on every change, deploy automatically through repeatable pipelines, and monitor live health to catch issues early.',
    realWorldExample:
      'Think of a restaurant kitchen (developers) and delivery crew (operations) working from one shared order screen instead of shouting notes across a wall.',
    practicalExample:
      'Every time you push to GitHub, an automated workflow runs `npm run build` and deploys your site to Vercel without manual zip uploads.',
    keyTerms: ['Pipeline', 'Automation', 'Monitoring', 'Rollback'],
    advancedNote:
      'Modern DevOps emphasizes infrastructure-as-code (IaC), immutable artifacts, DORA metrics (deployment frequency, lead time, CFR, MTTR), observability (logs/metrics/traces), and progressive delivery (canary/blue-green).',
  },
  {
    id: 'cicd',
    title: 'CI/CD',
    triggers: /\b(what is ci\/?cd|explain ci\/?cd|continuous integration|continuous delivery|ci\/?cd\??$)\b/i,
    definition:
      'CI/CD stands for Continuous Integration (automatically checking and building new code) and Continuous Delivery/Deployment (automatically releasing verified code to users).',
    whyUsed:
      'It catches broken imports, failing tests, and build errors within minutes instead of discovering them right before a live launch.',
    howItWorks:
      '1. You push code to GitHub. 2. CI installs dependencies, runs lint/tests, and builds the app. 3. If checks pass, CD publishes the build to staging or production.',
    realWorldExample:
      'An automated factory inspection belt that tests every phone before boxing and shipping it.',
    practicalExample:
      'In this NEXOPS project, pushing to `main` triggers Vercel to run `npm run build` and publish `dist/` plus `api/index.ts`.',
    keyTerms: ['Build', 'Automated Test', 'Staging', 'Production'],
    advancedNote:
      'Harden CI/CD with pinned dependency locks, least-privilege OIDC deployment tokens, branch protection checks, environment-scoped secrets, and automated smoke tests with rollback gates.',
  },
  {
    id: 'git',
    title: 'Git',
    triggers: /\b(what is git|explain git|git\??$)\b/i,
    definition:
      'Git is a version-control tool that records snapshots (commits) of your project code over time so you can undo mistakes and collaborate safely.',
    whyUsed:
      'It prevents losing working code and avoids renaming folders like `project-final-v2-really-final`.',
    howItWorks:
      'You edit files, stage changes (`git add`), save a snapshot (`git commit`), and share branches (`git push` / `git pull`).',
    realWorldExample:
      'Like save checkpoints in a video game — you can always reload a working state if a new experiment breaks things.',
    practicalExample:
      '`git status` shows modified files, `git commit -m "fix login"` saves a checkpoint, and `git log` lists your history.',
    keyTerms: ['Commit', 'Branch', 'Merge', 'Repository'],
    advancedNote:
      'Git stores content-addressed DAG objects (blobs, trees, commits). Use feature branches, atomic commits, `git bisect` to isolate regressions, and keep secrets out of history via `.gitignore` and secret scanning.',
  },
  {
    id: 'github',
    title: 'GitHub',
    triggers: /\b(what is github|explain github|github\??$)\b/i,
    definition:
      'GitHub is a cloud platform that hosts Git repositories online so teams can back up code, review changes, track issues, and automate deployments.',
    whyUsed:
      'Git runs locally on your computer; GitHub gives your project a shared home on the internet that connects directly to tools like Vercel.',
    howItWorks:
      'You push your local Git commits to a GitHub repository. Teammates open Pull Requests to review diffs before merging into `main`.',
    realWorldExample:
      'Google Drive for code — with line-by-line review history and issue checklists built in.',
    practicalExample:
      'Connecting your GitHub repo to Vercel lets every push automatically trigger a fresh HTTPS deployment.',
    keyTerms: ['Pull Request (PR)', 'Issue', 'Fork', 'GitHub Actions'],
    advancedNote:
      'Protect default branches with required status checks, CODEOWNERS reviews, Dependabot alerts, and secret push protection. Never commit `.env` files or service account keys.',
  },
  {
    id: 'api',
    title: 'API',
    triggers: /\b(what is an? api|explain api|api\??$)\b/i,
    definition:
      'An API (Application Programming Interface) is a structured way for two software programs to talk to each other over rules and endpoints.',
    whyUsed:
      'It lets your browser frontend safely ask a backend server for data, AI analysis, or saved records without exposing secrets or database internals.',
    howItWorks:
      'The client sends an HTTP request (such as `POST /api/problem/analyze`) with JSON data and an auth header. The server validates it, runs logic, and returns a JSON response.',
    realWorldExample:
      'A restaurant waiter who carries your order to the kitchen and brings back the meal — you do not walk into the kitchen yourself.',
    practicalExample:
      '`GET /api/health` checks whether the NEXOPS backend is alive and returns `{ "ok": true, "service": "nexops-api" }`.',
    keyTerms: ['Endpoint', 'HTTP Status Code', 'JSON', 'Request/Response'],
    advancedNote:
      'Design APIs with explicit schema validation (Zod), idempotency for writes, fail-closed bearer authentication, rate limiting, timeouts, and structured error codes (400/401/403/422/429/500).',
  },
  {
    id: 'backend',
    title: 'Backend',
    triggers: /\b(what is a? ?backend|explain backend|backend\??$)\b/i,
    definition:
      'The backend is the server-side part of an application that users do not see directly. It verifies identity, protects secret API keys, applies rules, and talks to databases or AI providers.',
    whyUsed:
      'Anything sent to a user browser can be inspected by anyone. Keeping AI calls, tokens, and security checks on the backend protects your app and users.',
    howItWorks:
      'In NEXOPS, Express routes in `server/routes.ts` (and `api/index.ts` on Vercel) receive requests, verify Firebase ID tokens, call Groq/Hindsight securely, and send clean JSON back.',
    realWorldExample:
      'The bank vault and teller verification desk behind the ATM screen.',
    practicalExample:
      'When you analyze a problem, the frontend calls `/api/problem/analyze` so your server-side `GROQ_API_KEY` never leaves the server.',
    keyTerms: ['Server', 'Middleware', 'API Route', 'Authorization'],
    advancedNote:
      'Stateless serverless handlers (`api/index.ts`) should avoid in-memory persistent state, enforce request size/timeout budgets, apply SSRF defenses on outbound fetches, and scrub secrets from structured logs.',
  },
  {
    id: 'frontend',
    title: 'Frontend',
    triggers: /\b(what is a? ?frontend|explain frontend|frontend\??$)\b/i,
    definition:
      'The frontend is the visual, interactive part of a website that runs inside the user browser — buttons, forms, charts, layouts, and animations.',
    whyUsed:
      'It turns raw backend data and AI analysis into an experience people can understand and use easily on desktop or mobile.',
    howItWorks:
      'Built with React, TypeScript, and Tailwind CSS, Vite compiles `src/` into static HTML, JS, and CSS files in `dist/` that browsers download and run.',
    realWorldExample:
      'The dashboard, steering wheel, and gauges of a car — everything you see and touch while driving.',
    practicalExample:
      'The Problem Analyzer form, Beginner/Advanced toggle buttons, and Markdown export button all live in `src/components/ProblemAnalyzerView.tsx`.',
    keyTerms: ['DOM', 'Component', 'State', 'Bundle'],
    advancedNote:
      'Never embed server secrets in frontend code or `VITE_*` variables. Guard dynamic URLs against unsafe schemes, rely on framework text escaping (no raw HTML injection), and handle loading/empty/error states explicitly.',
  },
  {
    id: 'cloud-deployment',
    title: 'Cloud Deployment',
    triggers: /\b(what is cloud deployment|explain cloud deployment|cloud deployment\??$|what is deployment)\b/i,
    definition:
      'Cloud deployment means publishing your application to internet-connected servers managed by a cloud provider (such as Vercel) so anyone worldwide can open it via HTTPS.',
    whyUsed:
      'Running on `localhost:3000` only works on your laptop. Cloud deployment makes your app publicly reachable, reliable, and encrypted over HTTPS.',
    howItWorks:
      'The platform installs packages, runs `npm run build`, uploads static frontend assets to a CDN, deploys serverless API functions, and injects server environment variables.',
    realWorldExample:
      'Moving a home-cooked recipe from your kitchen into a public café with a street address anyone can visit.',
    practicalExample:
      'Importing your GitHub repo into Vercel with build command `npm run build` and output directory `dist` gives you a live `https://*.vercel.app` link.',
    keyTerms: ['HTTPS', 'CDN', 'Domain', 'Serverless Function'],
    advancedNote:
      'Track production parity: keep runtime env vars synced, watch serverless cold starts and `maxDuration` timeouts, authorize deployed domains in OAuth/Firebase, and verify health endpoints post-deploy.',
  },
  {
    id: 'firebase',
    title: 'Firebase',
    triggers: /\b(what is firebase|explain firebase|firebase\??$)\b/i,
    definition:
      'Firebase is Google’s backend-as-a-service platform providing ready-to-use features like Authentication (sign-in) and Cloud Firestore (NoSQL database).',
    whyUsed:
      'It saves teams from building password storage, OAuth login flows, token signing, and real-time databases from scratch.',
    howItWorks:
      'Your frontend initializes Firebase with public web config (`firebase-applet-config.json`). Security rules (`firestore.rules`) strictly verify who can read or write each document.',
    realWorldExample:
      'Renting a managed building with reception security (Auth) and locked personal filing cabinets (Firestore) instead of pouring concrete yourself.',
    practicalExample:
      'In NEXOPS, every user’s analyses, deployments, and incidents are stored under `users/{uid}/...` so nobody can see another user’s workspace.',
    keyTerms: ['Firestore', 'UID', 'Security Rules', 'ID Token'],
    advancedNote:
      'Firebase web `apiKey` identifies the project publicly; real protection relies on strict `firestore.rules`, server-side RS256 JWKS verification (`server/auth.ts`), Authorized Domains, and least-privilege role enforcement.',
  },
  {
    id: 'authentication',
    title: 'Authentication',
    triggers: /\b(what is authentication|explain authentication|authentication\??$|auth vs authorization)\b/i,
    definition:
      'Authentication proves who a user is (for example, signing in with Google or email/password). Authorization decides what that verified user is allowed to access.',
    whyUsed:
      'Without authentication, anyone could open, modify, or delete someone else’s saved analyses and private incident memory.',
    howItWorks:
      'After login, Firebase issues a signed ID token. Every NEXOPS API request includes `Authorization: Bearer <token>`, which the backend verifies before returning data.',
    realWorldExample:
      'Showing your student ID card at the door (authentication) so you can unlock only your own locker (authorization).',
    practicalExample:
      'NEXOPS supports both Google Sign-In and verified Email/Password accounts, and blocks unverified password tokens with HTTP `403`.',
    keyTerms: ['OAuth', 'JWT / ID Token', 'Session', 'Email Verification'],
    advancedNote:
      'Enforce fail-closed RS256 token verification (`iss`, `aud`, `exp`, `sub`, `email_verified`), avoid client-trusted role flags, handle `account-exists-with-different-credential` safely, and never store plaintext passwords.',
  },
  {
    id: 'server',
    title: 'Server',
    triggers: /\b(what is a? ?server|explain server|server\??$)\b/i,
    definition:
      'A server is a computer running software that listens for requests from browsers or apps and sends back responses (web pages, JSON data, or files).',
    whyUsed:
      'Servers stay online around the clock, coordinate shared data, and run protected backend logic securely.',
    howItWorks:
      'Your Express server listens on a port (`3000` locally) or runs on demand as a serverless function (`api/index.ts` on Vercel).',
    realWorldExample:
      'A library desk clerk who stays at the desk all day, checks requests, and hands out the right book.',
    practicalExample:
      'An HTTP `500 Internal Server Error` means the request reached the server, but something unexpected crashed inside the server code.',
    keyTerms: ['Port', 'HTTP', 'Runtime', 'Latency'],
    advancedNote:
      'Distinguish 4xx client errors (bad input, auth/permission, rate limit) from 5xx server faults (uncaught exceptions, upstream timeout, misconfigured env vars). Log sanitized request metadata for fast triage.',
  },
  {
    id: 'env-vars',
    title: 'Environment Variables',
    triggers: /\b(what are environment variables|what is an? env var|explain env|environment variables\??$|\.env\??$)\b/i,
    definition:
      'Environment variables are configuration values (like secret API keys or database URLs) stored outside your source code and loaded when the app runs.',
    whyUsed:
      'Hardcoding secrets into GitHub lets anyone steal them. Environment variables keep private keys safe and let dev, staging, and production use different settings.',
    howItWorks:
      'Locally they live in `.env` (blocked from Git by `.gitignore`). On Vercel you set them in Project Settings → Environment Variables, and server code reads `process.env.KEY`.',
    realWorldExample:
      'Keeping your house key on your keychain instead of taping it to the front door sign.',
    practicalExample:
      'NEXOPS reads `GROQ_API_KEY` and `HINDSIGHT_API_KEY` strictly on the server via `process.env` — never with a `VITE_` prefix.',
    keyTerms: ['.env', 'process.env', 'Secret', 'VITE_ prefix'],
    advancedNote:
      'Only commit `.env.example` with empty keys. Any variable prefixed with `VITE_` is statically inlined into the public browser bundle by Vite — reserve it strictly for non-sensitive public URLs or IDs.',
  },
  {
    id: 'build-error',
    title: 'Build Error',
    triggers: /\b(what is a? ?build error|explain build error|build failure|build error\??$)\b/i,
    definition:
      'A build error happens while your source code is being checked, compiled, or bundled into production files — before the app even runs for users.',
    whyUsed:
      'Catching build errors early prevents shipping broken websites with missing imports or syntax mistakes to live users.',
    howItWorks:
      'Tools like TypeScript (`tsc --noEmit`) and Vite (`vite build`) read every file. A typo, missing npm package, or wrong prop type stops the build and prints the exact file and line.',
    realWorldExample:
      'A spell-checker and grammar check stopping a book from going to the printer until missing pages are fixed.',
    practicalExample:
      'If Vercel fails with `Cannot find module`, run `npm run lint` and `npm run build` locally to catch the missing import or dependency.',
    keyTerms: ['TypeScript', 'Compiler', 'Bundler', 'Missing Import'],
    advancedNote:
      'Verify exact Node/package manager versions, lockfile consistency, case-sensitive Linux import paths (which pass on macOS/Windows and fail on Vercel), and strict `tsc --noEmit` checks in CI.',
  },
  {
    id: 'deployment-failure',
    title: 'Deployment Failure',
    triggers: /\b(what is a? ?deployment failure|explain deployment failure|deployment failure\??$|deploy failed)\b/i,
    definition:
      'A deployment failure occurs when releasing a new version fails — either the app cannot start in the cloud, returns errors to users, or breaks an existing feature.',
    whyUsed:
      'Understanding why a deployment failed helps you roll back quickly, fix the root cause, and remember the lesson so it does not repeat.',
    howItWorks:
      'Common causes include missing production env vars, incompatible database changes, unauthorized OAuth domains, server crashes, or rate/memory limits.',
    realWorldExample:
      'Opening a newly renovated store only to discover the power breaker trips when the register turns on.',
    practicalExample:
      'Saving a deployment failure and its fix in NEXOPS lets Hindsight warn you the next time you deploy a similar database or config change.',
    keyTerms: ['Rollback', 'Root Cause', 'Outage', 'Post-mortem'],
    advancedNote:
      'Mitigate blast radius via canary rollouts, health/readiness probes, backward-compatible expand-and-contract migrations, and retaining structured failure signatures in persistent memory for pre-deploy risk scoring.',
  },
  {
    id: 'persistent-ai-memory',
    title: 'Persistent AI Memory',
    triggers: /\b(what is persistent ai memory|what is hindsight|ai memory|persistent memory\??$)\b/i,
    definition:
      'Persistent AI memory allows an AI agent to remember past incidents, root causes, and verified fixes across sessions instead of starting blank every conversation.',
    whyUsed:
      'Ordinary chatbots forget yesterday’s outage the moment you refresh the page. Persistent memory lets teams learn from real history and prevent repeat failures.',
    howItWorks:
      'NEXOPS uses three core memory operations via Hindsight: **Retain** (save an incident + fix), **Recall** (retrieve similar past issues when a new problem arrives), and **Reflect** (spot recurring patterns).',
    realWorldExample:
      'An experienced senior engineer who keeps a neat notebook of every past bug — and checks it before approving your next release.',
    practicalExample:
      'Every user gets an isolated, UID-hashed Hindsight memory bank so one person’s retained incidents are never visible to another user.',
    keyTerms: ['Retain', 'Recall', 'Reflect', 'Memory Bank'],
    advancedNote:
      'Separate authoritative operational records (Firestore) from semantic retrieval memory (Hindsight). Never fabricate cloud sync success: honestly disclose when running in local-mirror fallback mode.',
  },
];

export const STUDENT_STARTER_PROMPTS = [
  'What is DevOps?',
  'What is CI/CD?',
  'What is an API?',
  'What are environment variables?',
  'What is a build error?',
  'What is persistent AI memory?',
];

export function matchLearningTopic(question: string): LearningTopic | null {
  const q = question.trim();
  if (!q || q.length > 180) return null;
  for (const topic of LEARNING_TOPICS) {
    if (topic.triggers.test(q)) {
      return topic;
    }
  }
  return null;
}

export function formatLearningTopic(topic: LearningTopic, mode: ExplanationMode): string {
  const base = [
    `*(Student Learning Guide · Built-in verified reference — add GROQ_API_KEY in server secrets for open-ended live AI tutoring.)*`,
    `### ${topic.title}`,
    `**Simple Definition:** ${topic.definition}`,
    `**Why It Is Used:** ${topic.whyUsed}`,
    `**How It Works:** ${topic.howItWorks}`,
    `**Real-World Example:** ${topic.realWorldExample}`,
    `**Practical Example:** ${topic.practicalExample}`,
    `**Key Terms:** ${topic.keyTerms.join(' · ')}`,
  ];

  if (mode === 'advanced') {
    base.push(`### Advanced Technical Note\n${topic.advancedNote}`);
  } else {
    base.push(
      `*(Switch to **Advanced** mode above anytime to see the engineering deep-dive for ${topic.title}.)*`
    );
  }

  return base.join('\n\n');
}
