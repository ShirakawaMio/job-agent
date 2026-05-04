import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { safeFilename } from './utils.js';

export async function saveTelegramDocument(telegram, message, filesDir) {
  const document = message.document;
  if (!document) throw new Error('Message has no document.');

  const filename = safeFilename(document.file_name || `resume-${document.file_id}`);
  const resumeDir = path.join(filesDir, 'files', 'resumes', String(message.chat.id));
  await fs.mkdir(resumeDir, { recursive: true });
  const targetPath = path.join(resumeDir, `${Date.now()}-${filename}`);
  await telegram.downloadFile(document.file_id, targetPath);

  const text = await extractResumeText(targetPath, document.mime_type || '', filename);
  return { path: targetPath, filename, text };
}

async function extractResumeText(filePath, mimeType, filename) {
  const lowered = filename.toLowerCase();
  if (mimeType.startsWith('text/') || lowered.endsWith('.txt') || lowered.endsWith('.md')) {
    return fs.readFile(filePath, 'utf8');
  }
  if (lowered.endsWith('.pdf') || mimeType === 'application/pdf') {
    try {
      return await pdftotext(filePath);
    } catch {
      return '';
    }
  }
  return '';
}

function pdftotext(filePath) {
  return new Promise((resolve, reject) => {
    const child = spawn('pdftotext', [filePath, '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `pdftotext exited with ${code}`));
    });
  });
}
