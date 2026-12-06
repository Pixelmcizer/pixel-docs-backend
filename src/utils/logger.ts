import fs from 'fs';
import path from 'path';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

const LOG_DIR = path.resolve(__dirname, '../../logs');
const SERVER_LOG_FILE = path.join(LOG_DIR, 'server.log');
const ERROR_LOG_FILE = path.join(LOG_DIR, 'error.log');

function ensureLogDir(): void {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function serializeError(err: unknown): string {
  if (err instanceof Error) {
    return err.stack || `${err.name}: ${err.message}`;
  }
  if (typeof err === 'string') {
    return err;
  }
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function formatLine(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>,
  err?: unknown,
): string {
  const timestamp = new Date().toISOString();
  const metaPart =
    meta && Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
  const errPart = err !== undefined ? `\n${serializeError(err)}` : '';
  return `[${timestamp}] [${level}] ${message}${metaPart}${errPart}\n`;
}

function appendAsync(filePath: string, line: string, retried = false): void {
  try {
    ensureLogDir();
    fs.appendFile(filePath, line, 'utf8', (writeErr) => {
      if (writeErr) {
        if (!retried && writeErr.code === 'ENOENT') {
          appendAsync(filePath, line, true);
          return;
        }
        console.error('Failed to write log file:', writeErr);
      }
    });
  } catch (dirErr) {
    console.error('Failed to initialize log directory:', dirErr);
  }
}

function appendSync(filePath: string, line: string): void {
  try {
    ensureLogDir();
    fs.appendFileSync(filePath, line, 'utf8');
  } catch (writeErr) {
    console.error('Failed to write log file synchronously:', writeErr);
  }
}

export const logger = {
  logDir: LOG_DIR,
  serverLogPath: SERVER_LOG_FILE,
  errorLogPath: ERROR_LOG_FILE,

  info(message: string, meta?: Record<string, unknown>): void {
    const line = formatLine('INFO', message, meta);
    console.log(line.trimEnd());
    appendAsync(SERVER_LOG_FILE, line);
  },

  warn(message: string, meta?: Record<string, unknown>): void {
    const line = formatLine('WARN', message, meta);
    console.warn(line.trimEnd());
    appendAsync(SERVER_LOG_FILE, line);
  },

  error(
    message: string,
    err?: unknown,
    meta?: Record<string, unknown>,
  ): void {
    const line = formatLine('ERROR', message, meta, err);
    console.error(line.trimEnd());
    appendAsync(SERVER_LOG_FILE, line);
    appendAsync(ERROR_LOG_FILE, line);
  },

  errorSync(
    message: string,
    err?: unknown,
    meta?: Record<string, unknown>,
  ): void {
    const line = formatLine('ERROR', message, meta, err);
    console.error(line.trimEnd());
    appendSync(SERVER_LOG_FILE, line);
    appendSync(ERROR_LOG_FILE, line);
  },
};
