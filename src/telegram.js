import { saveTelegramDocument } from './resume.js';
import { splitCommand, truncate } from './utils.js';

export class TelegramClient {
  constructor(token) {
    this.token = token;
    this.baseUrl = `https://api.telegram.org/bot${token}`;
  }

  async api(method, payload = {}) {
    const response = await fetch(`${this.baseUrl}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.ok === false) {
      throw new Error(`Telegram ${method} failed: ${JSON.stringify(body)}`);
    }
    return body.result;
  }

  sendMessage(chatId, text, options = {}) {
    return this.api('sendMessage', {
      chat_id: chatId,
      text: truncate(text),
      disable_web_page_preview: true,
      ...options
    });
  }

  async downloadFile(fileId, targetPath) {
    const file = await this.api('getFile', { file_id: fileId });
    const response = await fetch(`https://api.telegram.org/file/bot${this.token}/${file.file_path}`);
    if (!response.ok) throw new Error(`Telegram file download failed with ${response.status}`);
    const arrayBuffer = await response.arrayBuffer();
    await import('node:fs/promises').then((fs) => fs.writeFile(targetPath, Buffer.from(arrayBuffer)));
  }
}

export async function handleTelegramUpdate(update, context) {
  const message = update.message || update.edited_message;
  if (!message?.chat?.id) return;

  const { store, telegram, config } = context;
  const user = await store.upsertTelegramUser(message, config.alertEmailDomain);

  if (message.document) {
    const saved = await saveTelegramDocument(telegram, message, config.dataDir);
    await store.updateUser(user.chatId, {
      resumeFile: { path: saved.path, filename: saved.filename },
      resumeText: saved.text || user.resumeText || ''
    });
    const note = saved.text
      ? `Resume saved and ${saved.text.length} characters of text were extracted.`
      : 'Resume file saved, but no text could be extracted. Send /set_resume followed by plain resume text for better matching.';
    await telegram.sendMessage(user.chatId, note);
    return;
  }

  const text = message.text || '';
  if (!text) return;

  const { command, args } = splitCommand(text);
  switch (command) {
    case '/start':
      await telegram.sendMessage(user.chatId, onboardingText(user, config));
      break;
    case '/help':
      await telegram.sendMessage(user.chatId, helpText(user));
      break;
    case '/set_resume':
      if (!args) {
        await telegram.sendMessage(user.chatId, 'Usage: /set_resume paste your resume text after the command.');
        break;
      }
      await store.updateUser(user.chatId, { resumeText: args });
      await telegram.sendMessage(user.chatId, `Resume text saved (${args.length} characters).`);
      break;
    case '/set_requirements':
      if (!args) {
        await telegram.sendMessage(user.chatId, 'Usage: /set_requirements paste target role, location, language, stack, salary, and constraints after the command.');
        break;
      }
      await store.updateUser(user.chatId, { requirements: args });
      await telegram.sendMessage(user.chatId, 'Requirements saved.');
      break;
    case '/settings':
      await telegram.sendMessage(user.chatId, settingsText(store.getUser(user.chatId)));
      break;
    case '/jobs':
      await telegram.sendMessage(user.chatId, jobsText(store.listMatches(user.chatId, 10)));
      break;
    default:
      await telegram.sendMessage(user.chatId, 'Unknown command. Use /help for available commands.');
  }
}

export function onboardingText(user, config) {
  return [
    'Job alert filtering is ready.',
    '',
    `Forward LinkedIn or StepStone job alert emails to: ${user.inboundAddress}`,
    '',
    'Next steps:',
    '1. Upload a resume file, or send /set_resume followed by resume text.',
    '2. Send /set_requirements followed by your target role, location, stack, language, salary, and constraints.',
    '3. Forward job alert emails to the address above.',
    '',
    config.publicBaseUrl ? `Inbound endpoint: ${config.publicBaseUrl}/email/inbound` : 'Set PUBLIC_BASE_URL before using provider webhooks.'
  ].join('\n');
}

function helpText(user) {
  return [
    'Commands:',
    '/start - show forwarding address',
    '/set_resume <text> - save resume text',
    '/set_requirements <text> - save filtering requirements',
    '/settings - show current setup',
    '/jobs - show recent matches',
    '',
    `Forward job alerts to ${user.inboundAddress}. Only likely matches are pushed in real time.`
  ].join('\n');
}

function settingsText(user) {
  return [
    `Inbound address: ${user.inboundAddress}`,
    `Resume text: ${user.resumeText ? `${user.resumeText.length} characters` : 'missing'}`,
    `Resume file: ${user.resumeFile?.filename || 'missing'}`,
    `Requirements: ${user.requirements ? user.requirements.slice(0, 700) : 'missing'}`
  ].join('\n');
}

export function jobsText(items) {
  if (!items.length) return 'No matches yet.';
  return items.map(({ job, match }, index) => {
    return [
      `${index + 1}. ${job.title}`,
      `${job.company} - ${job.location}`,
      `Score: ${match.score} (${match.recommendation})`,
      job.url || 'No URL extracted'
    ].join('\n');
  }).join('\n\n');
}

export function matchNotificationText(job, match) {
  return [
    `${job.source.toUpperCase()} match: ${job.title}`,
    `${job.company} - ${job.location}`,
    `Score: ${match.score} (${match.recommendation}, ${match.confidence} confidence)`,
    '',
    'Why:',
    ...match.matchedReasons.map((reason) => `- ${reason}`),
    '',
    match.gaps?.length ? `Gaps:\n${match.gaps.map((gap) => `- ${gap}`).join('\n')}` : 'Gaps: none obvious from alert text.',
    '',
    `Caution: ${match.caution}`,
    '',
    job.url || 'No direct URL extracted.'
  ].join('\n');
}
