import net from 'node:net';
import { tokenFromRecipient } from './email-parser.js';

export function createSmtpServer(options, onMessage) {
  const settings = {
    hostname: options.hostname || 'localhost',
    alertEmailDomain: String(options.alertEmailDomain || '').toLowerCase(),
    maxMessageBytes: options.maxMessageBytes || 5 * 1024 * 1024
  };

  return net.createServer((socket) => handleConnection(socket, settings, onMessage));
}

export function parseSmtpPath(value) {
  const match = String(value || '').match(/<([^<>]+)>/);
  return (match ? match[1] : String(value || '')).trim().toLowerCase();
}

export function isAcceptedRecipient(address, alertEmailDomain) {
  const parsed = parseSmtpPath(address);
  const [localPart, domain] = parsed.split('@');
  return Boolean(
    localPart
    && domain
    && domain.toLowerCase() === String(alertEmailDomain || '').toLowerCase()
    && tokenFromRecipient(parsed)
  );
}

function handleConnection(socket, settings, onMessage) {
  socket.setEncoding('utf8');
  socket.setTimeout(120000);

  const state = {
    buffer: '',
    draining: false,
    dataMode: false,
    mailFrom: '',
    recipients: [],
    dataLines: [],
    dataBytes: 0
  };

  write(socket, `220 ${settings.hostname} ESMTP job-agent`);

  socket.on('data', (chunk) => {
    state.buffer += chunk;
    void drainLines(socket, state, settings, onMessage);
  });

  socket.on('timeout', () => {
    write(socket, '421 4.4.2 Timeout');
    socket.end();
  });
}

async function drainLines(socket, state, settings, onMessage) {
  if (state.draining) return;
  state.draining = true;
  try {
    while (!socket.destroyed) {
      const newline = state.buffer.indexOf('\n');
      if (newline === -1) break;
      const rawLine = state.buffer.slice(0, newline);
      state.buffer = state.buffer.slice(newline + 1);
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      await handleLine(socket, state, settings, onMessage, line);
    }
  } finally {
    state.draining = false;
    if (state.buffer.includes('\n')) {
      void drainLines(socket, state, settings, onMessage);
    }
  }
}

async function handleLine(socket, state, settings, onMessage, line) {
  if (state.dataMode) {
    if (line === '.') {
      await finishMessage(socket, state, onMessage);
      return;
    }

    const unescapedLine = line.startsWith('..') ? line.slice(1) : line;
    state.dataBytes += Buffer.byteLength(unescapedLine) + 2;
    if (state.dataBytes > settings.maxMessageBytes) {
      write(socket, '552 5.3.4 Message size exceeds fixed limit');
      socket.end();
      return;
    }
    state.dataLines.push(unescapedLine);
    return;
  }

  const command = line.match(/^([A-Za-z]+)(?:\s+(.*))?$/);
  if (!command) {
    write(socket, '500 5.5.2 Syntax error');
    return;
  }

  const verb = command[1].toUpperCase();
  const arg = command[2] || '';

  switch (verb) {
    case 'EHLO':
    case 'HELO':
      write(socket, `250-${settings.hostname}`);
      write(socket, `250-SIZE ${settings.maxMessageBytes}`);
      write(socket, '250 8BITMIME');
      break;
    case 'MAIL':
      if (!/^FROM:/i.test(arg)) {
        write(socket, '501 5.5.4 Expected MAIL FROM');
        break;
      }
      state.mailFrom = parseSmtpPath(arg.replace(/^FROM:/i, ''));
      state.recipients = [];
      state.dataLines = [];
      state.dataBytes = 0;
      write(socket, '250 2.1.0 Sender OK');
      break;
    case 'RCPT': {
      if (!state.mailFrom) {
        write(socket, '503 5.5.1 Need MAIL FROM first');
        break;
      }
      if (!/^TO:/i.test(arg)) {
        write(socket, '501 5.5.4 Expected RCPT TO');
        break;
      }
      const recipient = parseSmtpPath(arg.replace(/^TO:/i, ''));
      if (!isAcceptedRecipient(recipient, settings.alertEmailDomain)) {
        write(socket, '550 5.1.1 Unknown or unsupported recipient');
        break;
      }
      state.recipients.push(recipient);
      write(socket, '250 2.1.5 Recipient OK');
      break;
    }
    case 'DATA':
      if (!state.mailFrom || !state.recipients.length) {
        write(socket, '503 5.5.1 Need MAIL FROM and RCPT TO first');
        break;
      }
      state.dataMode = true;
      state.dataLines = [];
      state.dataBytes = 0;
      write(socket, '354 End data with <CR><LF>.<CR><LF>');
      break;
    case 'RSET':
      resetEnvelope(state);
      write(socket, '250 2.0.0 Reset OK');
      break;
    case 'NOOP':
      write(socket, '250 2.0.0 OK');
      break;
    case 'QUIT':
      write(socket, '221 2.0.0 Bye');
      socket.end();
      break;
    default:
      write(socket, '502 5.5.1 Command not implemented');
  }
}

async function finishMessage(socket, state, onMessage) {
  const raw = state.dataLines.join('\r\n');
  const envelope = {
    mailFrom: state.mailFrom,
    recipients: [...state.recipients]
  };

  state.dataMode = false;
  resetEnvelope(state);

  try {
    await onMessage(raw, envelope);
    write(socket, '250 2.0.0 Message accepted');
  } catch (error) {
    console.error(`SMTP message processing failed: ${error.message}`);
    if (error.statusCode === 404) {
      write(socket, '550 5.1.1 Unknown recipient');
    } else {
      write(socket, '451 4.3.0 Temporary local problem');
    }
  }
}

function resetEnvelope(state) {
  state.mailFrom = '';
  state.recipients = [];
  state.dataLines = [];
  state.dataBytes = 0;
}

function write(socket, line) {
  socket.write(`${line}\r\n`);
}
