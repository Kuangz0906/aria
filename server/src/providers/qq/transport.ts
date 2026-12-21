import { ProviderError } from '../types.ts';
import type { QqTransport, SidecarRequest, SidecarResponse } from './types.ts';
import { isRecord } from './types.ts';

export interface HttpTransportOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
}

export interface RecordedLogin {
  qr: { key: string; qrImage: string; expiresAt: number };
  polls: unknown[];
}

export interface RecordedFixture {
  credential: string;
  login: RecordedLogin;
  account: Record<string, unknown>;
  playlists: Record<string, unknown>;
  tracks: Record<string, unknown[]>;
  streams: Record<string, Record<string, unknown>>;
  lyrics: Record<string, unknown>;
}

const CONNECT_FAILED_MESSAGE = '无法连接 QQ 侧车';
const NOT_JSON_BODY = { error: { kind: 'network', message: 'QQ 侧车返回非 JSON 响应' } };
const RECORDED_NOT_LOGGED_IN_BODY = {
  error: { kind: 'notLoggedIn', message: '登录态无效或已过期，需要重新登录' },
};
const RECORDED_UNPLAYABLE_MESSAGE = '该曲目不可播放';
const LOGIN_QR_PATH = '/login/qr/';

export function createHttpTransport(options: HttpTransportOptions): QqTransport {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = options.baseUrl.endsWith('/') ? options.baseUrl.slice(0, -1) : options.baseUrl;
  return {
    async request(request: SidecarRequest): Promise<SidecarResponse> {
      const init: RequestInit = {
        method: request.method,
        headers: { 'Content-Type': 'application/json', 'X-MFR-Token': options.token },
      };
      if (request.body !== undefined) {
        init.body = JSON.stringify(request.body);
      }
      let status: number;
      let text: string;
      try {
        const response = await fetchImpl(`${baseUrl}${request.path}`, init);
        status = response.status;
        text = await response.text();
      } catch {
        throw new ProviderError({ kind: 'network', message: CONNECT_FAILED_MESSAGE });
      }
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return { status: 502, body: NOT_JSON_BODY };
      }
      return { status, body };
    },
  };
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`Invalid QQ fixture: ${label} must be an object`);
  }
  return value;
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new Error(`Invalid QQ fixture: ${label} must be a string`);
  }
  return value;
}

function requireNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid QQ fixture: ${label} must be a number`);
  }
  return value;
}

function requireArrayMap(value: unknown, label: string): Record<string, unknown[]> {
  const record = requireRecord(value, label);
  const result: Record<string, unknown[]> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (!Array.isArray(entry)) {
      throw new Error(`Invalid QQ fixture: ${label}.${key} must be an array`);
    }
    result[key] = entry;
  }
  return result;
}

function requireRecordMap(value: unknown, label: string): Record<string, Record<string, unknown>> {
  const record = requireRecord(value, label);
  const result: Record<string, Record<string, unknown>> = {};
  for (const [key, entry] of Object.entries(record)) {
    result[key] = requireRecord(entry, `${label}.${key}`);
  }
  return result;
}

export function parseRecordedFixture(fixture: unknown): RecordedFixture {
  const root = requireRecord(fixture, 'fixture');
  const login = requireRecord(root['login'], 'login');
  const qr = requireRecord(login['qr'], 'login.qr');
  const polls = login['polls'];
  if (!Array.isArray(polls) || polls.length === 0) {
    throw new Error('Invalid QQ fixture: login.polls must be a non-empty array');
  }
  const loginQr = {
    key: requireString(qr['key'], 'login.qr.key'),
    qrImage: requireString(qr['qrImage'], 'login.qr.qrImage'),
    expiresAt: requireNumber(qr['expiresAt'], 'login.qr.expiresAt'),
  };
  return {
    credential: requireString(root['credential'], 'credential'),
    login: { qr: loginQr, polls },
    account: requireRecord(root['account'], 'account'),
    playlists: requireRecord(root['playlists'], 'playlists'),
    tracks: requireArrayMap(root['tracks'], 'tracks'),
    streams: requireRecordMap(root['streams'], 'streams'),
    lyrics: requireRecord(root['lyrics'], 'lyrics'),
  };
}

function ok(body: unknown): SidecarResponse {
  return { status: 200, body };
}

function notFound(): SidecarResponse {
  return { status: 404, body: { error: { kind: 'network', message: '未知的 QQ 侧车路由' } } };
}

function notLoggedIn(): SidecarResponse {
  return { status: 401, body: RECORDED_NOT_LOGGED_IN_BODY };
}

function unplayable(trackId: string): SidecarResponse {
  return {
    status: 422,
    body: { error: { kind: 'unplayable', trackId, message: RECORDED_UNPLAYABLE_MESSAGE } },
  };
}

function readBodyString(body: unknown, field: string): string | null {
  if (!isRecord(body)) {
    return null;
  }
  const value = body[field];
  return typeof value === 'string' ? value : null;
}

export function createRecordedTransport(fixture: unknown): QqTransport {
  const recorded = parseRecordedFixture(fixture);
  let pollIndex = 0;

  function authorized(body: unknown): boolean {
    return readBodyString(body, 'credential') === recorded.credential;
  }

  function poll(key: string): SidecarResponse {
    if (key !== recorded.login.qr.key) {
      return ok({ status: 'expired' });
    }
    const index = Math.min(pollIndex, recorded.login.polls.length - 1);
    pollIndex += 1;
    return ok(recorded.login.polls[index]);
  }

  return {
    async request(request: SidecarRequest): Promise<SidecarResponse> {
      if (request.method === 'GET') {
        if (request.path === '/health') {
          return ok({ status: 'ok' });
        }
        if (request.path.startsWith(LOGIN_QR_PATH)) {
          return poll(request.path.slice(LOGIN_QR_PATH.length));
        }
        return notFound();
      }
      switch (request.path) {
        case '/login/qr':
          return ok(recorded.login.qr);
        case '/profile':
          return authorized(request.body) ? ok(recorded.account) : notLoggedIn();
        case '/playlists':
          return authorized(request.body) ? ok(recorded.playlists) : notLoggedIn();
        case '/playlist/tracks': {
          if (!authorized(request.body)) {
            return notLoggedIn();
          }
          const playlistId = readBodyString(request.body, 'playlistId') ?? '';
          return ok({ tracks: recorded.tracks[playlistId] ?? [] });
        }
        case '/stream': {
          if (!authorized(request.body)) {
            return notLoggedIn();
          }
          const trackId = readBodyString(request.body, 'trackId') ?? '';
          const quality = readBodyString(request.body, 'quality') ?? 'auto';
          const stream = recorded.streams[trackId]?.[quality];
          if (stream === undefined) {
            return unplayable(trackId);
          }
          return ok(stream);
        }
        case '/lyrics': {
          if (!authorized(request.body)) {
            return notLoggedIn();
          }
          const trackId = readBodyString(request.body, 'trackId') ?? '';
          return ok(recorded.lyrics[trackId] ?? { kind: 'none' });
        }
        default:
          return notFound();
      }
    },
  };
}
