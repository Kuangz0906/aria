import { readFileSync } from 'node:fs';

export function loadRecordedFixture(): unknown {
  const raw = readFileSync(new URL('./fixtures/recorded.json', import.meta.url), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  return parsed;
}
