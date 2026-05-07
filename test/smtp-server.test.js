import net from 'node:net';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSmtpServer, isAcceptedRecipient, parseSmtpPath } from '../src/smtp-server.js';

test('parses SMTP paths', () => {
  assert.equal(parseSmtpPath('<Jobs+AbC123@example.com>'), 'jobs+abc123@example.com');
  assert.equal(parseSmtpPath('jobs+abc123@example.com'), 'jobs+abc123@example.com');
});

test('accepts only tokenized recipients for the configured alert domain', () => {
  assert.equal(isAcceptedRecipient('jobs+abc123@example.com', 'example.com'), true);
  assert.equal(isAcceptedRecipient('info@example.com', 'example.com'), false);
  assert.equal(isAcceptedRecipient('jobs+abc123@other.example', 'example.com'), false);
});

test('receives a minimal SMTP message', async () => {
  let received = null;
  const server = createSmtpServer({
    hostname: 'mail.example.com',
    alertEmailDomain: 'example.com',
    maxMessageBytes: 1024 * 1024
  }, async (raw, envelope) => {
    received = { raw, envelope };
  });

  await listen(server);
  const port = server.address().port;

  const transcript = await smtpSession(port, [
    'EHLO test.local',
    'MAIL FROM:<alerts@linkedin.com>',
    'RCPT TO:<jobs+abc123@example.com>',
    'DATA',
    'From: alerts@linkedin.com',
    'To: jobs+abc123@example.com',
    'Subject: Job alert',
    '',
    'https://www.linkedin.com/jobs/view/123456/',
    '.',
    'QUIT'
  ]);

  await close(server);

  assert.match(transcript, /250 2\.0\.0 Message accepted/);
  assert.equal(received.envelope.mailFrom, 'alerts@linkedin.com');
  assert.deepEqual(received.envelope.recipients, ['jobs+abc123@example.com']);
  assert.match(received.raw, /Subject: Job alert/);
});

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

function smtpSession(port, lines) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ port, host: '127.0.0.1' });
    let transcript = '';
    let sent = false;

    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      transcript += chunk;
      if (!sent) {
        sent = true;
        socket.write(`${lines.join('\r\n')}\r\n`);
      }
    });
    socket.on('error', reject);
    socket.on('end', () => resolve(transcript));
    socket.on('close', () => resolve(transcript));
  });
}
