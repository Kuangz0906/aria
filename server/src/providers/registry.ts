import type { ProviderAdapter } from './types.ts';
import { createFakeAdapter, FAKE_PROVIDER_ID } from './fake.ts';
import { createQqAdapter, QQ_PROVIDER_ID } from './qq/index.ts';

export interface ProviderRegistry {
  register(id: string, adapter: ProviderAdapter): void;
  get(id: string): ProviderAdapter | undefined;
  ids(): string[];
}

export function createRegistry(): ProviderRegistry {
  const adapters = new Map<string, ProviderAdapter>();
  return {
    register(id, adapter) {
      if (adapters.has(id)) {
        throw new Error(`Provider already registered: ${id}`);
      }
      adapters.set(id, adapter);
    },
    get(id) {
      return adapters.get(id);
    },
    ids() {
      return [...adapters.keys()];
    },
  };
}

export const defaultRegistry = createRegistry();
defaultRegistry.register(FAKE_PROVIDER_ID, createFakeAdapter());
defaultRegistry.register(QQ_PROVIDER_ID, createQqAdapter());
