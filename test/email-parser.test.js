import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInboundEmail, tokenFromRecipient } from '../src/email-parser.js';

test('parses JSON inbound email payloads', () => {
  const req = { headers: { 'content-type': 'application/json' } };
  const body = Buffer.from(JSON.stringify({
    from: 'jobs@stepstone.de',
    to: 'jobs+abc123@example.com',
    subject: 'Jobs',
    html: '<p>Hello</p>'
  }));
  const email = parseInboundEmail(req, body);
  assert.equal(email.from, 'jobs@stepstone.de');
  assert.equal(email.recipient, 'jobs+abc123@example.com');
  assert.equal(email.text.trim(), 'Hello');
});

test('extracts inbound token from recipient', () => {
  assert.equal(tokenFromRecipient('Jobs+AbC123@example.com'), 'abc123');
});

test('parses multipart inbound email payloads', () => {
  const boundary = 'abc123';
  const req = { headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
  const raw = [
    `--${boundary}`,
    'Content-Disposition: form-data; name="from"',
    '',
    'jobs-noreply@linkedin.com',
    `--${boundary}`,
    'Content-Disposition: form-data; name="to"',
    '',
    'jobs+abc123@example.com',
    `--${boundary}`,
    'Content-Disposition: form-data; name="subject"',
    '',
    'New jobs',
    `--${boundary}`,
    'Content-Disposition: form-data; name="body-html"',
    '',
    '<p>Backend Engineer</p>',
    `--${boundary}--`,
    ''
  ].join('\r\n');

  const email = parseInboundEmail(req, Buffer.from(raw));
  assert.equal(email.from, 'jobs-noreply@linkedin.com');
  assert.equal(email.recipient, 'jobs+abc123@example.com');
  assert.equal(email.text.trim(), 'Backend Engineer');
});
