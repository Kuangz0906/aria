# S51 封面磁盘缓存

实现契约（2026-12-22）。封面仍由浏览器请求本地服务的 `GET /api/cover`，本地服务负责取上游、写入磁盘并在下次请求直接命中。默认上限 500 MiB，按最近最少使用淘汰。

## 缓存地址与条目

```ts
type CoverCacheSize = 's' | 'l';

interface CoverCacheAddress {
  url: string;
  size: CoverCacheSize;
}

interface CachedCover {
  body: Uint8Array;
  contentType: string;
}

interface CoverCacheStats {
  entries: number;
  bytes: number;
  maxBytes: number;
}
```

- 路由先用 `new URL(rawUrl)` 规范化地址，`size` 省略时按 `s` 处理。缓存地址由规范化 URL 与有效尺寸组成，与原始查询字符串的写法无关。
- 缓存目录位于 `MFR_DATA_DIR/cache/covers`，由 `resolveCoverCacheDir(dataDir)` 计算。服务启动时读取目录恢复索引，不把数据散落到仓库其他地方。
- 每条封面使用由地址计算的 SHA-256 文件名保存图片字节，并用同名前缀的 JSON 记录 `version`、`contentType`、`bytes`。元数据损坏、图片缺失、大小不一致或残留临时文件的条目在启动时移除。
- 缓存总字节按图片文件与元数据文件的实际长度之和计算。新条目本身大于上限时不落盘。写入前先淘汰最久未用条目，写入使用临时文件加原子重命名，同一进程中的读取、访问时间更新与写入串行执行。
- 命中会刷新最近使用顺序与文件 mtime；重启后按 mtime 恢复顺序，因此休眠或重启不会把近期封面当作最旧项先淘汰。

## 模块接口（`server/src/cache/cover-cache.ts`）

```ts
const DEFAULT_COVER_CACHE_MAX_BYTES = 500 * 1024 * 1024;

interface CoverDiskCache {
  get(address: CoverCacheAddress): Promise<CachedCover | null>;
  put(address: CoverCacheAddress, cover: CachedCover): Promise<boolean>;
  stats(): CoverCacheStats;
}

function resolveCoverCacheDir(dataDir: string): string;
function parseCoverCacheMaxBytes(raw: string | undefined): number;
function openCoverCache(options: {
  dir: string;
  maxBytes?: number;
}): Promise<CoverDiskCache>;
```

- `parseCoverCacheMaxBytes` 只接受非负十进制整数；缺省、非数字或负数回退 `DEFAULT_COVER_CACHE_MAX_BYTES`。`0` 表示关闭缓存，不创建目录也不删除已有文件。
- `openCoverCache` 完成目录校验、索引恢复和超限淘汰。`stats().bytes` 不包含没有元数据的孤儿文件；这些文件会被清理。
- `put` 返回是否已落盘；条目超过上限或缓存关闭时返回 `false`。磁盘读取失败视为未命中并移除坏条目；磁盘写入失败向调用方抛出，由 HTTP 路由降级处理。

## HTTP 路由（`server/src/http/cover.ts`）

- `createCoverRoute(options?: { cache?: CoverDiskCache; allowLoopback?: boolean; fetch?: typeof fetch })`。未传缓存时保持无缓存透传，现有调用方仍可工作。
- 运行配置由 `server/src/index.ts` 在边界解析：
  - `MFR_COVER_CACHE_MAX_BYTES` 默认 `524288000`；`0` 时不创建缓存。
  - 缓存启动或恢复失败只记录服务日志，路由仍以无缓存方式工作。
  - `MFR_DEV_COVER_ALLOW_LOOPBACK=1` 且不是生产环境时，仅对验证脚本放行回环上游；生产默认仍返回 400。
- 路由处理顺序：
  1. 校验 URL、`size` 与私网/回环规则。
  2. 地址命中磁盘缓存时直接返回 200，不访问上游。
  3. 未命中时按原 8 秒超时取上游；非 2xx 或网络失败返回 502，且不写入失败结果。
  4. 成功响应先尝试落盘，再返回相同的状态码、字节与 `Content-Type`。
- 所有 200 响应继续带 `Cache-Control: no-store`，避免浏览器绕过本地服务；增加 `X-Aria-Cover-Cache`：

| 值 | 含义 |
| --- | --- |
| `hit` | 从本地磁盘直接返回，未访问上游 |
| `miss` | 未命中，取上游后已落盘 |
| `bypass` | 未命中且未落盘；缓存关闭、条目超过上限或写入失败 |

- 400、502 的错误形状保持不变。

## 启动与验证

- 默认缓存上限常量为 500 MiB。真实服务使用临时 `MFR_DATA_DIR` 启动时，缓存写入该目录的 `cache/covers`，测试结束随目录删除。
- 单元：
  - `server/src/cache/cover-cache.test.ts` 用真实临时目录验证读写、尺寸/URL 分键、重启恢复、LRU 淘汰、覆盖更新、超限条目、损坏文件清理和字节上限。
  - `server/src/http/cover.test.ts` 验证命中后不再访问上游、首次未命中落盘、上游失败不缓存、不同尺寸隔离、缓存异常时仍返回在线封面，以及既有 URL/size/SSRF 校验。
- 实机：`node .agents/skills/verify-aria/scripts/cover-cache.mjs` 启动真实 Hono 服务与回环封面源，交替测量无缓存透传与磁盘命中的耗时；请求足够多且超过 50 MiB 的封面后核对目录不超过 `50 MiB`，关闭封面源并重启服务，确认曲库与已缓存封面仍可读取。脚本写出 `artifacts/cover-cache.json`。
- 性能：失败线是磁盘命中比同次运行的透传基线更慢。报告记录每侧样本数、中位数、范围、上游命中次数与错误数，基线使用 `MFR_COVER_CACHE_MAX_BYTES=0` 的同一实现。
