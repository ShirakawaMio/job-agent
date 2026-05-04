import { normalizeSpace } from './utils.js';

const STOPWORDS = new Set([
  'and', 'the', 'for', 'with', 'you', 'your', 'our', 'are', 'this', 'that', 'from', 'have',
  'has', 'will', 'can', 'job', 'role', 'team', 'work', 'about', 'into', 'auf', 'und', 'der',
  'die', 'das', 'mit', 'ein', 'eine', 'wir', 'sie', 'für', 'von', 'den', 'dem', 'des', 'ist',
  'im', 'in', 'zu', 'als', 'bei'
]);

const TECH_ALIASES = new Map([
  ['nodejs', 'node'],
  ['node.js', 'node'],
  ['typescript', 'ts'],
  ['javascript', 'js'],
  ['kubernetes', 'k8s'],
  ['postgresql', 'postgres'],
  ['amazon', 'aws']
]);

export function heuristicMatchJob(user, job) {
  const resumeText = user.resumeText || '';
  const requirementsText = user.requirements || '';
  const jobText = `${job.title} ${job.company} ${job.location} ${job.description}`;

  const resumeTerms = keywordSet(resumeText);
  const requirementTerms = keywordSet(requirementsText);
  const jobTerms = keywordSet(jobText);
  const titleTerms = keywordSet(job.title);

  const resumeOverlap = intersection([...resumeTerms], jobTerms);
  const requirementOverlap = intersection([...requirementTerms], jobTerms);
  const titleOverlap = intersection([...titleTerms], resumeTerms);
  const gaps = [...requirementTerms]
    .filter((term) => !jobTerms.has(term))
    .slice(0, 5);

  let score = 35;
  score += Math.min(25, resumeOverlap.length * 2);
  score += Math.min(25, requirementOverlap.length * 3);
  score += Math.min(10, titleOverlap.length * 3);
  if (locationLooksCompatible(requirementsText, jobText)) score += 5;
  if (looksIrrelevant(jobText, requirementsText)) score -= 25;
  if (!resumeText) score -= 15;
  if (!requirementsText) score -= 10;
  score = Math.max(0, Math.min(100, score));

  const recommendation = score >= 78 ? 'strong_match'
    : score >= 65 ? 'possible_match'
      : score >= 50 ? 'review_manually'
        : 'skip';

  return {
    score,
    recommendation,
    confidence: resumeText && requirementsText ? 'medium' : 'low',
    matchedReasons: buildReasons(resumeOverlap, requirementOverlap, titleOverlap, job),
    gaps: gaps.map((term) => `Requirement or preference "${term}" was not visible in the alert text.`),
    caution: buildCaution(user, job),
    source: 'heuristic'
  };
}

function keywordSet(text) {
  const normalized = normalizeSpace(String(text || '').toLowerCase()
    .replace(/c\+\+/g, 'cplusplus')
    .replace(/c#/g, 'csharp')
    .replace(/node\.js/g, 'nodejs'));

  const terms = new Set();
  for (const token of normalized.match(/[a-z0-9äöüß.+#-]{3,}/gi) || []) {
    const clean = token.replace(/^[^a-z0-9äöüß]+|[^a-z0-9äöüß]+$/gi, '');
    if (!clean || STOPWORDS.has(clean)) continue;
    terms.add(TECH_ALIASES.get(clean) || clean);
  }
  return terms;
}

function intersection(values, set) {
  return values.filter((value) => set.has(value));
}

function locationLooksCompatible(requirementsText, jobText) {
  const req = requirementsText.toLowerCase();
  const job = jobText.toLowerCase();
  if (!req) return false;
  if (req.includes('remote') && job.includes('remote')) return true;
  for (const city of ['berlin', 'munich', 'münchen', 'hamburg', 'frankfurt', 'cologne', 'köln']) {
    if (req.includes(city) && job.includes(city)) return true;
  }
  if ((req.includes('germany') || req.includes('deutschland')) && (job.includes('germany') || job.includes('deutschland'))) {
    return true;
  }
  return false;
}

function looksIrrelevant(jobText, requirementsText) {
  const req = requirementsText.toLowerCase();
  const job = jobText.toLowerCase();
  if (req.includes('backend') && /\b(sales|account executive|marketing)\b/.test(job)) return true;
  if (req.includes('software') && /\b(nurse|driver|warehouse|lager)\b/.test(job)) return true;
  return false;
}

function buildReasons(resumeOverlap, requirementOverlap, titleOverlap, job) {
  const reasons = [];
  if (titleOverlap.length) {
    reasons.push(`The title "${job.title}" shares resume terms: ${titleOverlap.slice(0, 5).join(', ')}.`);
  }
  if (requirementOverlap.length) {
    reasons.push(`The alert text matches stated preferences: ${requirementOverlap.slice(0, 6).join(', ')}.`);
  }
  if (resumeOverlap.length) {
    reasons.push(`Resume terms also appear in the alert: ${resumeOverlap.slice(0, 6).join(', ')}.`);
  }
  if (!reasons.length) {
    reasons.push('The alert text is too thin for a strong evidence-based match.');
  }
  return reasons.slice(0, 3);
}

function buildCaution(user, job) {
  if (!job.url) {
    return 'No direct job URL was extracted, so this should be treated as a low-detail alert match.';
  }
  if (!user.resumeText) {
    return 'Resume text is missing or could not be extracted; upload a text resume or set it with /set_resume for better filtering.';
  }
  if (!user.requirements) {
    return 'Requirements are missing; set them with /set_requirements for better filtering.';
  }
  return 'Match is based on the job alert content only. Review the full posting before applying.';
}
