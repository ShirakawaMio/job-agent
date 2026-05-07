import http from 'node:http';
import { config, requireTelegramConfig } from './config.js';
import { JsonStore } from './storage.js';
import { parseInboundEmail, readRequestBody, tokenFromRecipient } from './email-parser.js';
import { extractJobsFromEmail } from './job-extractor.js';
import { heuristicMatchJob } from './matcher.js';
import { matchWithCodex } from './codex-runner.js';
import { createSmtpServer } from './smtp-server.js';
import { TelegramClient, handleTelegramUpdate, matchNotificationText } from './telegram.js';

const store = new JsonStore(config.dataDir);
await store.load();

const telegram = config.telegramBotToken ? new TelegramClient(config.telegramBotToken) : null;

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/healthz') {
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && req.url?.startsWith('/telegram/webhook')) {
      return handleTelegramWebhook(req, res);
    }

    if (req.method === 'POST' && req.url?.startsWith('/email/inbound')) {
      return handleEmailInbound(req, res);
    }

    return json(res, 404, { error: 'not_found' });
  } catch (error) {
    const status = error.statusCode || 500;
    console.error(error);
    return json(res, status, { error: error.message });
  }
});

server.listen(config.port, () => {
  console.log(`job-agent listening on :${config.port}`);
});

if (config.smtp.enabled) {
  const smtpServer = createSmtpServer({
    hostname: config.smtp.hostname,
    alertEmailDomain: config.alertEmailDomain,
    maxMessageBytes: config.smtp.maxMessageBytes
  }, handleSmtpMessage);

  smtpServer.listen(config.smtp.port, () => {
    console.log(`job-agent SMTP receiver listening on :${config.smtp.port} for ${config.alertEmailDomain}`);
  });
}

async function handleTelegramWebhook(req, res) {
  requireTelegramConfig();
  verifyTelegramSecret(req);
  const body = await readRequestBody(req);
  const update = JSON.parse(body.toString('utf8') || '{}');
  await handleTelegramUpdate(update, { store, telegram, config });
  return json(res, 200, { ok: true });
}

async function handleEmailInbound(req, res) {
  requireTelegramConfig();
  verifyEmailSecret(req);
  const body = await readRequestBody(req);
  const email = parseInboundEmail(req, body);
  const token = tokenFromRecipient(email.recipient) || new URL(req.url, 'http://localhost').searchParams.get('token');
  const result = await processInboundEmail(email, token);
  return json(res, 200, result);
}

async function handleSmtpMessage(raw, envelope) {
  requireTelegramConfig();
  const req = { headers: { 'content-type': 'message/rfc822' } };
  const email = parseInboundEmail(req, Buffer.from(raw, 'utf8'));
  const envelopeRecipient = envelope.recipients.find((recipient) => tokenFromRecipient(recipient)) || '';
  const token = tokenFromRecipient(envelopeRecipient) || tokenFromRecipient(email.recipient);
  const recipient = envelope.recipients.join(', ') || email.recipient;
  const result = await processInboundEmail({ ...email, recipient }, token);
  console.log(`SMTP accepted ${result.jobs} job(s), pushed ${result.pushed} notification(s)`);
}

async function processInboundEmail(email, token) {
  const user = store.findUserByToken(token);
  if (!user) {
    throw Object.assign(new Error('unknown_recipient'), { statusCode: 404 });
  }

  const jobs = extractJobsFromEmail(email, config.maxJobsPerEmail);
  await store.recordInboundEmail(user, email, jobs);

  const pushed = [];
  for (const job of jobs) {
    const match = await matchJob(user, job);
    const saved = await store.upsertJobMatch(user, job, match);
    if (saved.isNew && shouldPush(saved.match)) {
      await telegram.sendMessage(user.chatId, matchNotificationText(saved.job, saved.match));
      pushed.push(saved.job.id);
    }
  }

  return { ok: true, jobs: jobs.length, pushed: pushed.length };
}

async function matchJob(user, job) {
  try {
    const codexMatch = await matchWithCodex(config, user, job);
    if (codexMatch) {
      return {
        score: clampScore(codexMatch.score),
        recommendation: codexMatch.recommendation || 'review_manually',
        confidence: codexMatch.confidence || 'medium',
        matchedReasons: Array.isArray(codexMatch.matchedReasons) ? codexMatch.matchedReasons.slice(0, 4) : [],
        gaps: Array.isArray(codexMatch.gaps) ? codexMatch.gaps.slice(0, 5) : [],
        caution: codexMatch.caution || 'Review the full posting before applying.',
        source: codexMatch.source || 'codex'
      };
    }
  } catch (error) {
    console.error(`Codex matching failed, using heuristic fallback: ${error.message}`);
  }
  return heuristicMatchJob(user, job);
}

function shouldPush(match) {
  return match.score >= config.minPushScore && match.recommendation !== 'skip';
}

function verifyTelegramSecret(req) {
  if (!config.telegramWebhookSecret) return;
  const got = req.headers['x-telegram-bot-api-secret-token'];
  if (got !== config.telegramWebhookSecret) {
    throw Object.assign(new Error('Invalid Telegram webhook secret.'), { statusCode: 401 });
  }
}

function verifyEmailSecret(req) {
  if (!config.emailWebhookSecret) return;
  const url = new URL(req.url, 'http://localhost');
  const got = req.headers['x-webhook-secret'] || url.searchParams.get('secret');
  if (got !== config.emailWebhookSecret) {
    throw Object.assign(new Error('Invalid email webhook secret.'), { statusCode: 401 });
  }
}

function clampScore(value) {
  const score = Number.parseInt(value, 10);
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(100, score));
}

function json(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}
