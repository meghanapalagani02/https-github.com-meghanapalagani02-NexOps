import dns from 'node:dns/promises';
import net from 'node:net';
import type { ProblemFetchStatus } from '../shared/types.ts';

const FETCH_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 512 * 1024; // 512 KB cap
const MAX_EXTRACTED_CHARS = 14_000;
const MAX_REDIRECTS = 4;
const USER_AGENT = 'NEXOPS-Problem-Analyzer/1.0 (+public-readable-fetch)';

export interface FetchedSourceResult {
  ok: boolean;
  fetchStatus: ProblemFetchStatus;
  sourceUrl?: string;
  sourceTitle?: string;
  sourceKind: 'webpage' | 'github_repo' | 'github_issue';
  extractedText: string;
  technicalDetails: string[];
  truncated: boolean;
  message?: string;
}

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
  '.lan',
];

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isBlockedIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().split('%')[0];
  if (!ip) return true;
  if (ip === '::' || ip === '::1') return true;

  // Handle IPv4-mapped IPv6 dotted form: ::ffff:127.0.0.1
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice('::ffff:'.length);
    if (net.isIPv4(tail)) {
      return isBlockedIpv4(tail);
    }
    // Hex form: ::ffff:7f00:1
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isBlockedIpv4(ipv4);
    }
    return true;
  }

  // Unique local addresses fc00::/7 (fc.. or fd..)
  if (/^f[cd]/i.test(ip)) return true;
  // Link-local fe80::/10 (fe8., fe9., fea., feb.)
  if (/^fe[89ab]/i.test(ip)) return true;
  // Multicast ff00::/8
  if (ip.startsWith('ff')) return true;
  // Documentation 2001:db8::/32
  if (ip.startsWith('2001:db8:')) return true;
  // Unspecified/embedded deprecated prefixes
  if (ip.startsWith('64:ff9b::') || ip.startsWith('::')) return true;

  return false;
}

export function isBlockedIpAddress(address: string): boolean {
  const version = net.isIP(address);
  if (version === 4) return isBlockedIpv4(address);
  if (version === 6) return isBlockedIpv6(address);
  return true;
}

export async function validatePublicHttpUrl(
  rawUrl: string
): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: 'URL is empty.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Please enter a valid http:// or https:// URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'Only public http:// and https:// URLs are supported.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      reason: 'URLs containing embedded credentials are not allowed.',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    return {
      ok: false,
      reason: 'Local, private, and internal network addresses cannot be fetched.',
    };
  }

  // Block raw IP literals targeting private/reserved ranges
  if (net.isIP(host)) {
    if (isBlockedIpAddress(host)) {
      return {
        ok: false,
        reason: 'Private, loopback, link-local, or reserved IP addresses cannot be fetched.',
      };
    }
    return { ok: true, url: parsed };
  }

  // Resolve DNS and verify every resolved address is public
  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (!records.length) {
      return { ok: false, reason: 'Could not resolve the website address.' };
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        return {
          ok: false,
          reason: 'This URL resolves to a private or internal network address and was blocked.',
        };
      }
    }
  } catch {
    return { ok: false, reason: 'Could not resolve the website domain name.' };
  }

  return { ok: true, url: parsed };
}

export async function readBodyWithCap(
  response: Response,
  maxBytes: number
): Promise<{ text: string; truncated: boolean }> {
  const contentLength = Number(response.headers.get('content-length') || '0');
  const reader = response.body?.getReader();
  if (!reader) {
    const raw = await response.text();
    const truncated = raw.length > maxBytes;
    return { text: truncated ? raw.slice(0, maxBytes) : raw, truncated };
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = Number.isFinite(contentLength) && contentLength > maxBytes;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.byteLength;
  }

  return {
    text: new TextDecoder('utf-8', { fatal: false }).decode(combined),
    truncated,
  };
}

export async function safeFetchPublic(
  initialUrl: string,
  extraHeaders?: Record<string, string>
): Promise<
  | { ok: true; response: Response; finalUrl: string }
  | { ok: false; fetchStatus: ProblemFetchStatus; message: string; finalUrl?: string }
> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const check = await validatePublicHttpUrl(currentUrl);
    if (!check.ok) {
      return { ok: false, fetchStatus: 'invalid_url', message: check.reason, finalUrl: currentUrl };
    }

    let response: Response;
    try {
      response = await fetch(check.url.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,text/plain,text/markdown,application/json;q=0.9,*/*;q=0.1',
          ...extraHeaders,
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (err) {
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return {
        ok: false,
        fetchStatus: 'unavailable',
        finalUrl: check.url.toString(),
        message: isTimeout
          ? 'The website took too long to respond (10s limit). Please paste the text directly instead.'
          : 'Could not reach the website. It may be offline or blocking automated connections. You can paste its text instead.',
      };
    }

    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (!loc) {
        return {
          ok: false,
          fetchStatus: 'unavailable',
          finalUrl: check.url.toString(),
          message: 'The website returned an incomplete redirect.',
        };
      }
      if (hop === MAX_REDIRECTS) {
        return {
          ok: false,
          fetchStatus: 'unavailable',
          finalUrl: check.url.toString(),
          message: 'Too many redirects while trying to open that link.',
        };
      }
      try {
        currentUrl = new URL(loc, check.url).toString();
      } catch {
        return {
          ok: false,
          fetchStatus: 'invalid_url',
          finalUrl: check.url.toString(),
          message: 'The website redirected to an invalid URL.',
        };
      }
      continue;
    }

    return { ok: true, response, finalUrl: check.url.toString() };
  }

  return {
    ok: false,
    fetchStatus: 'unavailable',
    message: 'Too many redirects while trying to open that link.',
  };
}

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&nbsp;': ' ',
    '&ndash;': '-',
    '&mdash;': '—',
    '&hellip;': '…',
    '&copy;': '©',
  };
  return input
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp|ndash|mdash|hellip|copy);/gi, (m) => named[m.toLowerCase()] || m)
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    });
}

function extractReadableHtml(html: string): {
  title?: string;
  description?: string;
  text: string;
  looksLikeLoginWall: boolean;
  looksLikeBotChallenge: boolean;
} {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch
    ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 180)
    : undefined;

  const descMatch =
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["'][^>]*>/i.exec(html) ||
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["'][^>]*>/i.exec(html);
  const description = descMatch ? decodeHtmlEntities(descMatch[1]).trim().slice(0, 400) : undefined;

  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|object|embed|canvas|nav|footer)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h1|h2|h3|h4|h5|h6|tr|pre|code|blockquote|section|article|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(cleaned);
  const text = decoded
    .split('\n')
    .map((line) => line.replace(/[ \t\r]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');

  const lowerTitle = (title || '').toLowerCase();
  const lowerHead = text.slice(0, 1200).toLowerCase();

  const looksLikeBotChallenge =
    /just a moment|attention required|verify you are human|captcha|enable javascript and cookies/i.test(
      lowerTitle
    ) ||
    (/cloudflare|turnstile|datadome|perimeterx/i.test(lowerHead) && text.length < 900);

  const looksLikeLoginWall =
    (/sign in|log in|login required|create an account|access denied/i.test(lowerTitle) &&
      text.length < 1500) ||
    (/please sign in to continue|log in to view|you must be logged in/i.test(lowerHead) &&
      text.length < 1800);

  return { title, description, text, looksLikeLoginWall, looksLikeBotChallenge };
}

function extractTechnicalDetails(text: string): string[] {
  const details: string[] = [];
  const seen = new Set<string>();

  const push = (label: string) => {
    const clean = label.trim().slice(0, 140);
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      details.push(clean);
    }
  };

  // HTTP / exit codes
  const httpCodes = text.match(/\bHTTP\s*[45]\d{2}\b|\bstatus(?:\s+code)?\s*[45]\d{2}\b|\bexit code\s+\d+\b/gi) || [];
  for (const m of httpCodes.slice(0, 3)) push(m);

  // Common tech stack & error terms
  const techMatches =
    text.match(
      /\b(OOMKilled|CrashLoopBackOff|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ENOMEM|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout|NullPointerException|TypeError|SyntaxError|ReferenceError|PermissionDenied|deadlock|migration failed|docker build|kubernetes|terraform|helm|github actions|ci\/cd|postgres|redis|nginx|node\.js|typescript|python|java|go)\b/gi
    ) || [];
  for (const m of techMatches) {
    if (details.length >= 8) break;
    push(m);
  }

  return details.slice(0, 8);
}

export function parseGitHubUrl(rawUrl: string):
  | { type: 'repo'; owner: string; repo: string }
  | { type: 'issue'; owner: string; repo: string; number: string }
  | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;

    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, '');
    const safeSeg = /^[a-zA-Z0-9._-]+$/;
    if (!safeSeg.test(owner) || !safeSeg.test(repo) || owner === '..' || repo === '..') {
      return null;
    }

    if ((parts[2] === 'issues' || parts[2] === 'pull') && parts[3] && /^\d+$/.test(parts[3])) {
      return { type: 'issue', owner, repo, number: parts[3] };
    }
    return { type: 'repo', owner, repo };
  } catch {
    return null;
  }
}

async function fetchGitHubPublicContent(rawUrl: string): Promise<FetchedSourceResult> {
  const gh = parseGitHubUrl(rawUrl);
  if (!gh) {
    return {
      ok: false,
      fetchStatus: 'invalid_url',
      sourceUrl: rawUrl,
      sourceKind: 'github_repo',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: 'Please provide a valid public GitHub repository or issue URL (e.g. https://github.com/owner/repo).',
    };
  }

  const ghHeaders = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  if (gh.type === 'issue') {
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/issues/${encodeURIComponent(gh.number)}`;
    const fetched = await safeFetchPublic(apiUrl, ghHeaders);
    if (!fetched.ok) {
      return {
        ok: false,
        fetchStatus: fetched.fetchStatus,
        sourceUrl: rawUrl,
        sourceKind: 'github_issue',
        extractedText: '',
        technicalDetails: [],
        truncated: false,
        message: fetched.message,
      };
    }

    const r = fetched.response;
    if (r.status === 404) {
      return {
        ok: false,
        fetchStatus: 'login_required',
        sourceUrl: rawUrl,
        sourceKind: 'github_issue',
        extractedText: '',
        technicalDetails: [],
        truncated: false,
        message: 'That GitHub issue or repository could not be accessed publicly (it may be private or removed). Please paste the issue text instead.',
      };
    }
    if (r.status === 403 || r.status === 429) {
      return {
        ok: false,
        fetchStatus: 'blocked',
        sourceUrl: rawUrl,
        sourceKind: 'github_issue',
        extractedText: '',
        technicalDetails: [],
        truncated: false,
        message: 'GitHub blocked or rate-limited automated reading for this link. Please paste the issue text directly instead.',
      };
    }
    if (!r.ok) {
      return {
        ok: false,
        fetchStatus: 'unavailable',
        sourceUrl: rawUrl,
        sourceKind: 'github_issue',
        extractedText: '',
        technicalDetails: [],
        truncated: false,
        message: `GitHub returned HTTP ${r.status}. Please paste the issue description directly instead.`,
      };
    }

    const body = await readBodyWithCap(r, MAX_RESPONSE_BYTES);
    try {
      const issue = JSON.parse(body.text) as {
        title?: string;
        state?: string;
        body?: string;
        labels?: Array<{ name?: string }>;
        html_url?: string;
      };
      const labels = (issue.labels || []).map((l) => l.name).filter(Boolean).join(', ');
      const text = [
        `GitHub Issue #${gh.number}: ${issue.title || ''}`,
        `Repository: ${gh.owner}/${gh.repo}`,
        `State: ${issue.state || 'unknown'}`,
        labels ? `Labels: ${labels}` : '',
        '',
        issue.body || '(No issue body provided.)',
      ]
        .filter((l) => l !== undefined)
        .join('\n');

      const truncated = text.length > MAX_EXTRACTED_CHARS || body.truncated;
      const sliced = text.slice(0, MAX_EXTRACTED_CHARS);
      return {
        ok: true,
        fetchStatus: 'ok',
        sourceUrl: issue.html_url || rawUrl,
        sourceTitle: `${gh.owner}/${gh.repo} #${gh.number}: ${issue.title || 'Issue'}`.slice(0, 180),
        sourceKind: 'github_issue',
        extractedText: sliced,
        technicalDetails: extractTechnicalDetails(sliced),
        truncated,
      };
    } catch {
      return {
        ok: false,
        fetchStatus: 'unavailable',
        sourceUrl: rawUrl,
        sourceKind: 'github_issue',
        extractedText: '',
        technicalDetails: [],
        truncated: false,
        message: 'Could not parse GitHub issue details. Please paste the issue text directly.',
      };
    }
  }

  // Public GitHub repository + README
  const repoApiUrl = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}`;
  const repoFetch = await safeFetchPublic(repoApiUrl, ghHeaders);
  if (!repoFetch.ok) {
    return {
      ok: false,
      fetchStatus: repoFetch.fetchStatus,
      sourceUrl: rawUrl,
      sourceKind: 'github_repo',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: repoFetch.message,
    };
  }

  const r = repoFetch.response;
  if (r.status === 404) {
    return {
      ok: false,
      fetchStatus: 'login_required',
      sourceUrl: rawUrl,
      sourceKind: 'github_repo',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: 'This GitHub repository could not be accessed publicly (it may be private, renamed, or deleted). Paste the README or issue text instead.',
    };
  }
  if (r.status === 403 || r.status === 429) {
    return {
      ok: false,
      fetchStatus: 'blocked',
      sourceUrl: rawUrl,
      sourceKind: 'github_repo',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: 'GitHub rate-limited or blocked automated access for this repository. Paste the relevant README or error text instead.',
    };
  }
  if (!r.ok) {
    return {
      ok: false,
      fetchStatus: 'unavailable',
      sourceUrl: rawUrl,
      sourceKind: 'github_repo',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: `GitHub returned HTTP ${r.status}. Paste the relevant text instead.`,
    };
  }

  const repoBody = await readBodyWithCap(r, MAX_RESPONSE_BYTES);
  let repoMeta: {
    full_name?: string;
    description?: string;
    language?: string;
    topics?: string[];
    default_branch?: string;
    html_url?: string;
    open_issues_count?: number;
  } = {};
  try {
    repoMeta = JSON.parse(repoBody.text) as typeof repoMeta;
  } catch {
    return {
      ok: false,
      fetchStatus: 'unavailable',
      sourceUrl: rawUrl,
      sourceKind: 'github_repo',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: 'Could not read repository metadata from GitHub. Paste the README or problem description instead.',
    };
  }

  let readmeText = '';
  let readmeTruncated = false;
  const readmeUrl = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/readme`;
  const readmeFetch = await safeFetchPublic(readmeUrl, {
    Accept: 'application/vnd.github.raw+json',
    'X-GitHub-Api-Version': '2022-11-28',
  });
  if (readmeFetch.ok && readmeFetch.response.ok) {
    const read = await readBodyWithCap(readmeFetch.response, MAX_RESPONSE_BYTES);
    readmeText = read.text;
    readmeTruncated = read.truncated;
  }

  const combined = [
    `Repository: ${repoMeta.full_name || `${gh.owner}/${gh.repo}`}`,
    repoMeta.description ? `Description: ${repoMeta.description}` : '',
    repoMeta.language ? `Primary Language: ${repoMeta.language}` : '',
    repoMeta.topics?.length ? `Topics: ${repoMeta.topics.slice(0, 12).join(', ')}` : '',
    typeof repoMeta.open_issues_count === 'number'
      ? `Open Issues: ${repoMeta.open_issues_count}`
      : '',
    readmeText ? `\nREADME:\n${readmeText}` : '\n(No public README found in this repository.)',
  ]
    .filter(Boolean)
    .join('\n');

  const truncated = combined.length > MAX_EXTRACTED_CHARS || readmeTruncated;
  const sliced = combined.slice(0, MAX_EXTRACTED_CHARS);
  const details = [
    ...(repoMeta.language ? [repoMeta.language] : []),
    ...(repoMeta.topics?.slice(0, 4) || []),
    ...extractTechnicalDetails(sliced),
  ].slice(0, 8);

  return {
    ok: true,
    fetchStatus: 'ok',
    sourceUrl: repoMeta.html_url || rawUrl,
    sourceTitle: repoMeta.full_name || `${gh.owner}/${gh.repo}`,
    sourceKind: 'github_repo',
    extractedText: sliced,
    technicalDetails: Array.from(new Set(details)),
    truncated,
  };
}

export async function fetchPublicSource(
  rawUrl: string,
  preferGitHub = false
): Promise<FetchedSourceResult> {
  const isGitHub = preferGitHub || Boolean(parseGitHubUrl(rawUrl));
  if (isGitHub) {
    return fetchGitHubPublicContent(rawUrl);
  }

  const fetched = await safeFetchPublic(rawUrl);
  if (!fetched.ok) {
    return {
      ok: false,
      fetchStatus: fetched.fetchStatus,
      sourceUrl: fetched.finalUrl || rawUrl,
      sourceKind: 'webpage',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: fetched.message,
    };
  }

  const { response, finalUrl } = fetched;

  if (response.status === 401) {
    return {
      ok: false,
      fetchStatus: 'login_required',
      sourceUrl: finalUrl,
      sourceKind: 'webpage',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: 'This website requires sign-in (HTTP 401), so it cannot be read automatically. Please copy and paste its text below.',
    };
  }
  if (response.status === 403 || response.status === 407 || response.status === 451 || response.status === 429) {
    return {
      ok: false,
      fetchStatus: 'blocked',
      sourceUrl: finalUrl,
      sourceKind: 'webpage',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: `This website blocked automated access (HTTP ${response.status}). Please copy and paste the relevant text below instead.`,
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      fetchStatus: 'unavailable',
      sourceUrl: finalUrl,
      sourceKind: 'webpage',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: `The website returned HTTP ${response.status} and could not be read. Please paste the text directly instead.`,
    };
  }

  if (response.headers.get('cf-mitigated')) {
    return {
      ok: false,
      fetchStatus: 'blocked',
      sourceUrl: finalUrl,
      sourceKind: 'webpage',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: 'This website uses bot protection that blocks automated reading. Please copy and paste the content directly instead.',
    };
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const isReadableType =
    !contentType ||
    contentType.includes('text/html') ||
    contentType.includes('text/plain') ||
    contentType.includes('text/markdown') ||
    contentType.includes('application/xhtml+xml') ||
    contentType.includes('application/json') ||
    contentType.includes('application/xml') ||
    contentType.includes('text/xml');

  if (!isReadableType) {
    return {
      ok: false,
      fetchStatus: 'unavailable',
      sourceUrl: finalUrl,
      sourceKind: 'webpage',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: `Unsupported content type (${contentType.split(';')[0] || 'binary'}). Please paste the readable text instead.`,
    };
  }

  const body = await readBodyWithCap(response, MAX_RESPONSE_BYTES);
  const isHtml = contentType.includes('html') || /^\s*(?:<!doctype\s+html|<html)/i.test(body.text);

  if (isHtml) {
    const extracted = extractReadableHtml(body.text);
    if (extracted.looksLikeBotChallenge) {
      return {
        ok: false,
        fetchStatus: 'blocked',
        sourceUrl: finalUrl,
        sourceTitle: extracted.title,
        sourceKind: 'webpage',
        extractedText: '',
        technicalDetails: [],
        truncated: false,
        message: 'This website presented a bot-verification or CAPTCHA page instead of the article. Please copy and paste the text directly below.',
      };
    }
    if (extracted.looksLikeLoginWall) {
      return {
        ok: false,
        fetchStatus: 'login_required',
        sourceUrl: finalUrl,
        sourceTitle: extracted.title,
        sourceKind: 'webpage',
        extractedText: '',
        technicalDetails: [],
        truncated: false,
        message: 'This website appears to require login before viewing the full content. Please copy and paste the text directly below.',
      };
    }

    const fullText = [extracted.description, extracted.text].filter(Boolean).join('\n\n');
    if (fullText.trim().length < 40) {
      return {
        ok: false,
        fetchStatus: 'unavailable',
        sourceUrl: finalUrl,
        sourceTitle: extracted.title,
        sourceKind: 'webpage',
        extractedText: '',
        technicalDetails: [],
        truncated: false,
        message: 'The page did not contain enough readable text (it may render only with JavaScript). Please paste the text directly below.',
      };
    }

    const truncated = fullText.length > MAX_EXTRACTED_CHARS || body.truncated;
    const sliced = fullText.slice(0, MAX_EXTRACTED_CHARS);
    return {
      ok: true,
      fetchStatus: 'ok',
      sourceUrl: finalUrl,
      sourceTitle: extracted.title || new URL(finalUrl).hostname,
      sourceKind: 'webpage',
      extractedText: sliced,
      technicalDetails: extractTechnicalDetails(sliced),
      truncated,
    };
  }

  // Plain text / Markdown / JSON / XML
  const plain = body.text.trim();
  if (plain.length < 15) {
    return {
      ok: false,
      fetchStatus: 'unavailable',
      sourceUrl: finalUrl,
      sourceKind: 'webpage',
      extractedText: '',
      technicalDetails: [],
      truncated: false,
      message: 'The link returned very little readable text. Please paste the content directly below.',
    };
  }

  const truncated = plain.length > MAX_EXTRACTED_CHARS || body.truncated;
  const sliced = plain.slice(0, MAX_EXTRACTED_CHARS);
  return {
    ok: true,
    fetchStatus: 'ok',
    sourceUrl: finalUrl,
    sourceTitle: new URL(finalUrl).hostname + new URL(finalUrl).pathname.slice(0, 60),
    sourceKind: 'webpage',
    extractedText: sliced,
    technicalDetails: extractTechnicalDetails(sliced),
    truncated,
  };
}
