import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));

console.log('QQ 音乐真实平台契约测试');
console.log('即将启动本机侧车并打开二维码图片，请用手机 QQ 扫描二维码并确认登录。');
console.log('扫码期间请保持终端开启；登录凭证只保存在内存中，不会打印。');
console.log('');

const child = spawn(
  'npx',
  ['vitest', 'run', 'server/src/providers/qq/real-contract.test.ts', '--testTimeout=120000', '--hookTimeout=240000'],
  {
    cwd: repoRoot,
    shell: true,
    stdio: 'inherit',
    env: { ...process.env, MFR_QQ_REAL: '1' },
  },
);

child.on('error', (error: Error) => {
  console.error(`无法启动真实契约测试：${error.message}`);
  process.exit(1);
});

child.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
  if (code !== null) {
    process.exit(code);
  }
  process.exit(signal === null ? 0 : 1);
});
