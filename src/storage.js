import fs from 'node:fs/promises';
import path from 'node:path';
import { nowIso, randomToken, sha256 } from './utils.js';

function defaultState() {
  return {
    users: {},
    jobs: {},
    matches: {},
    emails: []
  };
}

export class JsonStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.filePath = path.join(dataDir, 'state.json');
    this.state = null;
    this.writeQueue = Promise.resolve();
  }

  async load() {
    await fs.mkdir(this.dataDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      this.state = { ...defaultState(), ...JSON.parse(raw) };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      this.state = defaultState();
      await this.save();
    }
  }

  async save() {
    if (!this.state) this.state = defaultState();
    const payload = JSON.stringify(this.state, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      const tmpPath = `${this.filePath}.tmp`;
      await fs.writeFile(tmpPath, payload);
      await fs.rename(tmpPath, this.filePath);
    });
    return this.writeQueue;
  }

  ensureLoaded() {
    if (!this.state) throw new Error('Store is not loaded.');
  }

  getUser(chatId) {
    this.ensureLoaded();
    return this.state.users[String(chatId)] || null;
  }

  findUserByToken(token) {
    this.ensureLoaded();
    const normalized = String(token || '').toLowerCase();
    return Object.values(this.state.users).find((user) => user.inboundToken === normalized) || null;
  }

  async upsertTelegramUser(message, alertEmailDomain) {
    this.ensureLoaded();
    const chatId = String(message.chat.id);
    const existing = this.state.users[chatId];
    if (existing) {
      existing.telegram = telegramProfile(message);
      existing.updatedAt = nowIso();
      await this.save();
      return existing;
    }

    let token;
    do {
      token = randomToken(8).toLowerCase();
    } while (this.findUserByToken(token));

    const user = {
      id: chatId,
      chatId,
      inboundToken: token,
      inboundAddress: `jobs+${token}@${alertEmailDomain}`,
      telegram: telegramProfile(message),
      resumeText: '',
      resumeFile: null,
      requirements: '',
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    this.state.users[chatId] = user;
    await this.save();
    return user;
  }

  async updateUser(chatId, patch) {
    this.ensureLoaded();
    const user = this.state.users[String(chatId)];
    if (!user) throw new Error(`Unknown user ${chatId}`);
    Object.assign(user, patch, { updatedAt: nowIso() });
    await this.save();
    return user;
  }

  async recordInboundEmail(user, email, jobs) {
    this.ensureLoaded();
    this.state.emails.push({
      id: sha256(`${user.id}:${email.receivedAt}:${email.subject}:${email.from}`).slice(0, 16),
      userId: user.id,
      from: email.from,
      subject: email.subject,
      recipient: email.recipient,
      receivedAt: email.receivedAt,
      jobCount: jobs.length
    });
    if (this.state.emails.length > 1000) {
      this.state.emails = this.state.emails.slice(-1000);
    }
    await this.save();
  }

  async upsertJobMatch(user, job, match) {
    this.ensureLoaded();
    const id = sha256(`${user.id}:${job.dedupKey}`).slice(0, 24);
    const existing = this.state.jobs[id];
    const savedJob = {
      ...(existing || {}),
      ...job,
      id,
      userId: user.id,
      firstSeenAt: existing?.firstSeenAt || nowIso(),
      lastSeenAt: nowIso(),
      duplicateCount: existing ? (existing.duplicateCount || 1) + 1 : 1
    };
    this.state.jobs[id] = savedJob;
    this.state.matches[id] = {
      ...match,
      jobId: id,
      userId: user.id,
      updatedAt: nowIso()
    };
    await this.save();
    return { job: savedJob, match: this.state.matches[id], isNew: !existing };
  }

  listMatches(chatId, limit = 10) {
    this.ensureLoaded();
    const userId = String(chatId);
    return Object.values(this.state.matches)
      .filter((match) => match.userId === userId)
      .map((match) => ({ match, job: this.state.jobs[match.jobId] }))
      .filter((item) => item.job)
      .sort((a, b) => String(b.match.updatedAt).localeCompare(String(a.match.updatedAt)))
      .slice(0, limit);
  }
}

function telegramProfile(message) {
  const from = message.from || {};
  return {
    firstName: from.first_name || '',
    lastName: from.last_name || '',
    username: from.username || '',
    languageCode: from.language_code || ''
  };
}
