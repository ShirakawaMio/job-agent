import { htmlDecode, normalizeSpace, sha256, stripHtml } from './utils.js';

const RELEVANT_HOSTS = [
  'linkedin.com',
  'www.linkedin.com',
  'stepstone.de',
  'www.stepstone.de',
  'stepstone.com',
  'www.stepstone.com'
];

export function extractJobsFromEmail(email, maxJobs = 25) {
  const anchors = extractAnchors(email.html);
  const textUrls = extractUrls(email.text);
  const candidates = [
    ...anchors.map((anchor) => ({ url: anchor.href, title: anchor.text })),
    ...textUrls.map((url) => ({ url, title: '' }))
  ];

  const seen = new Set();
  const text = normalizeSpace(`${email.subject}\n${stripHtml(email.html)}\n${email.text}`);
  const jobs = [];

  for (const candidate of candidates) {
    const url = canonicalizeUrl(candidate.url);
    if (!url || seen.has(url) || !isRelevantJobUrl(url)) continue;
    seen.add(url);

    const source = detectSource(url, email);
    const title = cleanTitle(candidate.title) || inferTitle(text, source) || 'Untitled job';
    const company = inferCompany(text, title);
    const location = inferLocation(text);
    const description = buildDescription(email, candidate.title);
    const dedupKey = url || `${source}:${title}:${company}:${location}`;

    jobs.push({
      source,
      title,
      company,
      location,
      url,
      description,
      alertSubject: email.subject,
      from: email.from,
      dedupKey,
      extractedAt: new Date().toISOString()
    });
    if (jobs.length >= maxJobs) break;
  }

  return jobs.length ? jobs : fallbackSingleJob(email, text);
}

export function extractAnchors(html) {
  const anchors = [];
  const re = /<a\b[^>]*href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(String(html || '')))) {
    anchors.push({
      href: htmlDecode(match[2]),
      text: normalizeSpace(stripHtml(match[3]))
    });
  }
  return anchors;
}

function extractUrls(text) {
  const urls = [];
  const re = /https?:\/\/[^\s<>"')]+/gi;
  let match;
  while ((match = re.exec(String(text || '')))) {
    urls.push(match[0]);
  }
  return urls;
}

export function canonicalizeUrl(rawUrl) {
  const decoded = htmlDecode(String(rawUrl || '').trim());
  if (!decoded) return '';

  let parsed;
  try {
    parsed = new URL(decoded);
  } catch {
    return '';
  }

  for (const key of ['url', 'u', 'q', 'target', 'redirect', 'redirectUrl']) {
    const nested = parsed.searchParams.get(key);
    if (nested && /^https?:\/\//i.test(nested)) {
      return canonicalizeUrl(nested);
    }
  }

  parsed.hash = '';
  for (const key of [...parsed.searchParams.keys()]) {
    if (/^(utm_|trk|tracking|mc_|cid|ref|lipi|midToken|midSig|eid|campaign)/i.test(key)) {
      parsed.searchParams.delete(key);
    }
  }

  if (parsed.hostname.endsWith('linkedin.com')) {
    const jobId = parsed.pathname.match(/\/jobs\/view\/(\d+)/);
    if (jobId) return `https://www.linkedin.com/jobs/view/${jobId[1]}/`;
  }

  parsed.hostname = parsed.hostname.toLowerCase();
  return parsed.toString();
}

function isRelevantJobUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (!RELEVANT_HOSTS.some((candidate) => host === candidate || host.endsWith(`.${candidate}`))) {
      return false;
    }
    const path = parsed.pathname.toLowerCase();
    return path.includes('/jobs/') || path.includes('/job/') || host.includes('stepstone');
  } catch {
    return false;
  }
}

function detectSource(url, email) {
  const urlText = String(url || '').toLowerCase();
  if (urlText.includes('linkedin')) return 'linkedin';
  if (urlText.includes('stepstone')) return 'stepstone';

  const haystack = `${email.from} ${email.subject}`.toLowerCase();
  if (haystack.includes('linkedin')) return 'linkedin';
  if (haystack.includes('stepstone')) return 'stepstone';
  return 'unknown';
}

function cleanTitle(value) {
  const text = normalizeSpace(value)
    .replace(/^(view|apply|bewerben|ansehen|details?|job ansehen)\b[:\s-]*/i, '')
    .replace(/\s+\|\s+linkedin$/i, '')
    .replace(/\s+-\s+linkedin$/i, '');
  if (!text || text.length < 4 || text.length > 140) return '';
  return text;
}

function inferTitle(text, source) {
  const lines = String(text || '').split(/[.\n]/).map(normalizeSpace).filter(Boolean);
  return lines.find((line) => {
    const lowered = line.toLowerCase();
    return line.length <= 120
      && (lowered.includes('engineer') || lowered.includes('developer') || lowered.includes('manager')
        || lowered.includes('consultant') || lowered.includes('entwickler') || lowered.includes('software'));
  }) || (source === 'linkedin' ? 'LinkedIn job alert' : source === 'stepstone' ? 'StepStone job alert' : '');
}

function inferCompany(text, title) {
  const haystack = String(text || '');
  const titleIndex = title ? haystack.indexOf(title) : -1;
  if (titleIndex >= 0) {
    const after = haystack.slice(titleIndex + title.length, titleIndex + title.length + 180);
    const match = after.match(/\b(?:at|bei|von)\s+([A-ZÄÖÜ][\w .&+-]{2,60})/);
    if (match) return normalizeSpace(match[1]);
  }
  return 'Unknown company';
}

function inferLocation(text) {
  const match = String(text || '').match(/\b(Berlin|Munich|München|Hamburg|Cologne|Köln|Frankfurt|Stuttgart|Düsseldorf|Remote|Hybrid|Germany|Deutschland)\b/i);
  return match ? normalizeSpace(match[1]) : 'Unknown location';
}

function buildDescription(email, title) {
  const base = normalizeSpace(`${email.subject}. ${title || ''}. ${stripHtml(email.html) || email.text}`);
  return base.slice(0, 5000);
}

function fallbackSingleJob(email, text) {
  const source = detectSource('', email);
  if (source === 'unknown') return [];
  return [{
    source,
    title: inferTitle(text, source) || `${source} job alert`,
    company: inferCompany(text, ''),
    location: inferLocation(text),
    url: '',
    description: normalizeSpace(text).slice(0, 5000),
    alertSubject: email.subject,
    from: email.from,
    dedupKey: sha256(`${email.from}:${email.subject}:${normalizeSpace(text).slice(0, 500)}`),
    extractedAt: new Date().toISOString()
  }];
}
