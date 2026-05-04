import { htmlDecode, normalizeSpace, stripHtml } from './utils.js';

export async function readRequestBody(req, maxBytes = 5 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      throw Object.assign(new Error('Request body too large.'), { statusCode: 413 });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function parseInboundEmail(req, body) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  const receivedAt = new Date().toISOString();

  if (contentType.includes('application/json')) {
    const payload = JSON.parse(body.toString('utf8') || '{}');
    return normalizeEmail({
      from: payload.from || payload.sender || payload.From || '',
      subject: payload.subject || payload.Subject || '',
      recipient: payload.recipient || payload.to || payload.To || payload.originalRecipient || '',
      text: payload.text || payload['body-plain'] || payload.bodyPlain || payload.strippedText || '',
      html: payload.html || payload['body-html'] || payload.bodyHtml || '',
      raw: payload.raw || '',
      receivedAt
    });
  }

  if (contentType.includes('application/x-www-form-urlencoded')) {
    const payload = parseLooseForm(body.toString('utf8'));
    return formEmail(payload, receivedAt);
  }

  if (contentType.includes('multipart/form-data')) {
    const payload = parseMultipartForm(body, contentType);
    return formEmail(payload, receivedAt);
  }

  return parseRawMime(body.toString('utf8'), receivedAt);
}

function formEmail(payload, receivedAt) {
    return normalizeEmail({
      from: payload.from || payload.sender || '',
      subject: payload.subject || '',
      recipient: payload.recipient || payload.to || payload['x-original-to'] || payload['original-recipient'] || '',
      text: payload.text || payload['body-plain'] || payload['stripped-text'] || '',
      html: payload.html || payload['body-html'] || '',
      raw: payload['body-mime'] || '',
      receivedAt
    });
}

function normalizeEmail(email) {
  const html = email.html || '';
  const text = email.text || (html ? stripHtml(html) : '');
  return {
    from: normalizeSpace(email.from),
    subject: normalizeSpace(email.subject),
    recipient: normalizeSpace(email.recipient),
    text,
    html,
    raw: email.raw || '',
    receivedAt: email.receivedAt
  };
}

function parseLooseForm(raw) {
  const params = new URLSearchParams(raw);
  const out = {};
  for (const [key, value] of params.entries()) {
    out[key.toLowerCase()] = value;
  }
  return out;
}

function parseMultipartForm(body, contentType) {
  const boundary = String(contentType || '').match(/boundary="?([^";]+)"?/i)?.[1];
  if (!boundary) return {};

  const raw = body.toString('utf8');
  const out = {};
  for (const part of raw.split(`--${boundary}`)) {
    if (!part || part === '--' || part === '--\r\n') continue;
    const [headerRaw, ...bodyParts] = part.replace(/^\r?\n/, '').split(/\r?\n\r?\n/);
    const headers = parseHeaders(headerRaw || '');
    const disposition = headers['content-disposition'] || '';
    const name = disposition.match(/\bname="([^"]+)"/i)?.[1];
    if (!name) continue;

    let value = bodyParts.join('\n\n');
    value = value.replace(/\r?\n--$/, '').replace(/\r?\n$/, '');
    out[name.toLowerCase()] = value;
  }
  return out;
}

function parseRawMime(raw, receivedAt) {
  const [headerPart, ...bodyParts] = raw.split(/\r?\n\r?\n/);
  const headers = parseHeaders(headerPart || '');
  const body = bodyParts.join('\n\n');
  const contentType = headers['content-type'] || '';
  const boundaryMatch = contentType.match(/boundary="?([^";]+)"?/i);

  let text = '';
  let html = '';
  if (boundaryMatch) {
    const boundary = boundaryMatch[1];
    for (const part of body.split(`--${boundary}`)) {
      const [partHeaderRaw, ...partBodyParts] = part.split(/\r?\n\r?\n/);
      const partHeaders = parseHeaders(partHeaderRaw || '');
      const partBody = decodeMimeBody(partBodyParts.join('\n\n'), partHeaders);
      const partType = String(partHeaders['content-type'] || '').toLowerCase();
      if (!text && partType.includes('text/plain')) text = partBody;
      if (!html && partType.includes('text/html')) html = partBody;
    }
  } else if (contentType.toLowerCase().includes('text/html')) {
    html = decodeMimeBody(body, headers);
  } else {
    text = decodeMimeBody(body, headers);
  }

  return normalizeEmail({
    from: decodeMimeHeader(headers.from || ''),
    subject: decodeMimeHeader(headers.subject || ''),
    recipient: decodeMimeHeader(headers.to || headers['delivered-to'] || headers['x-original-to'] || ''),
    text,
    html,
    raw,
    receivedAt
  });
}

function parseHeaders(raw) {
  const headers = {};
  let current = '';
  for (const line of String(raw || '').split(/\r?\n/)) {
    if (/^\s/.test(line)) {
      current += ` ${line.trim()}`;
      continue;
    }
    if (current) addHeader(headers, current);
    current = line;
  }
  if (current) addHeader(headers, current);
  return headers;
}

function addHeader(headers, line) {
  const index = line.indexOf(':');
  if (index === -1) return;
  headers[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim();
}

function decodeMimeBody(body, headers) {
  const encoding = String(headers['content-transfer-encoding'] || '').toLowerCase();
  if (encoding.includes('base64')) {
    return Buffer.from(String(body || '').replace(/\s/g, ''), 'base64').toString('utf8');
  }
  if (encoding.includes('quoted-printable')) {
    return decodeQuotedPrintable(body);
  }
  return String(body || '');
}

function decodeQuotedPrintable(value) {
  return String(value || '')
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function decodeMimeHeader(value) {
  return htmlDecode(String(value || '').replace(/=\?utf-8\?b\?([^?]+)\?=/gi, (_, encoded) => {
    return Buffer.from(encoded, 'base64').toString('utf8');
  }).replace(/=\?utf-8\?q\?([^?]+)\?=/gi, (_, encoded) => {
    return decodeQuotedPrintable(encoded.replace(/_/g, ' '));
  }));
}

export function tokenFromRecipient(recipient) {
  const match = String(recipient || '').toLowerCase().match(/\bjobs\+([a-z0-9_-]+)@/);
  return match ? match[1] : '';
}
