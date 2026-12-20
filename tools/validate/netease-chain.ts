// M0 技术验证。网易云音乐五步链路，限时一次。
// 每一步最多调用两次，不通就停。结论写进 docs/m0/netease-chain.md。
// 用法：npm run m0:netease -- [--timeout 180] [--reuse-cookie] [--render-only]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

type Dict = Record<string, any>

interface ApiResult {
  status: number
  body: any
  cookie?: string[]
}

type Api = Record<string, (data: Dict) => Promise<ApiResult>>

interface Variant {
  name: string
  params: Dict
}

interface Outcome {
  ok: boolean
  ms: number
  result: ApiResult | null
  error: string | null
}

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..', '..')
const PACKAGE_NAME = '@neteasecloudmusicapienhanced/api'
const DOC_PATH = path.join(REPO, 'docs', 'm0', 'netease-chain.md')
const COOKIE_FILE = 'netease-cookie.txt'
const RESULT_FILE = 'netease-result.json'
const EVENTS_FILE = 'netease-events.jsonl'
const QR_FILE = 'netease-qr.png'
const LOGIN_URL = 'https://music.163.com/login?codekey='
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36'
// 模拟浏览器页面的来源，和 S02 的探测一致，用来观察防盗链。
const LOCAL_ORIGIN = 'http://127.0.0.1:5173'
const PROBE_BYTES = 65536
const FAIL_LINE_MS = 180000
const POLL_INTERVAL_MS = 3000
const MAX_TRIES = 2
const QUALITY_FIELDS = ['h', 'm', 'l', 'sq', 'hr']
const STEP_NAMES: Dict = {
  login: '1 扫码登录',
  account: '1b 登录态与账号权益',
  playlists: '2 歌单列表',
  songs: '3 歌曲列表',
  stream: '4 播放地址',
  cover_and_lyric: '5 封面与歌词',
}
const STEP_ORDER = ['login', 'account', 'playlists', 'songs', 'stream', 'cover_and_lyric']
const COVER_FORMATS = ['jpeg', 'png', 'webp']
const USAGE = `M0 技术验证。网易云音乐五步链路，限时一次。
  --timeout <秒>        等待扫码的秒数，默认 180
  --playlist <歌单 id>  不填取第一个有歌的歌单
  --max-songs <数>      最多拉取多少首歌，默认 300
  --song-index <序号>   用第几首带音频信息的歌来测取流，默认 0
  --reuse-cookie        data/m0 里有登录态时跳过扫码
  --no-probe            只取地址，不发 HTTP 探测
  --out-dir <目录>      输出目录，相对仓库根，默认 data/m0
  --render-only         不联网。用已保存的结果重新生成证据文档
  --decision "<文字>"   只配合 --render-only。把操作者的决定写进已保存的结果和文档`

// 值等同于登录态的键。命中就整值打码，不留长度。键名先规范化，所以 MUSIC_U 与 music_u 算同一个。
const CREDENTIAL_KEYS = new Set(
  [
    'cookie',
    'cookies',
    'music_u',
    'music_a',
    '__csrf',
    'unikey',
    'codekey',
    'key',
    'token',
    'access_token',
    'refresh_token',
    'authorization',
    'uid',
    'userid',
    'uin',
  ].map(norm),
)
const LONG_TOKEN = /[A-Za-z0-9_-]{24,}/g
const URL_QUERY = /(https?:\/\/[^\s"'<>?]+\?)[^\s"'<>]+/g
const TIMESTAMP = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/
const COOKIE_ATTRIBUTES = new Set([
  'path',
  'domain',
  'max-age',
  'expires',
  'httponly',
  'secure',
  'samesite',
  'priority',
  'partitioned',
])

class ChainError extends Error {
  step: string
  code: number

  constructor(step: string, message: string, code = 2) {
    super(message)
    this.step = step
    this.code = code
  }
}

function norm(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function isEmpty(value: unknown): boolean {
  // 空值不打码，保留"本来就没有"这个信息。
  return value === null || value === undefined || value === '' || (typeof value === 'number' && value === 0)
}

function maskAll(value: any): any {
  // 不看键名，打码所有非空叶子。用在凭证键下面，防止换个键名漏出去。
  if (Array.isArray(value)) return value.map(maskAll)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, maskAll(item)]))
  }
  return isEmpty(value) ? value : '<redacted>'
}

export function redact<T>(value: T, key = ''): T {
  // 递归打码对象与数组里的凭证。键名一旦命中，整棵子树都按打码处理。
  if (CREDENTIAL_KEYS.has(norm(key))) {
    if (Array.isArray(value)) return value.map((item) => redact(item, key)) as T
    return isEmpty(value) ? value : (maskAll(value) as T)
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, key)) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, name)])) as T
  }
  return value
}

export function scrub(text: string): string {
  // 抹掉长得像令牌的片段和地址里的查询串。
  return text.replace(URL_QUERY, '$1<redacted>').replace(LONG_TOKEN, '<token>').slice(0, 300)
}

export function safeError(error: unknown): string {
  // 把异常变成一行可以写进日志的文字。只取类型、状态码和消息，不展开对象。
  if (error instanceof Error) return scrub(`${error.name}: ${error.message}`)
  if (error && typeof error === 'object') {
    const item = error as Dict
    const body = item.body && typeof item.body === 'object' ? item.body : {}
    const message = body.msg ?? body.message ?? item.message ?? '-'
    return scrub(`APIError status=${item.status ?? '-'} code=${body.code ?? '-'} msg=${String(message)}`)
  }
  return scrub(String(error))
}

export function redactUrl(input: string, maskPath = false): string {
  // 去掉地址里的查询串与片段，保留查询串的长度。网易云把签名放在路径里，所以路径也能打码。
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return '<redacted>'
  }
  let pathname = url.pathname
  if (maskPath) {
    const extension = path.posix.extname(pathname)
    pathname = `/<redacted len=${pathname.length}>${/^\.[a-z0-9]{2,5}$/i.test(extension) ? extension : ''}`
  }
  const query = url.search ? `?<redacted len=${url.search.length - 1}>` : ''
  return `${url.protocol}//${url.host}${pathname}${query}`
}

export function maskId(id: unknown): string {
  // 账号只留首尾各两位。太短就整值打码。
  const text = String(id ?? '')
  if (text.length <= 4) return '<redacted>'
  return `${text.slice(0, 2)}${'*'.repeat(text.length - 4)}${text.slice(-2)}`
}

export function cookiePairs(cookies: unknown): string {
  // 把响应里的 Set-Cookie 收敛成 `名=值; 名=值`。属性一律丢掉，空值也丢掉。
  const items = Array.isArray(cookies) ? cookies : typeof cookies === 'string' ? cookies.split(';') : []
  const pairs = new Map<string, string>()
  for (const item of items) {
    // 数组里的每一项是一条完整的 Set-Cookie，只有第一个分号前面是名值对。
    const text = String(item).split(';')[0].trim()
    const equal = text.indexOf('=')
    if (equal <= 0) continue
    const name = text.slice(0, equal).trim()
    const value = text.slice(equal + 1).trim()
    if (COOKIE_ATTRIBUTES.has(name.toLowerCase()) || value === '') continue
    pairs.set(name, value)
  }
  return [...pairs].map(([name, value]) => `${name}=${value}`).join('; ')
}

export function cookieNames(cookie: string): string[] {
  return cookie.split(';').map((part) => part.trim().split('=')[0]).filter(Boolean)
}

export function cookieValueLength(cookie: string, name: string): number {
  const pair = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))
  return pair ? pair.length - name.length - 1 : 0
}

export function sniffAudio(head: Buffer): string {
  // 按文件头判断音频容器。只看开头几十字节，不保存音频。
  if (head.length >= 4 && head.toString('latin1', 0, 4) === 'fLaC') return 'flac'
  if (head.length >= 3 && head.toString('latin1', 0, 3) === 'ID3') return 'mp3'
  if (head.length >= 4 && head.toString('latin1', 0, 4) === 'OggS') return 'ogg'
  if (head.length >= 12 && head.toString('latin1', 4, 8) === 'ftyp') return 'm4a'
  if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return 'mp3'
  return 'unknown'
}

export function sniffImage(head: Buffer): string {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg'
  if (head.length >= 8 && head.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'png'
  if (head.length >= 12 && head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') {
    return 'webp'
  }
  return 'unknown'
}

function stampMs(match: RegExpMatchArray): number {
  // 把 `[mm:ss.xx]` 的时间戳换成毫秒。小数部分按位数解释，两位是百分秒，三位是毫秒。
  const total = (Number(match[1]) * 60 + Number(match[2])) * 1000
  const fraction = match[3]
  return fraction ? total + Math.round((Number(fraction) * 1000) / 10 ** fraction.length) : total
}

export function countLyric(text: string): Dict {
  // 统计歌词的结构，不返回歌词正文。
  const lines = text.split(/\r?\n/)
  // 末尾的换行不算一行。
  if (lines.at(-1) === '') lines.pop()
  const stamped = lines.filter((line) => TIMESTAMP.test(line))
  const first = stamped[0]?.match(TIMESTAMP)
  return { lines: lines.length, timestamped_lines: stamped.length, first_ms: first ? stampMs(first) : null }
}

export function qrStatus(body: any): string {
  const code = Number(body?.code)
  if (code === 801) return 'waiting'
  if (code === 802) return 'scanned'
  if (code === 803) return 'authorized'
  if (code === 800) return 'expired'
  return 'unknown'
}

export function accountOf(body: any): Dict {
  // 库把这个接口的返回多包了一层 data。两种形状都认。
  const root = body?.data?.data ?? body?.data ?? body ?? {}
  const account = root.account ?? null
  const profile = root.profile ?? null
  return {
    loggedIn: Boolean(account && (account.id ?? profile?.userId)),
    uid: account?.id ?? profile?.userId ?? null,
    vipType: profile?.vipType ?? account?.vipType ?? null,
  }
}

export function summarizePlaylists(body: any, uid: unknown): Dict[] {
  // 只留 id、歌曲数和归属。歌单名不进结果。
  const list = Array.isArray(body?.playlist) ? body.playlist : []
  return list.map((item) => ({
    id: item.id,
    trackCount: Number(item.trackCount ?? 0),
    own: uid !== null && item.userId === uid,
    subscribed: Boolean(item.subscribed),
  }))
}

export function pickPlaylist(list: Dict[], wantedId: number | null): Dict | null {
  // 按 id 选歌单。不指定时取第一个有歌的。
  if (wantedId !== null) return list.find((item) => item.id === wantedId) ?? null
  return list.find((item) => item.trackCount > 0) ?? null
}

export function availableQualities(song: any): string[] {
  return QUALITY_FIELDS.filter((field) => Number(song?.[field]?.size) > 0)
}

export function summarizeSongs(body: any): Dict {
  const songs = Array.isArray(body?.songs) ? body.songs : []
  const qualityInfo = songs.some((song) => QUALITY_FIELDS.some((field) => field in (song ?? {})))
  // 接口没给音质字段时，每首都算候选，不把缺字段误判成没有音频。
  const candidates = qualityInfo ? songs.filter((song) => availableQualities(song).length > 0) : songs
  return { songs, candidates, qualityInfo }
}

export function pickStream(body: any): Dict | null {
  const data = body?.data
  const entry = Array.isArray(data) ? data[0] : data && typeof data === 'object' ? data : null
  if (!entry || typeof entry !== 'object') return null
  const trial = entry.freeTrialInfo
  return {
    hasUrl: typeof entry.url === 'string' && entry.url.length > 0,
    url: typeof entry.url === 'string' ? entry.url : '',
    code: entry.code ?? null,
    br: entry.br ?? null,
    size: entry.size ?? null,
    type: entry.type ?? null,
    level: entry.level ?? null,
    encodeType: entry.encodeType ?? null,
    expirTime: entry.expirTime ?? null,
    fee: entry.fee ?? null,
    payed: entry.payed ?? null,
    // 老接口会把空值写成字符串 "null"。
    trial: Boolean(trial) && trial !== 'null',
  }
}

export function skeleton(value: any, depth = 0): any {
  // 只描述结构：键名、类型、数组长度。字符串只留长度，数字与布尔不留值。
  if (value === null) return null
  if (Array.isArray(value)) {
    return { list: value.length, item: value.length && depth < 3 ? skeleton(value[0], depth + 1) : undefined }
  }
  if (typeof value === 'object') {
    if (depth >= 3) return 'object'
    return Object.fromEntries(Object.entries(value).slice(0, 40).map(([key, item]) => [key, skeleton(item, depth + 1)]))
  }
  if (typeof value === 'string') return `string(${value.length})`
  return typeof value
}

async function probeHttp(url: string, sniff: (head: Buffer) => string): Promise<Dict> {
  // 对地址发一次浏览器式的媒体请求，读开头 64KB 就丢掉，不保存音频。
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: '*/*',
    Referer: `${LOCAL_ORIGIN}/`,
    Range: `bytes=0-${PROBE_BYTES - 1}`,
  }
  const started = performance.now()
  const ms = () => Math.round(performance.now() - started)
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) })
    const chunks: Buffer[] = []
    let received = 0
    const reader = response.body?.getReader()
    while (reader && received < PROBE_BYTES) {
      const { done, value } = await reader.read()
      if (done || !value) break
      chunks.push(Buffer.from(value))
      received += value.length
    }
    void reader?.cancel().catch(() => {})
    const head = Buffer.concat(chunks).subarray(0, PROBE_BYTES)
    return {
      status: response.status,
      ms: ms(),
      content_type: response.headers.get('content-type'),
      content_range: response.headers.get('content-range'),
      accept_ranges: response.headers.get('accept-ranges'),
      cors_allow_origin: response.headers.get('access-control-allow-origin'),
      host: new URL(response.url).host,
      bytes_read: head.length,
      head_hex: head.subarray(0, 12).toString('hex'),
      format: sniff(head),
    }
  } catch (error) {
    return { status: null, ms: ms(), error: safeError(error) }
  }
}

const AUDIO_FORMATS = ['flac', 'mp3', 'ogg', 'm4a']

export function probeOk(probe: Dict): boolean {
  // 可播放的判定：请求成功，并且文件头是已知的音频格式。
  return [200, 206].includes(probe?.status) && AUDIO_FORMATS.includes(probe.format)
}

/** 把事件同时写到出口和本地日志。所有字段先脱敏。 */
class Events {
  logPath: string
  sink: (line: string) => void
  started = performance.now()

  constructor(logPath: string, sink: (line: string) => void) {
    this.logPath = logPath
    this.sink = sink
  }

  emit(step: string, status: string, data: Dict = {}): void {
    const line = JSON.stringify({ step, status, t_ms: this.elapsedMs(), ...redact(data) })
    this.sink(line)
    fs.appendFileSync(this.logPath, `${line}\n`)
  }

  elapsedMs(): number {
    return Math.round(performance.now() - this.started)
  }
}

async function callVariant(api: Api, variant: Variant, stepKey: string): Promise<Outcome> {
  // PRD 把解锁无版权歌曲列为非目标。这个参数在调用层就传不进去。
  if ('unblock' in variant.params) throw new ChainError(stepKey, '脚本错误：调用参数里出现了 unblock')
  const started = performance.now()
  try {
    const result = await api[variant.name]({ ...variant.params })
    return { ok: true, ms: Math.round(performance.now() - started), result, error: null }
  } catch (error) {
    return { ok: false, ms: Math.round(performance.now() - started), result: null, error: safeError(error) }
  }
}

function tryRecord(variant: Variant, outcome: Outcome): Dict {
  const { cookie, ...rest } = variant.params
  return {
    call: variant.name,
    params: JSON.stringify(redact(rest)),
    ok: outcome.ok,
    ms: outcome.ms,
    status: outcome.result?.status ?? null,
    code: outcome.result?.body?.code ?? null,
    error: outcome.error,
  }
}

function sameCall(a: Variant, b: Variant): boolean {
  const strip = (variant: Variant) => JSON.stringify({ name: variant.name, params: { ...variant.params, cookie: '' } })
  return strip(a) === strip(b)
}

export async function stepCall(
  api: Api,
  stepKey: string,
  step: Dict,
  variants: Variant[],
  accept: (body: any) => any,
): Promise<{ result: ApiResult; value: any } | null> {
  // 依次尝试几种调用，第一种拿到可用数据的就算这一步成功。种类不超过 MAX_TRIES。
  step.tries = []
  const limited = variants.slice(0, MAX_TRIES)
  for (const [index, variant] of limited.entries()) {
    const outcome = await callVariant(api, variant, stepKey)
    const record = tryRecord(variant, outcome)
    let value = null
    if (outcome.ok) {
      try {
        value = accept(outcome.result.body)
      } catch (error) {
        record.error = safeError(error)
      }
      if (value == null) record.body_shape = skeleton(outcome.result.body)
    }
    step.tries.push(record)
    if (value != null) return { result: outcome.result, value }
    const next = limited[index + 1]
    // 接口给了明确的答复却不可用时，重复同一次调用没有意义，只换下一种。
    if (!outcome.ok || (next && !sameCall(next, variant))) continue
    break
  }
  return null
}

export function describeFailure(step: Dict): string {
  const last = (step.tries ?? []).at(-1)
  if (!last) return '没有发出调用'
  if (last.error) return `调用报错：${last.error}`
  const shape = last.body_shape ? scrub(JSON.stringify(last.body_shape)) : '-'
  return `接口返回 HTTP ${last.status ?? '-'}，code ${last.code ?? '-'}，数据不可用，结构 ${shape}`
}

// 取播放地址的两次机会。先 v1 接口，再旧接口。xeapi 缺公钥，所以 v1 指定用 eapi。
export function streamVariants(songId: number, cookie: string): Variant[] {
  return [
    { name: 'song_url_v1', params: { id: songId, level: 'exhigh', crypto: 'eapi', cookie } },
    { name: 'song_url', params: { id: songId, br: 999000, cookie } },
  ]
}

export function streamFailure(attempts: Dict[]): string {
  const withApi = attempts.filter((attempt) => attempt.api)
  if (!withApi.length) {
    const last = attempts.at(-1)
    return last?.error ? `两次调用都报错，最后一次：${last.error}` : '没有拿到接口响应'
  }
  if (!withApi.some((attempt) => attempt.api.hasUrl)) {
    const codes = withApi.map((attempt) => `${attempt.call} code ${attempt.api.code ?? '-'}`).join('，')
    return `接口返回了数据但没有地址：${codes}`
  }
  const probes = attempts
    .filter((attempt) => attempt.probe && !attempt.probe.skipped)
    .map((attempt) => `${attempt.call} HTTP ${attempt.probe.status ?? '-'}，文件头判定 ${attempt.probe.format ?? attempt.probe.error ?? '-'}`)
  return probes.length ? `拿到了地址，但没有一次探测读到音频文件头：${probes.join('；')}` : '只取地址，没有发探测'
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

async function saveQr(content: string, file: string): Promise<void> {
  const qrcode = (await import('qrcode')) as any
  const toFile = qrcode.default?.toFile ?? qrcode.toFile
  await toFile(file, content, { width: 520, margin: 2, errorCorrectionLevel: 'M' })
}

async function login(api: Api, args: Dict, outDir: string, events: Events, info: Dict, pollIntervalMs: number): Promise<string> {
  // 第一步，扫码登录。已有登录态时可以直接复用。证据随写随存进 info，中途失败也留得下。
  const cookiePath = path.join(outDir, COOKIE_FILE)
  if (args['reuse-cookie'] && fs.existsSync(cookiePath)) {
    const saved = fs.readFileSync(cookiePath, 'utf8').trim()
    const musicULength = cookieValueLength(saved, 'MUSIC_U')
    if (musicULength > 0) {
      Object.assign(info, { ok: true, reused: true, music_u_len: musicULength, cookie_names: cookieNames(saved) })
      events.emit('login', 'reused', info)
      return saved
    }
  }

  const key: Dict = {}
  const keyGot = await stepCall(api, 'login', key, [{ name: 'login_qr_key', params: {} }, { name: 'login_qr_key', params: {} }], (body) => {
    const unikey = body?.data?.unikey ?? body?.unikey
    return typeof unikey === 'string' && unikey ? unikey : null
  })
  info.tries = [...key.tries]
  if (!keyGot) throw new ChainError('login', `取二维码 key 失败：${describeFailure(key)}`)
  const qrContent = `${LOGIN_URL}${keyGot.value}`
  const qrPath = path.join(outDir, QR_FILE)
  await saveQr(qrContent, qrPath)
  info.qr_content = redactUrl(qrContent)
  info.polls = { total: 0, waiting: 0 }
  events.emit('login', 'waiting', { qr_path: qrPath, qr_content: info.qr_content, timeout_s: Number(args.timeout) })

  const waitStarted = performance.now()
  const deadline = Number(args.timeout) * 1000
  let pollErrors = 0
  let scanned = false
  while (performance.now() - waitStarted < deadline) {
    const variant = { name: 'login_qr_check', params: { key: keyGot.value } }
    const outcome = await callVariant(api, variant, 'login')
    const record = tryRecord(variant, outcome)
    const status = outcome.ok ? qrStatus(outcome.result.body) : 'unknown'
    const polls: Dict = info.polls
    polls.total += 1
    record.status_text = status
    // "还在等"的轮询只计数。其余的逐条留档。
    if (status === 'waiting') polls.waiting += 1
    else info.tries.push(record)
    // 库在请求出错时返回空对象。连续两次拿不到状态就停，不算"还没扫"。
    if (!outcome.ok || status === 'unknown') {
      pollErrors += 1
      if (pollErrors >= MAX_TRIES) {
        throw new ChainError('login', `轮询扫码状态连续 ${pollErrors} 次失败：${outcome.error ?? describeFailure({ tries: [record] })}`)
      }
      await sleep(pollIntervalMs)
      continue
    }
    pollErrors = 0
    if (status === 'scanned' && !scanned) {
      scanned = true
      events.emit('login', 'scanned')
    }
    if (status === 'authorized') {
      const cookie = cookiePairs(outcome.result.cookie ?? outcome.result.body.cookie)
      const musicULength = cookieValueLength(cookie, 'MUSIC_U')
      if (!musicULength) throw new ChainError('login', '扫码已授权，但响应里没有 MUSIC_U')
      fs.writeFileSync(cookiePath, cookie, 'utf8')
      Object.assign(info, {
        ok: true,
        reused: false,
        login_ms: events.elapsedMs(),
        music_u_len: musicULength,
        cookie_names: cookieNames(cookie),
      })
      events.emit('login', 'done', info)
      return cookie
    }
    if (status === 'expired') throw new ChainError('login', '二维码已过期，没有完成扫码确认', 3)
    await sleep(pollIntervalMs)
  }
  throw new ChainError('login', `等待 ${args.timeout} 秒没有人扫码`, 3)
}

async function loadApi(): Promise<Api> {
  const mod = (await import(PACKAGE_NAME)) as any
  return (mod.default ?? mod) as Api
}

function libVersion(): string {
  try {
    return JSON.parse(fs.readFileSync(path.join(REPO, 'node_modules', PACKAGE_NAME, 'package.json'), 'utf8')).version
  } catch {
    return 'unknown'
  }
}

async function run(args: Dict, result: Dict, events: Events, api: Api, pollIntervalMs: number = POLL_INTERVAL_MS): Promise<void> {
  // 跑完五步，把每一步的证据写进 result.steps。失败时抛 ChainError，已完成的步骤留在 result 里。
  const outDir = path.resolve(REPO, args['out-dir'])
  const steps: Dict = result.steps
  const twice = (name: string, params: Dict): Variant[] => [
    { name, params },
    { name, params },
  ]

  const info: Dict = { ok: false }
  steps.login = info
  const cookie = await login(api, args, outDir, events, info, pollIntervalMs)

  // 1b 登录态与账号权益。后面的歌单接口要用这里的 uid。
  let started = performance.now()
  const account: Dict = {}
  steps.account = account
  const accountGot = await stepCall(api, 'account', account, twice('login_status', { cookie }), (body) => {
    const parsed = accountOf(body)
    return parsed.loggedIn ? parsed : null
  })
  if (!accountGot) throw new ChainError('account', `登录态无效：${describeFailure(account)}`)
  Object.assign(account, { ok: true, ms: Math.round(performance.now() - started), uid_masked: maskId(accountGot.value.uid), vip_type: accountGot.value.vipType })
  events.emit('account', 'done', account)

  // 第二步，歌单列表
  started = performance.now()
  const playlists: Dict = {}
  steps.playlists = playlists
  const uid = accountGot.value.uid
  const listGot = await stepCall(api, 'playlists', playlists, twice('user_playlist', { uid, limit: 100, cookie }), (body) => {
    const list = summarizePlaylists(body, uid)
    return list.length ? list : null
  })
  if (!listGot) throw new ChainError('playlists', `歌单列表：${describeFailure(playlists)}`)
  const list = listGot.value
  Object.assign(playlists, {
    ok: true,
    ms: Math.round(performance.now() - started),
    count: list.length,
    own_count: list.filter((item: Dict) => item.own).length,
    subscribed_count: list.filter((item: Dict) => !item.own).length,
    list,
  })
  events.emit('playlists', 'done', { ms: playlists.ms, count: playlists.count, own_count: playlists.own_count, subscribed_count: playlists.subscribed_count, first: list.slice(0, 8) })

  // 第三步，歌曲列表
  started = performance.now()
  const wantedId = /^\d+$/.test(String(args.playlist ?? '')) ? Number(args.playlist) : null
  const choice = pickPlaylist(list, wantedId)
  if (!choice) throw new ChainError('songs', `没有找到歌单 ${args.playlist || '(第一个有歌的)'}`)
  const songs: Dict = {}
  steps.songs = songs
  const maxSongs = Number(args['max-songs']) || 300
  const songGot = await stepCall(api, 'songs', songs, twice('playlist_track_all', { id: choice.id, limit: maxSongs, cookie }), (body) => {
    const parsed = summarizeSongs(body)
    return parsed.candidates.length ? parsed : null
  })
  if (!songGot) throw new ChainError('songs', `歌曲列表：${describeFailure(songs)}`)
  const summary = songGot.value
  const candidates: Dict[] = summary.candidates
  const index = Math.min(Math.max(Number(args['song-index']) || 0, 0), candidates.length - 1)
  const song = candidates[index]
  const songsMs = Math.round(performance.now() - started)
  Object.assign(songs, {
    ok: true,
    ms: songsMs,
    source_id: choice.id,
    count: summary.songs.length,
    quality_info: summary.qualityInfo,
    with_audio_file: candidates.length,
    songs_per_sec: songsMs ? Math.round((summary.songs.length / (songsMs / 1000)) * 10) / 10 : null,
    song_id: song.id,
    song_index_in_playlist: summary.songs.indexOf(song),
    qualities: availableQualities(song),
  })
  events.emit('songs', 'done', songs)

  // 第四步，播放地址。先 v1 接口，不通再旧接口，探测到真音频为止。
  started = performance.now()
  const stream: Dict = { tries: [], attempts: [] }
  steps.stream = stream
  let playable: Dict | null = null
  for (const variant of streamVariants(Number(song.id), cookie).slice(0, MAX_TRIES)) {
    const outcome = await callVariant(api, variant, 'stream')
    const record = tryRecord(variant, outcome)
    const attempt: Dict = { call: variant.name, error: outcome.error }
    let usable = false
    if (outcome.ok) {
      const picked = pickStream(outcome.result.body)
      if (picked) {
        const url = picked.url
        delete picked.url
        attempt.api = picked
        if (picked.hasUrl) {
          attempt.url_shape = redactUrl(url, true)
          attempt.probe = args['no-probe'] ? { skipped: true } : await probeHttp(url, sniffAudio)
          usable = args['no-probe'] || probeOk(attempt.probe)
        }
      } else {
        record.body_shape = skeleton(outcome.result.body)
      }
    }
    stream.tries.push(record)
    stream.attempts.push(attempt)
    if (usable) {
      playable = attempt
      break
    }
  }
  Object.assign(stream, { ok: playable !== null, ms: Math.round(performance.now() - started), song_id: song.id })
  events.emit('stream', playable ? 'done' : 'failed', { ms: stream.ms, song_id: stream.song_id, attempts: stream.attempts })
  if (!playable) throw new ChainError('stream', streamFailure(stream.attempts))

  // 第五步，封面与歌词
  started = performance.now()
  const coverUrl = String(song.al?.picUrl ?? '')
  const last: Dict = {}
  steps.cover_and_lyric = last
  const cover = args['no-probe'] || !coverUrl ? { skipped: true } : await probeHttp(coverUrl, sniffImage)
  const lyricGot = await stepCall(api, 'cover_and_lyric', last, twice('lyric', { id: song.id, cookie }), (body) => {
    return typeof body?.lrc?.lyric === 'string' ? body : null
  })
  const lyric = lyricGot ? countLyric(lyricGot.value.lrc.lyric) : null
  const coverOk = args['no-probe'] || COVER_FORMATS.includes(cover.format)
  Object.assign(last, {
    ok: Boolean(lyric && lyric.lines > 0) && coverOk,
    ms: Math.round(performance.now() - started),
    cover_url_shape: coverUrl ? redactUrl(coverUrl) : '',
    cover,
    lyric,
    has_translation: Boolean(lyricGot?.value?.tlyric?.lyric),
  })
  events.emit('cover_and_lyric', last.ok ? 'done' : 'failed', last)
  if (!last.ok) {
    throw new ChainError('cover_and_lyric', `封面与歌词：封面 ${cover.error ?? cover.format ?? '没有地址'}，歌词 ${lyric ? `${lyric.timestamped_lines} 行带时间戳` : describeFailure(last)}`)
  }

  result.total_ms = events.elapsedMs()
  result.ok = STEP_ORDER.every((key) => steps[key]?.ok)
}

function fileSize(contentRange: string | null | undefined): string {
  return contentRange ? contentRange.split('/').pop() : '未返回'
}

function humanList(items: unknown[]): string {
  return items?.length ? items.join('、') : '-'
}

export function evidence(stepKey: string, step: Dict): string {
  // 把一步的证据写成一句话。不含歌单名、歌曲名与账号。
  if (stepKey === 'login') {
    if (!step.ok) return '没有拿到登录态'
    return `${step.reused ? '复用已有登录态' : '扫码成功'}，MUSIC_U 长度 ${step.music_u_len ?? '-'}，cookie 名 ${humanList(step.cookie_names ?? [])}`
  }
  if (stepKey === 'account') return `登录态有效，uid ${step.uid_masked ?? '-'}，vipType ${step.vip_type ?? '-'}`
  if (stepKey === 'playlists') {
    return `共 ${step.count ?? '-'} 个，自己创建 ${step.own_count ?? '-'} 个，收藏 ${step.subscribed_count ?? '-'} 个`
  }
  if (stepKey === 'songs') {
    return `来源歌单 id ${step.source_id ?? '-'}，共 ${step.count ?? '-'} 首，平均 ${step.songs_per_sec ?? '-'} 首/秒，带音频信息 ${step.with_audio_file ?? '-'} 首`
  }
  if (stepKey === 'stream') {
    const attempts: Dict[] = step.attempts ?? []
    const best = attempts.find((attempt) => probeOk(attempt.probe))
    if (best) {
      const probe = best.probe
      const api = best.api
      return (
        `调用 ${best.call}，音质 ${api.level ?? (api.br ? `${api.br} bps` : '-')}，HTTP ${probe.status}，${probe.content_type}，` +
        `文件头判定 ${probe.format}，文件总长 ${fileSize(probe.content_range)} 字节，首 ${probe.bytes_read} 字节用时 ${probe.ms} ms，` +
        `地址形态 ${best.url_shape}${api.trial ? '，试听片段' : ''}`
      )
    }
    return streamFailure(attempts)
  }
  const cover = step.cover ?? {}
  const lyric = step.lyric ?? {}
  return (
    `封面 HTTP ${cover.status ?? '-'}，${cover.content_type ?? '-'}，判定 ${cover.format ?? '-'}。` +
    `歌词 ${lyric.timestamped_lines ?? '-'} 行带时间戳，共 ${lyric.lines ?? '-'} 行`
  )
}

function tryNote(record: Dict): string {
  if (record.error) return `报错：${record.error}`
  const shape = record.body_shape ? scrub(JSON.stringify(record.body_shape)) : ''
  return `HTTP ${record.status ?? '-'}，code ${record.code ?? '-'}${record.status_text ? `，${record.status_text}` : ''}${shape ? `，数据不可用，结构 ${shape}` : ''}`
}

function attemptRows(attempts: Dict[]): string[] {
  // 取流只有两次机会，每一次接口说了什么、探测读到什么，都原样摆出来。
  return attempts.map((attempt, index) => {
    const api = attempt.api
    const probe = attempt.probe
    let reply = '-'
    if (attempt.error) reply = `报错：${attempt.error}`
    else if (api) {
      reply = api.hasUrl
        ? `条目 code ${api.code ?? '-'}，${api.level ?? (api.br ? `${api.br} bps` : '-')}，${api.type ?? '-'}，${api.size ?? '-'} 字节${api.trial ? '，试听片段' : ''}，${attempt.url_shape}`
        : `条目 code ${api.code ?? '-'}，没有地址`
    }
    let probeText = '-'
    if (probe?.skipped) probeText = '未探测'
    else if (probe?.error) probeText = `HTTP -，${probe.error}`
    else if (probe) probeText = `HTTP ${probe.status}，${probe.content_type ?? '-'}，判定 ${probe.format}，首 ${probe.bytes_read} 字节 ${probe.ms} ms`
    return `| ${index + 1} | \`${attempt.call}\` | ${reply} | ${probeText} |`
  })
}

export function verdictOf(result: Dict): string {
  // PRD §9.5：只做一次有限尝试，不通就按 §1.5 放弃。没人扫码或被拒绝不算平台的问题。
  if (result.ok) return '可用'
  return result.exit_code === 3 || result.exit_code === 4 ? '未完成' : '不可用'
}

export function renderDoc(result: Dict): string {
  // 从结果数据生成证据文档。
  const steps: Dict = result.steps ?? {}
  const failed = result.failed_step
  const failedName = failed ? STEP_NAMES[failed] ?? failed : null
  const lines = [
    '# M0 验证。网易云音乐全链路',
    '',
    '由 `tools/validate/netease-chain.ts` 从实测数据生成，不手写。不含歌单名、歌曲名与账号。',
    '',
    '| 项目 | 内容 |',
    '| --- | --- |',
    `| 判定 | ${verdictOf(result)} |`,
    // "未完成"只说明没人扫码，平台能不能用仍然未知。操作者后来的决定单独一行，不改写上面的判定。
    ...(result.operator_decision ? [`| 操作者决定 | ${result.operator_decision} |`] : []),
    `| 结论 | ${result.ok ? '五步全部通过' : '未全部通过，见失败步骤'} |`,
    `| 库 | ${result.lib ?? '-'}，非官方 |`,
    `| 登录方式 | 扫码，App 扫 \`${LOGIN_URL}…\` |`,
    `| 失败步骤 | ${failedName ?? '无'} |`,
    `| 失败原因 | ${result.failed_reason ?? '无'} |`,
    `| 打开脚本到跑完 | ${result.total_ms ?? '-'} ms，失败线 ${FAIL_LINE_MS} ms |`,
    '',
    '## 逐步证据',
    '',
    '| 步骤 | 结果 | 耗时 ms | 证据 |',
    '| --- | --- | --- | --- |',
  ]
  for (const key of STEP_ORDER) {
    const step = steps[key]
    if (step) {
      lines.push(`| ${STEP_NAMES[key]} | ${step.ok ? '通过' : '失败'} | ${step.ms ?? step.login_ms ?? '-'} | ${evidence(key, step)} |`)
    } else if (key === failed) {
      lines.push(`| ${STEP_NAMES[key]} | 失败 | - | ${result.failed_reason ?? '-'} |`)
    } else {
      lines.push(`| ${STEP_NAMES[key]} | 未执行 | - | 上一步失败后停止 |`)
    }
  }
  lines.push('', '## 调用记录', '', '| 步骤 | 调用 | 参数 | 结果 | 耗时 ms | 说明 |', '| --- | --- | --- | --- | --- | --- |')
  for (const key of STEP_ORDER) {
    for (const record of steps[key]?.tries ?? []) {
      lines.push(`| ${STEP_NAMES[key]} | \`${record.call}\` | \`${record.params}\` | ${record.ok ? '返回' : '报错'} | ${record.ms} | ${tryNote(record)} |`)
    }
    const waiting = steps[key]?.polls?.waiting
    if (waiting > 0) {
      lines.push(`| ${STEP_NAMES[key]} | \`login_qr_check\` | \`{"key":"<redacted>"}\` | 返回 | - | 另有 ${waiting} 次轮询，均为等待扫码 |`)
    }
  }
  if (steps.stream?.attempts?.length) {
    lines.push('', '## 取流尝试', '', '| 次序 | 调用 | 接口返回 | 探测 |', '| --- | --- | --- | --- |', ...attemptRows(steps.stream.attempts))
  }
  lines.push(
    '',
    '## 说明',
    '',
    `- 每一步最多调用 ${MAX_TRIES} 次，不通就停。这是 PRD §9.5 规定的一次有限尝试。`,
    '- 取播放地址先调 `song_url_v1`（`level=exhigh`，`crypto=eapi`），不通再调旧接口 `song_url`（`br=999000`）。没有传 `unblock`，调用层直接拒绝这个参数。PRD 把解锁无版权歌曲列为非目标。',
    result.xeapi_key_present
      ? '- 取播放地址仍然指定 `crypto=eapi`，没有走包默认的 xeapi。'
      : '- 没有用包默认的 xeapi 加密。它需要 `%TEMP%\\xeapi_public_key`，本机没有这个文件，包里也没有生成它的代码。',
    '- 可播放的判定方式是对地址发一次带 `Range` 的请求，读开头 64KB，按文件头判断格式。读完即丢，不保存音频。',
    `- 凭证临时明文存放在 \`data/m0/${COOKIE_FILE}\`。该目录不进版本库。加密存储由 S13 实现。`,
    '- 耗时只代表本机本次网络，不是承诺值。',
    '',
  )
  return lines.join('\n')
}

function parseCli(argv: string[]): Dict {
  const { values } = parseArgs({
    args: argv,
    options: {
      timeout: { type: 'string', default: '180' },
      playlist: { type: 'string', default: '' },
      'max-songs': { type: 'string', default: '300' },
      'song-index': { type: 'string', default: '0' },
      'reuse-cookie': { type: 'boolean' },
      'no-probe': { type: 'boolean' },
      'out-dir': { type: 'string', default: 'data/m0' },
      'render-only': { type: 'boolean' },
      decision: { type: 'string', default: '' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  return values as Dict
}

export function hushOutput(): () => void {
  // 这个库和它的依赖会往 stdout 打日志，失败时会把整个响应对象连 cookie 一起打出来。
  // 全部收起来，只有脚本自己的事件能出去。返回复原函数。
  const realWrite = process.stdout.write
  const realConsole = { log: console.log, info: console.info, debug: console.debug, warn: console.warn, error: console.error }
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) {
    console[level] = () => {}
  }
  const write = realWrite.bind(process.stdout)
  process.stdout.write = ((chunk: unknown, ...rest: unknown[]) =>
    typeof chunk === 'string' && chunk.startsWith('{"step":') ? write(chunk, ...rest) : true) as typeof process.stdout.write
  return () => {
    process.stdout.write = realWrite
    Object.assign(console, realConsole)
  }
}

const writeStdout = (line: string): void => {
  process.stdout.write(`${line}\n`)
}

const fatal: { events: Events | null } = { events: null }
const onUnhandledRejection = (reason: unknown): void => {
  fatal.events?.emit('fatal', 'unhandledRejection', { error: safeError(reason) })
  process.exit(2)
}
const onUncaughtException = (error: unknown): void => {
  fatal.events?.emit('fatal', 'uncaughtException', { error: safeError(error) })
  process.exit(2)
}

function installFatalGuard(events: Events): () => void {
  // 游离的 promise 被 reject 时，Node 默认把整个对象打到 stderr。这里只留一行脱敏的文字。
  fatal.events = events
  process.on('unhandledRejection', onUnhandledRejection)
  process.on('uncaughtException', onUncaughtException)
  return () => {
    process.removeListener('unhandledRejection', onUnhandledRejection)
    process.removeListener('uncaughtException', onUncaughtException)
    fatal.events = null
  }
}

interface Deps {
  loadApi: () => Promise<Api>
  docPath: string
  // 离线排练时把它调小，免得测试真的等 3 秒。
  pollIntervalMs?: number
  // 事件出口。默认写 stdout。
  sink?: (line: string) => void
  // 是否接管 stdout 与 console。离线排练时关掉，免得打乱测试运行器。
  hush?: boolean
}

const defaultDeps: Deps = { loadApi, docPath: DOC_PATH }

export async function main(argv: string[] = process.argv.slice(2), deps: Deps = defaultDeps): Promise<number> {
  const args = parseCli(argv)
  if (args.help) {
    process.stdout.write(`${USAGE}\n`)
    return 0
  }
  const outDir = path.resolve(REPO, args['out-dir'])
  const resultPath = path.join(outDir, RESULT_FILE)
  if (args['render-only']) {
    if (!fs.existsSync(resultPath)) {
      process.stdout.write(`没有找到 ${resultPath}。先跑一次 npm run m0:netease。\n`)
      return 2
    }
    const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'))
    if (args.decision) result.operator_decision = scrub(args.decision)
    fs.writeFileSync(deps.docPath, renderDoc(result))
    if (args.decision) fs.writeFileSync(resultPath, JSON.stringify(redact(result), null, 2))
    process.stdout.write(`${JSON.stringify({ step: 'render', status: 'ok', doc: deps.docPath })}\n`)
    return 0
  }

  fs.mkdirSync(outDir, { recursive: true })
  const restoreOutput = deps.hush === false ? () => {} : hushOutput()
  const events = new Events(path.join(outDir, EVENTS_FILE), deps.sink ?? writeStdout)
  const removeGuards = installFatalGuard(events)
  const result: Dict = {
    provider: 'netease',
    lib: `${PACKAGE_NAME} ${libVersion()}`,
    node: process.version,
    xeapi_key_present: fs.existsSync(path.join(os.tmpdir(), 'xeapi_public_key')),
    steps: {},
    ok: false,
  }
  try {
    let code = 0
    try {
      await run(args, result, events, await deps.loadApi(), deps.pollIntervalMs ?? POLL_INTERVAL_MS)
    } catch (error) {
      if (error instanceof ChainError) {
        result.failed_step = error.step
        result.failed_reason = scrub(error.message)
        code = error.code
      } else {
        result.failed_step = 'unknown'
        result.failed_reason = safeError(error)
        code = 2
      }
    }
    result.exit_code = code
    result.total_ms = result.total_ms ?? events.elapsedMs()
    result.verdict = verdictOf(result)
    fs.writeFileSync(resultPath, JSON.stringify(redact(result), null, 2))
    fs.mkdirSync(path.dirname(deps.docPath), { recursive: true })
    fs.writeFileSync(deps.docPath, renderDoc(result))
    events.emit('chain', result.ok ? 'ok' : 'failed', {
      failed_step: result.failed_step ?? null,
      failed_reason: result.failed_reason ?? null,
      steps_done: STEP_ORDER.filter((key) => result.steps[key]?.ok),
      total_ms: result.total_ms,
      verdict: result.verdict,
    })
    return code
  } finally {
    removeGuards()
    restoreOutput()
  }
}

function isEntry(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  const normalize = (file: string) => path.resolve(file).replace(/\\/g, '/').toLowerCase()
  return normalize(entry) === normalize(fileURLToPath(import.meta.url))
}

function quit(code: number): void {
  // 等标准输出排空再退。库留下的长连接不该拖住进程。
  const fallback = setTimeout(() => process.exit(code), 2000)
  fallback.unref()
  process.stdout.write('', () => process.exit(code))
}

if (isEntry()) {
  main().then(quit, (error) => {
    process.stderr.write(`fatal ${safeError(error)}\n`)
    quit(2)
  })
}
