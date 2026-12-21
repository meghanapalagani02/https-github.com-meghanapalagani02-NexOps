import { parseGitHubUrl, readBodyWithCap, safeFetchPublic } from './problemFetcher.ts';
import { scrubSecrets } from './security.ts';
import type { GitHubRepoReport, ProblemFetchStatus } from '../shared/types.ts';

const MAX_GH_BYTES = 512 * 1024;
const GH_HEADERS: Record<string, string> = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'NEXOPS-Analyzer/1.0',
};

export interface GitHubAnalyzeResult {
  ok: boolean;
  fetchStatus: ProblemFetchStatus;
  report?: GitHubRepoReport;
  digest?: string;
  error?: string;
}

const MANIFEST_NAMES = new Set([
  'package.json',
  'requirements.txt',
  'pyproject.toml',
  'go.mod',
  'cargo.toml',
  'pom.xml',
  'build.gradle',
  'gemfile',
  'composer.json',
]);

const CONFIG_NAMES = new Set([
  'dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'vercel.json',
  'netlify.toml',
  'tsconfig.json',
  'vite.config.ts',
  'vite.config.js',
  'next.config.js',
  'next.config.mjs',
  'next.config.ts',
  'render.yaml',
  'fly.toml',
  'railway.json',
  '.env.example',
  'firestore.rules',
  'firebase.json',
]);

function detectFrameworks(deps: string[], configFiles: string[], languages: string[]): string[] {
  const lowerDeps = new Set(deps.map((d) => d.toLowerCase()));
  const lowerCfg = new Set(configFiles.map((c) => c.toLowerCase()));
  const found: string[] = [];

  if (lowerDeps.has('next')) found.push('Next.js');
  if (lowerDeps.has('react')) found.push('React');
  if (lowerDeps.has('vue')) found.push('Vue');
  if (lowerDeps.has('express')) found.push('Express');
  if (lowerDeps.has('fastify')) found.push('Fastify');
  if (lowerDeps.has('vite')) found.push('Vite');
  if (lowerDeps.has('tailwindcss')) found.push('Tailwind CSS');
  if (lowerDeps.has('firebase') || lowerDeps.has('firebase-admin') || lowerCfg.has('firebase.json')) {
    found.push('Firebase');
  }
  if (lowerDeps.has('prisma') || lowerDeps.has('@prisma/client')) found.push('Prisma');
  if (lowerDeps.has('drizzle-orm')) found.push('Drizzle ORM');
  if (lowerCfg.has('dockerfile') || lowerCfg.has('docker-compose.yml') || lowerCfg.has('docker-compose.yaml')) {
    found.push('Docker');
  }
  if (lowerCfg.has('vercel.json')) found.push('Vercel');
  if (languages.some((l) => l.toLowerCase() === 'python') && !found.includes('Python')) {
    found.push('Python');
  }
  if (languages.some((l) => l.toLowerCase() === 'go') && !found.includes('Go')) {
    found.push('Go');
  }
  return Array.from(new Set(found)).slice(0, 10);
}

export async function analyzeGitHubRepo(
  rawUrl: string,
  userAccessToken?: string
): Promise<GitHubAnalyzeResult> {
  const gh = parseGitHubUrl(rawUrl);
  if (!gh || gh.type !== 'repo') {
    return {
      ok: false,
      fetchStatus: 'invalid_url',
      error: 'Please enter a valid public GitHub repository URL (e.g. https://github.com/owner/repo).',
    };
  }

  const reqHeaders: Record<string, string> = userAccessToken?.trim()
    ? { ...GH_HEADERS, Authorization: `Bearer ${userAccessToken.trim()}` }
    : GH_HEADERS;

  const baseApi = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}`;
  const metaFetch = await safeFetchPublic(baseApi, reqHeaders);
  if (!metaFetch.ok) {
    return { ok: false, fetchStatus: metaFetch.fetchStatus, error: metaFetch.message };
  }

  const r = metaFetch.response;
  if (r.status === 404) {
    return {
      ok: false,
      fetchStatus: 'login_required',
      error: userAccessToken?.trim()
        ? 'Repository not found or your connected GitHub account lacks access to it.'
        : 'Repository not accessible publicly (it may be private, renamed, or deleted). Connect your own GitHub account via OAuth or paste the README/config manually.',
    };
  }
  if (r.status === 403 || r.status === 429) {
    return {
      ok: false,
      fetchStatus: 'blocked',
      error: 'GitHub rate limit reached or automated access blocked. Retry shortly or paste repository details directly.',
    };
  }
  if (!r.ok) {
    return {
      ok: false,
      fetchStatus: 'unavailable',
      error: `GitHub API returned HTTP ${r.status}.`,
    };
  }

  let meta: {
    full_name?: string;
    html_url?: string;
    description?: string;
    default_branch?: string;
    language?: string;
    open_issues_count?: number;
    stargazers_count?: number;
    pushed_at?: string;
  };
  try {
    const body = await readBodyWithCap(r, MAX_GH_BYTES);
    meta = JSON.parse(body.text) as typeof meta;
  } catch {
    return { ok: false, fetchStatus: 'unavailable', error: 'Could not parse GitHub repository metadata.' };
  }

  const defaultBranch = meta.default_branch || 'main';
  let rateLimited = false;

  // Fetch languages + tree in parallel (capped)
  const [langRes, treeRes, pkgRes] = await Promise.all([
    safeFetchPublic(`${baseApi}/languages`, reqHeaders),
    safeFetchPublic(
      `${baseApi}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`,
      reqHeaders
    ),
    safeFetchPublic(`${baseApi}/contents/package.json?ref=${encodeURIComponent(defaultBranch)}`, {
      Accept: 'application/vnd.github.raw+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'NEXOPS-Analyzer/1.0',
      ...(userAccessToken?.trim() ? { Authorization: `Bearer ${userAccessToken.trim()}` } : {}),
    }),
  ]);

  let languages: string[] = meta.language ? [meta.language] : [];
  if (langRes.ok) {
    if (langRes.response.status === 403 || langRes.response.status === 429) {
      rateLimited = true;
    } else if (langRes.response.ok) {
      try {
        const langBody = await readBodyWithCap(langRes.response, 32 * 1024);
        const langMap = JSON.parse(langBody.text) as Record<string, number>;
        languages = Object.entries(langMap)
          .sort((a, b) => b[1] - a[1])
          .map(([k]) => k)
          .slice(0, 8);
      } catch {
        // ignore parse error
      }
    }
  }

  const manifestFiles: string[] = [];
  const configFiles: string[] = [];
  const ciWorkflows: string[] = [];
  const treeSample: string[] = [];
  const configRisks: string[] = [];
  let hasEnvCommitted = false;
  let hasLockfile = false;
  let treeTruncated = false;

  if (treeRes.ok) {
    if (treeRes.response.status === 403 || treeRes.response.status === 429) {
      rateLimited = true;
    } else if (treeRes.response.ok) {
      try {
        const treeBody = await readBodyWithCap(treeRes.response, MAX_GH_BYTES);
        const parsedTree = JSON.parse(treeBody.text) as {
          truncated?: boolean;
          tree?: Array<{ path?: string; type?: string }>;
        };
        treeTruncated = Boolean(parsedTree.truncated || treeBody.truncated);
        const entries = (parsedTree.tree || []).slice(0, 600);
        for (const entry of entries) {
          const p = entry.path || '';
          if (!p) continue;
          const lower = p.toLowerCase();
          const baseName = lower.split('/').pop() || '';
          if (MANIFEST_NAMES.has(baseName)) manifestFiles.push(p);
          if (CONFIG_NAMES.has(baseName)) configFiles.push(p);
          if (lower.startsWith('.github/workflows/') && /\.(yml|yaml)$/.test(lower)) {
            ciWorkflows.push(p);
          }
          if (/(^|\/)\.env(\.(local|production|staging|development))?$/.test(lower)) {
            hasEnvCommitted = true;
          }
          if (/^(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|poetry\.lock|cargo\.lock|go\.sum)$/.test(baseName)) {
            hasLockfile = true;
          }
          if (treeSample.length < 28 && !lower.includes('node_modules/')) {
            treeSample.push(p);
          }
        }
      } catch {
        // ignore parse error
      }
    }
  }

  let depNames: string[] = [];
  const dependencyHighlights: string[] = [];
  if (pkgRes.ok) {
    if (pkgRes.response.status === 403 || pkgRes.response.status === 429) {
      rateLimited = true;
    } else if (pkgRes.response.ok) {
      try {
        const pkgBody = await readBodyWithCap(pkgRes.response, 128 * 1024);
        const pkg = JSON.parse(pkgBody.text) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
          scripts?: Record<string, string>;
          engines?: Record<string, string>;
        };
        const deps = pkg.dependencies || {};
        const devDeps = pkg.devDependencies || {};
        const scripts = pkg.scripts || {};
        depNames = [...Object.keys(deps), ...Object.keys(devDeps)];
        for (const [k, v] of Object.entries(deps).slice(0, 12)) {
          dependencyHighlights.push(`${k}@${v}`);
        }
        if (!scripts.test) {
          configRisks.push('package.json has no "test" script defined.');
        }
        if (!scripts.build) {
          configRisks.push('package.json has no "build" script defined.');
        }
        if (!pkg.engines?.node) {
          configRisks.push('package.json does not pin a Node.js engine version ("engines.node").');
        }
        const wildcardDeps = Object.entries(deps).filter(([, v]) => v === '*' || v === 'latest');
        if (wildcardDeps.length > 0) {
          configRisks.push(`Unpinned dependency versions found: ${wildcardDeps.map(([k]) => k).slice(0, 5).join(', ')}.`);
        }
      } catch {
        // ignore invalid package.json
      }
    }
  }

  if (hasEnvCommitted) {
    configRisks.push('A .env file appears to be committed in the repository tree — verify no secrets are exposed and rotate keys if needed.');
  }
  if (manifestFiles.length > 0 && !hasLockfile) {
    configRisks.push('No dependency lockfile detected (reproducible builds may drift across CI runs).');
  }
  if (ciWorkflows.length === 0) {
    configRisks.push('No GitHub Actions workflows found under .github/workflows/.');
  }
  if (rateLimited) {
    configRisks.push('GitHub rate-limited part of this scan; some metadata may be incomplete.');
  }

  const detectedFrameworks = detectFrameworks(depNames, configFiles, languages);

  const report: GitHubRepoReport = {
    fullName: meta.full_name || `${gh.owner}/${gh.repo}`,
    htmlUrl: meta.html_url || rawUrl,
    description: meta.description ? scrubSecrets(meta.description).slice(0, 400) : undefined,
    defaultBranch,
    visibility: 'public',
    primaryLanguage: meta.language || languages[0],
    languages,
    openIssuesCount: typeof meta.open_issues_count === 'number' ? meta.open_issues_count : undefined,
    starsCount: typeof meta.stargazers_count === 'number' ? meta.stargazers_count : undefined,
    pushedAt: meta.pushed_at,
    detectedFrameworks,
    manifestFiles: Array.from(new Set(manifestFiles)).slice(0, 10),
    configFiles: Array.from(new Set(configFiles)).slice(0, 14),
    ciWorkflows: Array.from(new Set(ciWorkflows)).slice(0, 10),
    dependencyHighlights: dependencyHighlights.slice(0, 12),
    configRisks: configRisks.slice(0, 10),
    treeSample: treeSample.slice(0, 28),
    treeTruncated,
    rateLimited,
  };

  const digest = [
    `GitHub Repository Snapshot: ${report.fullName} (branch: ${report.defaultBranch})`,
    report.description ? `Description: ${report.description}` : '',
    report.languages.length ? `Languages: ${report.languages.join(', ')}` : '',
    report.detectedFrameworks.length ? `Detected Frameworks/Tools: ${report.detectedFrameworks.join(', ')}` : '',
    report.manifestFiles.length ? `Manifests: ${report.manifestFiles.join(', ')}` : '',
    report.configFiles.length ? `Config Files: ${report.configFiles.join(', ')}` : '',
    report.ciWorkflows.length ? `CI Workflows: ${report.ciWorkflows.join(', ')}` : 'CI Workflows: None found',
    report.dependencyHighlights.length ? `Key Dependencies: ${report.dependencyHighlights.join(', ')}` : '',
    report.configRisks.length ? `Detected Configuration / CI Risks:\n- ${report.configRisks.join('\n- ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return { ok: true, fetchStatus: 'ok', report, digest };
}
