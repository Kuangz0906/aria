# M0 验证。浏览器可播性

由 `tools/validate/browser-play/serve.py` 从真实浏览器回传的记录生成，不手写。不含签名、歌单名、歌曲名与账号。

## 结论

### chrome
- 音频走直连。`<audio>` 能播放 flac_http 与 mp3_128_http，并推进进度。
- 拖动进度可用。平台地址支持 Range，拖动后继续播放。
- 地址支持 https。页面跑在 https 或打包后的安全上下文里也能直连。
- 封面须经本地服务代理。普通 `<img>` 能加载，但浏览器不允许跨域读像素，直接做贴图会失败。
- 脚本能跨域读取音频。频谱分析不需要转发。

### edge
- 音频走直连。`<audio>` 能播放 flac_http 与 mp3_128_http，并推进进度。
- 拖动进度可用。平台地址支持 Range，拖动后继续播放。
- 地址支持 https。页面跑在 https 或打包后的安全上下文里也能直连。
- 封面须经本地服务代理。普通 `<img>` 能加载，但浏览器不允许跨域读像素，直接做贴图会失败。
- 脚本能跨域读取音频。频谱分析不需要转发。

## 各浏览器的记录

### chrome

| 项目 | 内容 |
| --- | --- |
| User-Agent | Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36 |
| 页面可见性 | visible |
| 测试页来源 | http://127.0.0.1:8803，音频静音播放 |
| 歌曲 mid | 002iXagj0UzwdL |

| 测试 | 地址形态 | 元数据 | 结果 | 起播 ms | 2 秒内进度推进 s | 拖动 |
| --- | --- | --- | --- | --- | --- | --- |
| control_wav | 本机 /control.wav | loadedmetadata，时长 4s | playing | 154 | 1.96 | seeked，402 ms，落点 2.4s，继续播放 |
| flac_http | http://aqqmusic.tc.qq.com/F000004D8gD50Vaiym.flac?<redacted len=193> | loadedmetadata，时长 274s | playing | 95 | 1.96 | seeked，433 ms，落点 60.4s，继续播放 |
| mp3_128_http | http://aqqmusic.tc.qq.com/M500004D8gD50Vaiym.mp3?<redacted len=193> | loadedmetadata，时长 274s | playing | 98 | 1.961 | seeked，403 ms，落点 60.4s，继续播放 |
| flac_https | https://aqqmusic.tc.qq.com/F000004D8gD50Vaiym.flac?<redacted len=193> | loadedmetadata，时长 274s | playing | 95 | 1.96 | - |
| mp3_128_https | https://aqqmusic.tc.qq.com/M500004D8gD50Vaiym.mp3?<redacted len=193> | loadedmetadata，时长 274s | playing | 42 | 1.966 | - |

封面与跨域。

| 测试 | 结果 |
| --- | --- |
| 封面，普通 img | load，宽 800 px，224 ms |
| 封面，crossOrigin 读像素 | error，像素不可读 |
| 对照图片，同源读像素 | load，宽 1 px，4 ms，像素可读 |
| 脚本跨域 fetch 音频 | 成功，HTTP 206 |

### edge

| 项目 | 内容 |
| --- | --- |
| User-Agent | Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0 |
| 页面可见性 | visible |
| 测试页来源 | http://127.0.0.1:8803，音频静音播放 |
| 歌曲 mid | 002iXagj0UzwdL |

| 测试 | 地址形态 | 元数据 | 结果 | 起播 ms | 2 秒内进度推进 s | 拖动 |
| --- | --- | --- | --- | --- | --- | --- |
| control_wav | 本机 /control.wav | loadedmetadata，时长 4s | playing | 112 | 1.956 | seeked，409 ms，落点 2.4s，继续播放 |
| flac_http | http://aqqmusic.tc.qq.com/F000004D8gD50Vaiym.flac?<redacted len=193> | loadedmetadata，时长 274s | playing | 76 | 1.961 | seeked，462 ms，落点 60.4s，继续播放 |
| mp3_128_http | http://aqqmusic.tc.qq.com/M500004D8gD50Vaiym.mp3?<redacted len=193> | loadedmetadata，时长 274s | playing | 64 | 1.96 | seeked，402 ms，落点 60.4s，继续播放 |
| flac_https | https://aqqmusic.tc.qq.com/F000004D8gD50Vaiym.flac?<redacted len=193> | loadedmetadata，时长 274s | playing | 345 | 1.96 | - |
| mp3_128_https | https://aqqmusic.tc.qq.com/M500004D8gD50Vaiym.mp3?<redacted len=193> | loadedmetadata，时长 274s | playing | 52 | 1.96 | - |

封面与跨域。

| 测试 | 结果 |
| --- | --- |
| 封面，普通 img | load，宽 800 px，223 ms |
| 封面，crossOrigin 读像素 | error，像素不可读 |
| 对照图片，同源读像素 | load，宽 1 px，4 ms，像素可读 |
| 脚本跨域 fetch 音频 | 成功，HTTP 206 |

### zcode

| 项目 | 内容 |
| --- | --- |
| User-Agent | Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ZCode/4.2.1 Chrome/152.0.7977.130 Electron/44.7.0 Safari/537.36 |
| 页面可见性 | visible |
| 测试页来源 | http://127.0.0.1:8803，音频静音播放 |
| 歌曲 mid | 002iXagj0UzwdL |

| 测试 | 地址形态 | 元数据 | 结果 | 起播 ms | 2 秒内进度推进 s | 拖动 |
| --- | --- | --- | --- | --- | --- | --- |
| control_wav | 本机 /control.wav | loadedmetadata，时长 4s | playing | 159 | 1.958 | seeked，408 ms，落点 2.4s，继续播放 |
| flac_http | http://aqqmusic.tc.qq.com/F000004D8gD50Vaiym.flac?<redacted len=193> | loadedmetadata，时长 274s | playing | 101 | 1.961 | seeked，432 ms，落点 60.4s，继续播放 |
| mp3_128_http | http://aqqmusic.tc.qq.com/M500004D8gD50Vaiym.mp3?<redacted len=193> | loadedmetadata，时长 274s | playing | 103 | 1.961 | seeked，418 ms，落点 60.4s，继续播放 |
| flac_https | https://aqqmusic.tc.qq.com/F000004D8gD50Vaiym.flac?<redacted len=193> | loadedmetadata，时长 274s | playing | 139 | 1.96 | - |
| mp3_128_https | https://aqqmusic.tc.qq.com/M500004D8gD50Vaiym.mp3?<redacted len=193> | loadedmetadata，时长 274s | playing | 134 | 1.961 | - |

封面与跨域。

| 测试 | 结果 |
| --- | --- |
| 封面，普通 img | load，宽 800 px，203 ms |
| 封面，crossOrigin 读像素 | error，像素不可读 |
| 对照图片，同源读像素 | load，宽 1 px，6 ms，像素可读 |
| 脚本跨域 fetch 音频 | 成功，HTTP 206 |

## 说明

- 自动化运行时音频静音。解码与进度推进照常，只是不送到扬声器。
- 对照组是本机生成的一段正弦波。它播不了，说明问题在浏览器环境而不在平台地址。
- https 测试是把同一地址的协议换成 https 再播，用来判断打包后能否继续直连。
- 有一处没有查明的异常。最早一次在内置浏览器里的运行，四个平台音频测试都在拿到元数据后等不到起播而超时。之后在内置浏览器里又跑了 3 次（含全新标签页），结果与上表一致，没有复现。上表是最后一次运行的记录。
