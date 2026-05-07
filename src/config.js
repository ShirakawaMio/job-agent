import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function intEnv(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function boolEnv(name, fallback = false) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

export const config = {
  rootDir,
  port: intEnv('PORT', 3000),
  publicBaseUrl: process.env.PUBLIC_BASE_URL || '',
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramWebhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || '',
  emailWebhookSecret: process.env.EMAIL_WEBHOOK_SECRET || '',
  alertEmailDomain: process.env.ALERT_EMAIL_DOMAIN || 'example.com',
  dataDir: process.env.DATA_DIR || path.join(rootDir, 'data'),
  minPushScore: intEnv('MIN_PUSH_SCORE', 65),
  maxJobsPerEmail: intEnv('MAX_JOBS_PER_EMAIL', 25),
  smtp: {
    enabled: boolEnv('SMTP_ENABLED', false),
    port: intEnv('SMTP_PORT', 2525),
    hostname: process.env.SMTP_HOSTNAME || process.env.ALERT_EMAIL_DOMAIN || 'localhost',
    maxMessageBytes: intEnv('SMTP_MAX_MESSAGE_BYTES', 5 * 1024 * 1024)
  },
  codex: {
    enabled: boolEnv('CODEX_MATCHING_ENABLED', false),
    command: process.env.CODEX_MATCH_COMMAND || '',
    timeoutMs: intEnv('CODEX_MATCH_TIMEOUT_MS', 120000)
  }
};

export function requireTelegramConfig() {
  if (!config.telegramBotToken) {
    throw new Error('TELEGRAM_BOT_TOKEN is required to send Telegram messages.');
  }
}
