// netease-chain.ts 里不联网的部分。样本是虚构的接口返回。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  accountOf,
  availableQualities,
  cookieNames,
  cookiePairs,
  cookieValueLength,
  countLyric,
  describeFailure,
  evidence,
  hushOutput,
  main,
  maskId,
  pickPlaylist,
  pickStream,
  probeOk,
  qrStatus,
  redact,
  redactUrl,
  renderDoc,
  safeError,
  scrub,
  skeleton,
  sniffAudio,
  sniffImage,
  stepCall,
  streamFailure,
  streamVariants,
  summarizePlaylists,
  summarizeSongs,
  verdictOf,
} from './netease-chain.ts'

const ok = (body: unknown, cookie?: string[]): unknown => ({ status: 200, body, cookie })
const latins = (text: string): Buffer => Buffer.from(text, 'latin1')

function fakeApi(calls: string[], impl: Record<string, () => unknown>): Record<string, (params: Record<string, unknown>) => Promise<unknown>> {
  return new Proxy(
    {},
    {
      get: (_target, name: string) =>
        // 假对象被 await 时，JS 会去找 then 属性。不能让它变成一个可调用对象。
        name === 'then'
          ? undefined
          : async () => {
              calls.push(name)
              const handler = impl[name]
              if (!handler) throw new Error(`unexpected call ${name}`)
              return handler()
            },
    },
  )
}

test('凭证键整值打码，嵌套多深都一样；空值保留', () => {
  assert.deepEqual(
    redact({ cookie: 'MUSIC_U=abc', nested: { MUSIC_U: 'abc', list: [{ __csrf: 'x' }, { ok: 'keep' }] }, empty: '', zero: 0, none: null }),
    { cookie: '<redacted>', nested: { MUSIC_U: '<redacted>', list: [{ __csrf: '<redacted>' }, { ok: 'keep' }] }, empty: '', zero: 0, none: null },
  )
  assert.deepEqual(redact({ cookie: { MUSIC_U: 'abc', other: 1 } }), { cookie: { MUSIC_U: '<redacted>', other: '<redacted>' } })
  assert.deepEqual(redact({ key: 'UNIKEY' }), { key: '<redacted>' })
  assert.deepEqual(redact({ uid: 123456 }), { uid: '<redacted>' })
  assert.deepEqual(redact([{ cookies: ['a', ''] }]), [{ cookies: ['<redacted>', ''] }])
  assert.deepEqual(redact({ level: 'exhigh', id: 333 }), { level: 'exhigh', id: 333 })
})

test('地址只留协议、主机和形态', () => {
  const stream = 'http://m701.music.126.net/20260101/abc/def.mp3?x=1&y=2'
  const { pathname, search } = new URL(stream)
  assert.equal(redactUrl(stream), `http://m701.music.126.net${pathname}?<redacted len=${search.length - 1}>`)
  assert.equal(redactUrl(stream, true), `http://m701.music.126.net/<redacted len=${pathname.length}>.mp3?<redacted len=${search.length - 1}>`)
  assert.equal(redactUrl('https://p1.music.126.net/cover+123.jpg'), 'https://p1.music.126.net/cover+123.jpg')
  assert.equal(redactUrl('https://music.163.com/login?codekey=ABC#frag'), 'https://music.163.com/login?<redacted len=11>')
  assert.equal(redactUrl('not a url'), '<redacted>')
})

test('一行文字里的令牌与查询串会被抹掉', () => {
  assert.equal(scrub('see https://x.163.com/eapi/song/url/v1?ids=%5B1%5D&level=exhigh end'), 'see https://x.163.com/eapi/song/url/v1?<redacted> end')
  assert.equal(scrub(`MUSIC_U=${'a'.repeat(40)}`), 'MUSIC_U=<token>')
  assert.equal(scrub('字'.repeat(400)).length, 300)
})

test('safeError 只取类型、状态码和消息，不展开对象', () => {
  assert.equal(safeError(new TypeError("Cannot read properties of undefined (reading 'cookie')")), "TypeError: Cannot read properties of undefined (reading 'cookie')")
  const answer = { status: 502, body: { code: 502, msg: 'Request failed with status code 502' }, cookie: ['MUSIC_U=SECRETSECRETSECRETSECRET'] }
  const text = safeError(answer)
  assert.equal(text, 'APIError status=502 code=502 msg=Request failed with status code 502')
  assert.ok(!text.includes('SECRET'))
  assert.equal(safeError('plain failure'), 'plain failure')
})

test('账号只留首尾两位', () => {
  assert.equal(maskId(123456789), '12*****89')
  assert.equal(maskId(123), '<redacted>')
  assert.equal(maskId(null), '<redacted>')
})

test('Set-Cookie 收敛成名值对，属性和空值丢掉', () => {
  const pairs = cookiePairs([
    'MUSIC_U=SECRETMUSICUSECRETMUSICU; Max-Age=1296000; expires=Fri, 01 Jan 2027 00:00:00 GMT; path=/; domain=.music.163.com; HttpOnly; SameSite=None; Secure',
    '__csrf=csrftokenvalue; Path=/; Domain=.music.163.com',
    'NMTID=abc; Path=/',
    '__remember_me=; Path=/',
    'broken-line-without-equals',
  ])
  assert.equal(pairs, 'MUSIC_U=SECRETMUSICUSECRETMUSICU; __csrf=csrftokenvalue; NMTID=abc')
  assert.equal(cookiePairs('MUSIC_U=one; MUSIC_A=two; Path=/'), 'MUSIC_U=one; MUSIC_A=two')
  assert.equal(cookiePairs('a=1; a=2'), 'a=2')
  assert.equal(cookiePairs(undefined), '')
  assert.deepEqual(cookieNames(pairs), ['MUSIC_U', '__csrf', 'NMTID'])
  assert.equal(cookieValueLength(pairs, 'MUSIC_U'), 24)
  assert.equal(cookieValueLength(pairs, 'MUSIC_A'), 0)
})

test('按文件头判断音频与图片', () => {
  assert.equal(sniffAudio(latins('fLaC')), 'flac')
  assert.equal(sniffAudio(latins('ID3\u0004\u0000')), 'mp3')
  assert.equal(Buffer.from([0xff, 0xfb, 0x90, 0x00]).length && sniffAudio(Buffer.from([0xff, 0xfb, 0x90, 0x00])), 'mp3')
  assert.equal(sniffAudio(latins('\u0000\u0000\u0000\u0018ftypM4A ')), 'm4a')
  assert.equal(sniffAudio(latins('OggS')), 'ogg')
  assert.equal(sniffAudio(latins('<html>')), 'unknown')
  assert.equal(sniffAudio(Buffer.alloc(0)), 'unknown')
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])), 'jpeg')
  assert.equal(sniffImage(Buffer.from('89504e470d0a1a0a', 'hex')), 'png')
  assert.equal(sniffImage(latins('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ')), 'webp')
  assert.equal(sniffImage(latins('RIFF\u0000\u0000\u0000\u0000WAVEfmt ')), 'unknown')
  assert.equal(sniffImage(Buffer.alloc(2)), 'unknown')
})

test('歌词只统计结构', () => {
  assert.deepEqual(countLyric('[00:01.50]a\n[01:02.123]b\n[2:3]c\nplain\n'), {
    lines: 4,
    timestamped_lines: 3,
    first_ms: 1500,
  })
  assert.deepEqual(countLyric(''), { lines: 0, timestamped_lines: 0, first_ms: null })
})

test('可播放的判定：请求成功且文件头是真音频', () => {
  assert.equal(probeOk({ status: 206, format: 'mp3' }), true)
  assert.equal(probeOk({ status: 200, format: 'flac' }), true)
  assert.equal(probeOk({ status: 206, format: 'unknown' }), false)
  assert.equal(probeOk({ status: 403, format: 'mp3' }), false)
  assert.equal(probeOk({ status: null, error: 'x' }), false)
  assert.equal(probeOk(undefined), false)
  // 探测到了文件，但不是音频，也不算可播放。
  assert.equal(probeOk({ status: 200, format: 'jpeg' }), false)
})

test('接口返回的解析', () => {
  assert.equal(qrStatus({ code: 801 }), 'waiting')
  assert.equal(qrStatus({ code: 802 }), 'scanned')
  assert.equal(qrStatus({ code: 803 }), 'authorized')
  assert.equal(qrStatus({ code: 800 }), 'expired')
  assert.equal(qrStatus({}), 'unknown')
  assert.equal(qrStatus(undefined), 'unknown')

  assert.deepEqual(accountOf({ data: { data: { account: { id: 1, vipType: 0 }, profile: { userId: 1, vipType: 11 }, code: 200 } } }), {
    loggedIn: true,
    uid: 1,
    vipType: 11,
  })
  assert.deepEqual(accountOf({ data: { account: { id: 7, vipType: 110 } } }), { loggedIn: true, uid: 7, vipType: 110 })
  assert.deepEqual(accountOf({ data: { data: { account: null, code: 200 } } }), { loggedIn: false, uid: null, vipType: null })

  const body = {
    playlist: [
      { id: 111, name: '喜欢的音乐', userId: 1, trackCount: 500, subscribed: false },
      { id: 222, name: '别人的', userId: 2, trackCount: 0, subscribed: true },
    ],
    code: 200,
  }
  const list = summarizePlaylists(body, 1)
  assert.deepEqual(list, [
    { id: 111, trackCount: 500, own: true, subscribed: false },
    { id: 222, trackCount: 0, own: false, subscribed: true },
  ])
  assert.ok(!JSON.stringify(list).includes('喜欢的音乐'))
  assert.equal(pickPlaylist(list, null)?.id, 111)
  assert.equal(pickPlaylist(list, 222)?.id, 222)
  assert.equal(pickPlaylist(list, 999), null)
  assert.equal(pickPlaylist([list[1]], null), null)
  assert.deepEqual(summarizePlaylists({ code: 301 }, 1), [])

  const songs = [
    { id: 333, name: '歌', h: { size: 9000000 }, m: { size: 5000000 }, l: { size: 0 } },
    { id: 334, name: '无音频', h: { size: 0 }, m: { size: 0 } },
  ]
  assert.deepEqual(availableQualities(songs[0]), ['h', 'm'])
  assert.deepEqual(summarizeSongs({ songs }).candidates.map((song: { id: number }) => song.id), [333])
  assert.equal(summarizeSongs({ songs }).qualityInfo, true)
  // 接口没给音质字段时，不把缺字段当成没有音频。
  assert.equal(summarizeSongs({ songs: [{ id: 1, dt: 1 }, { id: 2 }] }).candidates.length, 2)
  assert.equal(summarizeSongs({}).candidates.length, 0)
})

test('取流返回里挑出事实，地址单独给', () => {
  const one = pickStream({ code: 200, data: [{ id: 333, url: 'http://cdn/x.mp3', br: 320000, size: 10, code: 200, type: 'mp3', level: 'exhigh', encodeType: 'mp3', freeTrialInfo: null }] })
  assert.equal(one?.hasUrl, true)
  assert.equal(one?.url, 'http://cdn/x.mp3')
  assert.equal(one?.trial, false)
  assert.equal(one?.level, 'exhigh')
  const trial = pickStream({ data: [{ url: 'http://cdn/t.mp3', freeTrialInfo: 'null', code: 200 }] })
  assert.equal(trial?.trial, false)
  assert.equal(pickStream({ data: [{ url: 'http://cdn/t.mp3', freeTrialInfo: { start: 0, end: 60000 }, code: 200 }] })?.trial, true)
  const old = pickStream({ code: 200, data: { url: 'http://cdn/old.mp3', br: 999000, code: 200 } })
  assert.equal(old?.hasUrl, true)
  assert.equal(pickStream({ data: [{ url: null, code: 404 }] })?.hasUrl, false)
  assert.equal(pickStream({ code: 404 }), null)
  assert.equal(pickStream(null), null)
})

test('结构描述不带任何值', () => {
  const shape = skeleton({ a: 'secretvalue', b: 123456789, c: [1, 2, 3], d: { e: true, f: null } })
  assert.deepEqual(shape, { a: 'string(11)', b: 'number', c: { list: 3, item: 'number' }, d: { e: 'boolean', f: null } })
  assert.ok(!JSON.stringify(shape).includes('secret'))
  assert.equal(skeleton({ a: { b: { c: { d: 'deep' } } } }).a.b.c, 'object')
})

test('stepCall：第一种调用拿到可用数据就停，cookie 不进记录', async () => {
  const calls: string[] = []
  const api = fakeApi(calls, { a: () => ok({ v: 1 }) })
  const step: Record<string, unknown> = {}
  const got = await stepCall(api, 'x', step, [
    { name: 'a', params: { cookie: 'c' } },
    { name: 'a', params: { cookie: 'c' } },
  ], (body) => body.v ?? null)
  assert.equal(got?.value, 1)
  assert.deepEqual(calls, ['a'])
  assert.equal((step.tries as unknown[]).length, 1)
  assert.equal((step.tries as Record<string, unknown>[])[0].params, '{}')
})

test('stepCall：调用报错时同一种重试一次', async () => {
  const calls: string[] = []
  let count = 0
  const api = fakeApi(calls, {
    a: () => {
      count += 1
      if (count === 1) throw { status: 502, body: { code: 502, msg: 'bad gateway' }, cookie: ['MUSIC_U=SECRET'] }
      return ok({ v: 2 })
    },
  })
  const step: Record<string, unknown> = {}
  const got = await stepCall(api, 'x', step, [
    { name: 'a', params: {} },
    { name: 'a', params: {} },
  ], (body) => body.v ?? null)
  assert.equal(got?.value, 2)
  assert.deepEqual(calls, ['a', 'a'])
  const first = (step.tries as Record<string, unknown>[])[0]
  assert.equal(first.error, 'APIError status=502 code=502 msg=bad gateway')
  assert.ok(!JSON.stringify(step).includes('SECRET'))
})

test('stepCall：接口给了明确答复却不可用时，不重复同一次调用', async () => {
  const calls: string[] = []
  const api = fakeApi(calls, { a: () => ok({ code: 200, account: null }) })
  const step: Record<string, unknown> = {}
  const got = await stepCall(api, 'x', step, [
    { name: 'a', params: {} },
    { name: 'a', params: {} },
  ], (body) => body.usable ?? null)
  assert.equal(got, null)
  assert.deepEqual(calls, ['a'])
  const failure = describeFailure(step)
  assert.match(failure, /HTTP 200，code 200，数据不可用/)
  assert.match(failure, /account/)
})

test('stepCall：两次都报错就停，调用种类不超过两次', async () => {
  const calls: string[] = []
  const api = fakeApi(calls, {
    a: () => {
      throw new Error('first failed')
    },
    b: () => {
      throw new Error('second failed')
    },
  })
  const step: Record<string, unknown> = {}
  const got = await stepCall(api, 'x', step, [
    { name: 'a', params: {} },
    { name: 'b', params: {} },
    { name: 'a', params: {} },
  ], (body) => body.v ?? null)
  assert.equal(got, null)
  assert.deepEqual(calls, ['a', 'b'])
  assert.match(describeFailure(step), /调用报错：Error: second failed/)
  assert.equal(describeFailure({}), '没有发出调用')
})

test('stepCall：第一种拿不到地址就换下一种', async () => {
  const calls: string[] = []
  const api = fakeApi(calls, {
    song_url_v1: () => ok({ code: 200, data: [{ url: null, code: 404 }] }),
    song_url: () => ok({ code: 200, data: { url: 'http://cdn/old.mp3', code: 200 } }),
  })
  const step: Record<string, unknown> = {}
  const got = await stepCall(api, 'x', step, streamVariants(333, 'c'), (body) => {
    const picked = pickStream(body)
    return picked?.hasUrl ? picked : null
  })
  assert.equal(got?.value.hasUrl, true)
  assert.deepEqual(calls, ['song_url_v1', 'song_url'])
})

test('调用层拒绝 unblock 参数', async () => {
  const calls: string[] = []
  const api = fakeApi(calls, {})
  await assert.rejects(
    stepCall(api, 'stream', {}, [{ name: 'song_url_v1', params: { id: 1, unblock: 'true' } }], (body) => body),
    /unblock/,
  )
  assert.deepEqual(calls, [])
  assert.ok(!JSON.stringify(streamVariants(1, 'c')).includes('unblock'))
  const [first, second] = streamVariants(1, 'c')
  assert.equal(first.name, 'song_url_v1')
  assert.deepEqual(first.params, { id: 1, level: 'exhigh', crypto: 'eapi', cookie: 'c' })
  assert.equal(second.name, 'song_url')
  assert.equal(second.params.br, 999000)
})

test('stepCall：解析函数自己出错时记下来，不当成接口不可用', async () => {
  const api = fakeApi([], { a: () => ok({ v: 1 }) })
  const step: Record<string, unknown> = {}
  const got = await stepCall(api, 'x', step, [{ name: 'a', params: {} }], () => {
    throw new TypeError('bug in parser')
  })
  assert.equal(got, null)
  assert.match(String((step.tries as Record<string, unknown>[])[0].error), /TypeError: bug in parser/)
})

test('取流失败的原因说清楚卡在哪', () => {
  assert.match(streamFailure([{ call: 'song_url_v1', error: 'APIError status=502' }]), /两次调用都报错，最后一次：APIError status=502/)
  assert.equal(streamFailure([]), '没有拿到接口响应')
  assert.match(
    streamFailure([{ call: 'song_url_v1', api: { hasUrl: false, code: 404 } }]),
    /接口返回了数据但没有地址：song_url_v1 code 404/,
  )
  assert.match(
    streamFailure([{ call: 'song_url_v1', api: { hasUrl: true }, probe: { status: 403, format: 'unknown' } }]),
    /拿到了地址，但没有一次探测读到音频文件头：song_url_v1 HTTP 403，文件头判定 unknown/,
  )
  assert.equal(streamFailure([{ call: 'song_url_v1', api: { hasUrl: true }, probe: { skipped: true } }]), '只取地址，没有发探测')
})

test('判定：通过是可用，没人扫码是未完成，其余是不可用', () => {
  assert.equal(verdictOf({ ok: true }), '可用')
  assert.equal(verdictOf({ ok: false, exit_code: 3 }), '未完成')
  assert.equal(verdictOf({ ok: false, exit_code: 4 }), '未完成')
  assert.equal(verdictOf({ ok: false, exit_code: 2 }), '不可用')
})

function passedResult(): Record<string, any> {
  return {
    ok: true,
    exit_code: 0,
    verdict: '可用',
    lib: '@neteasecloudmusicapienhanced/api 4.42.0',
    xeapi_key_present: false,
    total_ms: 43210,
    steps: {
      login: { ok: true, tries: [], polls: { total: 9, waiting: 8 }, login_ms: 27000, music_u_len: 200, cookie_names: ['MUSIC_U', '__csrf'] },
      account: { ok: true, tries: [], ms: 310, uid_masked: '12*****89', vip_type: 11 },
      playlists: { ok: true, tries: [], ms: 280, count: 12, own_count: 3, subscribed_count: 9 },
      songs: { ok: true, tries: [], ms: 700, source_id: 111, count: 300, songs_per_sec: 428.6, with_audio_file: 298 },
      stream: {
        ok: true,
        tries: [],
        ms: 520,
        song_id: 333,
        attempts: [{ call: 'song_url_v1', api: { hasUrl: true, level: 'exhigh', trial: false }, url_shape: 'http://m701.music.126.net/<redacted len=41>.mp3', probe: { status: 206, content_type: 'audio/mpeg', format: 'mp3', content_range: 'bytes 0-65535/8000000', bytes_read: 65536, ms: 61 } }],
      },
      cover_and_lyric: { ok: true, tries: [], ms: 400, cover: { status: 200, content_type: 'image/jpeg', format: 'jpeg' }, lyric: { lines: 64, timestamped_lines: 59 } },
    },
  }
}

test('证据文档由结果数据生成，通过时有每一步的证据', () => {
  const doc = renderDoc(passedResult())
  assert.match(doc, /\| 判定 \| 可用 \|/)
  assert.match(doc, /\| 结论 \| 五步全部通过 \|/)
  assert.match(doc, /\| 打开脚本到跑完 \| 43210 ms，失败线 180000 ms \|/)
  for (const row of [
    /\| 1 扫码登录 \| 通过 \| 27000 \| 扫码成功，MUSIC_U 长度 200，cookie 名 MUSIC_U、__csrf \|/,
    /\| 1b 登录态与账号权益 \| 通过 \| 310 \| 登录态有效，uid 12\*\*\*\*\*89，vipType 11 \|/,
    /\| 2 歌单列表 \| 通过 \| 280 \| 共 12 个，自己创建 3 个，收藏 9 个 \|/,
    /\| 3 歌曲列表 \| 通过 \| 700 \| 来源歌单 id 111，共 300 首，平均 428.6 首\/秒，带音频信息 298 首 \|/,
    /\| 4 播放地址 \| 通过 \| 520 \| 调用 song_url_v1，音质 exhigh，HTTP 206，audio\/mpeg，文件头判定 mp3，文件总长 8000000 字节，首 65536 字节用时 61 ms，地址形态 http:\/\/m701\.music\.126\.net\/<redacted len=41>\.mp3 \|/,
    /\| 5 封面与歌词 \| 通过 \| 400 \| 封面 HTTP 200，image\/jpeg，判定 jpeg。歌词 59 行带时间戳，共 64 行 \|/,
  ]) {
    assert.match(doc, row)
  }
  assert.match(doc, /另有 8 次轮询，均为等待扫码/)
  assert.match(doc, /没有传 `unblock`，调用层直接拒绝这个参数/)
  assert.match(doc, /本机没有这个文件/)
  assert.match(doc, /data\/m0\/netease-cookie\.txt/)
  assert.match(renderDoc({ ...passedResult(), xeapi_key_present: true }), /没有走包默认的 xeapi/)
})

test('证据文档在失败时写明卡在哪一步，后面的步骤标为未执行', () => {
  const result = {
    ok: false,
    exit_code: 2,
    verdict: '不可用',
    failed_step: 'songs',
    failed_reason: '歌曲列表：接口返回 HTTP 200，code 200，数据不可用，结构 {"songs":{"list":0}}',
    steps: {
      login: { ok: true, tries: [], reused: true, music_u_len: 200, cookie_names: ['MUSIC_U'] },
      playlists: { ok: true, tries: [], ms: 280, count: 12, own_count: 3, subscribed_count: 9 },
      songs: { ok: false, tries: [{ call: 'playlist_track_all', params: '{"id":111,"limit":300}', ok: true, ms: 700, status: 200, code: 200, error: null, body_shape: { songs: { list: 0 } } }] },
    },
  }
  const doc = renderDoc(result)
  assert.match(doc, /\| 判定 \| 不可用 \|/)
  assert.match(doc, /\| 失败步骤 \| 3 歌曲列表 \|/)
  assert.match(doc, /\| 失败原因 \| 歌曲列表：接口返回 HTTP 200，code 200，数据不可用，结构 \{"songs":\{"list":0\}\} \|/)
  assert.match(doc, /\| 1 扫码登录 \| 通过 \| - \| 复用已有登录态，MUSIC_U 长度 200，cookie 名 MUSIC_U \|/)
  assert.match(doc, /\| 4 播放地址 \| 未执行 \| - \| 上一步失败后停止 \|/)
  assert.match(doc, /\| 5 封面与歌词 \| 未执行 \| - \| 上一步失败后停止 \|/)
  assert.match(doc, /\| `playlist_track_all` \| `\{"id":111,"limit":300\}` \| 返回 \| 700 \| HTTP 200，code 200，数据不可用，结构 \{"songs":\{"list":0\}\} \|/)
  assert.equal(evidence('stream', { attempts: [{ call: 'song_url', api: { hasUrl: true }, probe: { skipped: true } }] }), '只取地址，没有发探测')
  assert.match(evidence('stream', { attempts: [{ call: 'song_url', api: { hasUrl: true }, probe: { status: 403, format: 'unknown' } }] }), /拿到了地址，但没有一次探测读到音频文件头/)
  const tries = renderDoc({
    ok: false,
    exit_code: 2,
    failed_step: 'stream',
    failed_reason: 'x',
    steps: {
      stream: {
        ok: false,
        attempts: [
          { call: 'song_url_v1', api: { hasUrl: false, code: 404 } },
          { call: 'song_url', api: { hasUrl: true, code: 200, br: 128000, type: 'mp3', size: 4000000, trial: true }, url_shape: 'http://m701.music.126.net/<redacted len=21>.mp3', probe: { status: 206, content_type: 'audio/mpeg', format: 'mp3', bytes_read: 65536, ms: 70 } },
          { call: 'song_url', error: 'APIError status=502' },
        ],
      },
    },
  })
  assert.match(tries, /## 取流尝试[\s\S]*\| 次序 \| 调用 \| 接口返回 \| 探测 \|/)
  assert.match(tries, /\| 1 \| `song_url_v1` \| 条目 code 404，没有地址 \| - \|/)
  assert.match(tries, /\| 2 \| `song_url` \| 条目 code 200，128000 bps，mp3，4000000 字节，试听片段，http:\/\/m701\.music\.126\.net\/<redacted len=21>\.mp3 \| HTTP 206，audio\/mpeg，判定 mp3，首 65536 字节 70 ms \|/)
  assert.match(tries, /\| 3 \| `song_url` \| 报错：APIError status=502 \| - \|/)
})

function startServer(): Promise<{ origin: string; close: () => Promise<void> }> {
  const mp3 = Buffer.alloc(70000)
  mp3.write('ID3', 0, 'latin1')
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 1)])
  const server = http.createServer((request, response) => {
    if (request.url?.startsWith('/song.mp3')) {
      response.writeHead(206, { 'Content-Type': 'audio/mpeg', 'Content-Range': `bytes 0-65535/${mp3.length}`, 'Accept-Ranges': 'bytes' })
      response.end(request.headers.range ? mp3.subarray(0, 65536) : mp3)
    } else {
      response.writeHead(200, { 'Content-Type': 'image/jpeg' })
      response.end(jpeg)
    }
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      resolve({
        origin: `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`,
        close: () => new Promise((done) => server.close(() => done(undefined))),
      })
    })
  })
}

function rehearsal(t: TestContext): { outDir: string; docPath: string; cookieFile: string; lines: () => string[]; deps: Record<string, unknown> } {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfr-netease-'))
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }))
  const docPath = path.join(outDir, 'doc.md')
  const events: string[] = []
  return {
    outDir,
    docPath,
    cookieFile: path.join(outDir, 'netease-cookie.txt'),
    lines: () => [...events],
    deps: { docPath, pollIntervalMs: 5, sink: (line: string) => events.push(line), hush: false },
  }
}

const ACCOUNT_BODY = { code: 200, data: { code: 200, data: { account: { id: 123456789, vipType: 11 }, profile: { userId: 123456789, nickname: '账户昵称', vipType: 11 } } } }
const PLAYLIST_BODY = { code: 200, playlist: [{ id: 111, name: '歌单名称', userId: 123456789, trackCount: 500, subscribed: false }] }
const songBodies = (coverUrl: string): unknown => ({
  code: 200,
  songs: [{ id: 333, name: '歌曲名称', ar: [{ id: 1, name: '歌手' }], al: { id: 2, name: '专辑', picUrl: coverUrl }, dt: 240000, h: { br: 320000, size: 9000000 }, l: { br: 128000, size: 3000000 }, fee: 0 }],
})

test('离线排练：五步都通时，事件、结果、文档和 cookie 文件都对', async (t) => {
  const server = await startServer()
  t.after(() => server.close())
  const { outDir, docPath, cookieFile, lines, deps } = rehearsal(t)
  const calls: string[] = []
  let polls = 0
  const api = fakeApi(calls, {
    login_qr_key: () => ok({ code: 200, data: { code: 200, unikey: 'UNIKEYSECRETVALUE' } }),
    login_qr_check: () => {
      polls += 1
      return polls === 1
        ? ok({ code: 801 })
        : {
            status: 200,
            body: { code: 803, cookie: 'MUSIC_U=SECRETMUSICU; Path=/' },
            cookie: [
              'MUSIC_U=SECRETMUSICUSECRETMUSICU; Max-Age=1296000; path=/; domain=.music.163.com; HttpOnly',
              '__csrf=csrftokenvalue; Path=/; Domain=.music.163.com',
              'NMTID=nmsecret; Path=/',
            ],
          }
    },
    login_status: () => ok(ACCOUNT_BODY),
    user_playlist: () => ok(PLAYLIST_BODY),
    playlist_track_all: () => ok(songBodies(`${server.origin}/cover.jpg`)),
    song_url_v1: () => ok({ code: 200, data: [{ id: 333, url: `${server.origin}/song.mp3?sign=SECRETSIGN`, br: 320000, size: 10, code: 200, type: 'mp3', level: 'exhigh', encodeType: 'mp3', freeTrialInfo: null }] }),
    lyric: () => ok({ code: 200, lrc: { lyric: '[00:01.00]第一句\n[00:02.50]第二句\n', version: 1 }, tlyric: { lyric: '' } }),
  })

  const code = await main(['--out-dir', outDir], { ...deps, loadApi: async () => api })

  assert.equal(code, 0)
  assert.deepEqual(calls, ['login_qr_key', 'login_qr_check', 'login_qr_check', 'login_status', 'user_playlist', 'playlist_track_all', 'song_url_v1', 'lyric'])
  const events = lines().map((line) => JSON.parse(line))
  assert.deepEqual(
    events.map((event) => `${event.step}:${event.status}`),
    ['login:waiting', 'login:done', 'account:done', 'playlists:done', 'songs:done', 'stream:done', 'cover_and_lyric:done', 'chain:ok'],
  )
  assert.equal(events.at(-1)?.verdict, '可用')
  assert.deepEqual(events.at(-1)?.steps_done, ['login', 'account', 'playlists', 'songs', 'stream', 'cover_and_lyric'])

  assert.equal(fs.readFileSync(cookieFile, 'utf8'), 'MUSIC_U=SECRETMUSICUSECRETMUSICU; __csrf=csrftokenvalue; NMTID=nmsecret')
  const qr = fs.readFileSync(path.join(outDir, 'netease-qr.png'))
  assert.equal(qr.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')

  const doc = fs.readFileSync(docPath, 'utf8')
  assert.match(doc, /\| 判定 \| 可用 \|/)
  assert.match(doc, /调用 song_url_v1，音质 exhigh，HTTP 206，audio\/mpeg，文件头判定 mp3/)
  assert.match(doc, /封面 HTTP 200，image\/jpeg，判定 jpeg。歌词 2 行带时间戳，共 2 行/)
  assert.match(doc, /另有 1 次轮询，均为等待扫码/)
  assert.match(doc, /data\/m0\/netease-cookie\.txt/)

  const everything = [doc, lines().join('\n'), fs.readFileSync(path.join(outDir, 'netease-result.json'), 'utf8')].join('\n')
  for (const leak of ['SECRET', 'csrftokenvalue', 'nmsecret', 'UNIKEY', '账户昵称', '歌单名称', '歌曲名称', '第一句', '123456789', 'Path=', 'Domain=']) {
    assert.ok(!everything.includes(leak), `泄漏了 ${leak}`)
  }
  const result = JSON.parse(fs.readFileSync(path.join(outDir, 'netease-result.json'), 'utf8'))
  assert.equal(result.steps.stream.attempts[0].url_shape, `${server.origin}/<redacted len=9>.mp3?<redacted len=15>`)
  assert.equal(result.steps.account.uid_masked, '12*****89')
  assert.equal(result.steps.songs.qualities.length, 2)
})

test('离线排练：取流两次都不通时，写明卡在第四步，判定不可用', async (t) => {
  const server = await startServer()
  t.after(() => server.close())
  const { outDir, docPath, cookieFile, lines, deps } = rehearsal(t)
  fs.writeFileSync(cookieFile, 'MUSIC_U=SAVEDMUSICU; __csrf=saved')
  const calls: string[] = []
  const api = fakeApi(calls, {
    login_status: () => ok(ACCOUNT_BODY),
    user_playlist: () => ok(PLAYLIST_BODY),
    playlist_track_all: () => ok(songBodies('')),
    song_url_v1: () => ok({ code: 200, data: [{ id: 333, url: null, code: 404 }] }),
    song_url: () => ok({ code: 200, data: [{ id: 333, url: `${server.origin}/missing.flac`, br: 128000, code: 200 }] }),
  })

  const code = await main(['--out-dir', outDir, '--reuse-cookie'], { ...deps, loadApi: async () => api })

  assert.equal(code, 2)
  assert.deepEqual(calls, ['login_status', 'user_playlist', 'playlist_track_all', 'song_url_v1', 'song_url'])
  const doc = fs.readFileSync(docPath, 'utf8')
  assert.match(doc, /\| 判定 \| 不可用 \|/)
  assert.match(doc, /\| 失败步骤 \| 4 播放地址 \|/)
  assert.match(doc, /拿到了地址，但没有一次探测读到音频文件头/)
  assert.match(doc, /\| 5 封面与歌词 \| 未执行 \| - \| 上一步失败后停止 \|/)
  assert.match(doc, /\| 4 播放地址 \| 失败 \| \d+ \| 拿到了地址，但没有一次探测读到音频文件头：song_url HTTP 200，文件头判定 unknown \|/)
  assert.match(doc, /\| 1 \| `song_url_v1` \| 条目 code 404，没有地址 \| - \|/)
  assert.match(doc, /\| 2 \| `song_url` \| 条目 code 200，128000 bps，-，- 字节，http:\/\/127\.0\.0\.1:\d+\/<redacted len=13>\.flac \| HTTP 200，image\/jpeg，判定 unknown，首 \d+ 字节 \d+ ms \|/)
  assert.match(doc, /\| 1 扫码登录 \| 通过 \| - \| 复用已有登录态/)
  const last = lines().map((line) => JSON.parse(line)).at(-1)
  assert.equal(last.verdict, '不可用')
  assert.deepEqual(last.steps_done, ['login', 'account', 'playlists', 'songs'])
})

test('离线排练：一直没人扫码时，等到时限退出，判定未完成', async (t) => {
  const { outDir, docPath, lines, deps } = rehearsal(t)
  const calls: string[] = []
  const api = fakeApi(calls, {
    login_qr_key: () => ok({ code: 200, data: { unikey: 'UNIKEYSECRETVALUE' } }),
    login_qr_check: () => ok({ code: 801 }),
  })

  const code = await main(['--out-dir', outDir, '--timeout', '0.05'], { ...deps, loadApi: async () => api })

  assert.equal(code, 3)
  const doc = fs.readFileSync(docPath, 'utf8')
  assert.match(doc, /\| 判定 \| 未完成 \|/)
  assert.match(doc, /\| 失败步骤 \| 1 扫码登录 \|/)
  assert.match(doc, /\| 1 扫码登录 \| 失败 \| - \| 没有拿到登录态 \|/)
  assert.match(doc, /等待 0.05 秒没有人扫码/)
  assert.equal(lines().map((line) => JSON.parse(line)).at(-1)?.verdict, '未完成')
  assert.ok(calls.every((name) => name === 'login_qr_key' || name === 'login_qr_check'), '没有登录态时不该发出后面几步的调用')

  // 事后可以用 --decision 把操作者的决定补进文档。这一步不联网。
  const rendered = await main(['--out-dir', outDir, '--render-only', '--decision', '2026-12-20 操作者：首版只做 QQ 音乐，网易云暂缓'], {
    ...deps,
    loadApi: async () => {
      throw new Error('--render-only 不该加载接口')
    },
  })
  assert.equal(rendered, 0)
  const decided = fs.readFileSync(docPath, 'utf8')
  assert.match(decided, /\| 判定 \| 未完成 \|/)
  assert.match(decided, /\| 操作者决定 \| 2026-12-20 操作者：首版只做 QQ 音乐，网易云暂缓 \|/)
  assert.match(decided, /\| 失败步骤 \| 1 扫码登录 \|/)
  const saved = JSON.parse(fs.readFileSync(path.join(outDir, 'netease-result.json'), 'utf8'))
  assert.equal(saved.operator_decision, '2026-12-20 操作者：首版只做 QQ 音乐，网易云暂缓')
  assert.equal(saved.verdict, '未完成')
})

test('离线排练：登录态失效时停在 1b，不会再去拉歌单', async (t) => {
  const { outDir, docPath, deps } = rehearsal(t)
  fs.writeFileSync(path.join(outDir, 'netease-cookie.txt'), 'MUSIC_U=EXPIRED')
  const calls: string[] = []
  const api = fakeApi(calls, {
    login_status: () => ok({ code: 200, data: { data: { account: null, code: 200 } } }),
  })

  const code = await main(['--out-dir', outDir, '--reuse-cookie'], { ...deps, loadApi: async () => api })

  assert.equal(code, 2)
  assert.deepEqual(calls, ['login_status'])
  const doc = fs.readFileSync(docPath, 'utf8')
  assert.match(doc, /\| 失败步骤 \| 1b 登录态与账号权益 \|/)
  assert.match(doc, /登录态无效/)
  assert.match(doc, /\| 2 歌单列表 \| 未执行 \| - \| 上一步失败后停止 \|/)
})

test('接管输出后，库打的日志出不去，只有脚本事件能出去', () => {
  // 全程同步，不惊动测试运行器。
  const realWrite = process.stdout.write
  const seen: string[] = []
  process.stdout.write = ((chunk: unknown) => {
    seen.push(String(chunk))
    return true
  }) as typeof process.stdout.write
  const restore = hushOutput()
  console.log('[ERR]', { status: 502, body: { code: 502 }, cookie: ['MUSIC_U=LEAKEDBYLIB'] })
  console.error('Error:', { cookie: 'MUSIC_U=LEAKEDBYLIB' })
  process.stdout.write('[ERR] {"cookie":"MUSIC_U=LEAKEDBYLIB"}\n')
  process.stdout.write('{"step":"x","status":"y"}\n')
  restore()
  process.stdout.write = realWrite

  assert.deepEqual(seen, ['{"step":"x","status":"y"}\n'])
  assert.equal(typeof console.log, 'function')
  assert.equal(typeof console.error, 'function')
})
