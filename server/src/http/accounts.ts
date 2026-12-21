import { Hono } from 'hono';
import type { Account } from '../../../shared/src/index.ts';
import type { Vault } from '../auth/vault.ts';
import { VaultError } from '../auth/vault.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import { FAKE_PROVIDER_ID } from '../providers/fake.ts';
import type { Credential } from '../providers/types.ts';
import { isProviderError } from '../providers/types.ts';

export interface AccountsRouteDeps {
  vault: Vault;
  registry: ProviderRegistry;
  devFakeLogin: boolean;
}

export function createAccountsRoute(deps: AccountsRouteDeps): Hono {
  const app = new Hono();

  app.get('/api/accounts', (c) => {
    try {
      const accounts: Account[] = deps.vault.listAccounts();
      return c.json({ accounts }, 200);
    } catch (error) {
      const message = error instanceof VaultError ? error.message : 'vault unavailable';
      return c.json({ error: 'vaultUnavailable', message }, 500);
    }
  });

  if (deps.devFakeLogin) {
    app.post('/api/dev/fake-login', async (c) => {
      const adapter = deps.registry.get(FAKE_PROVIDER_ID);
      if (adapter === undefined) {
        return c.json({ error: 'fakeProviderMissing' }, 500);
      }
      try {
        const qr = await adapter.createLoginQr();
        let credential: Credential | null = null;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const polled = await adapter.pollLoginQr(qr.key);
          if (polled.status === 'confirmed') {
            credential = polled.credential;
            break;
          }
        }
        if (credential === null) {
          return c.json({ error: 'fakeLoginFailed' }, 500);
        }
        const account = await adapter.getProfile(credential);
        await deps.vault.save({ account, credential });
        return c.json({ account }, 200);
      } catch (error) {
        if (isProviderError(error)) {
          return c.json({ error: 'fakeLoginFailed', kind: error.failure.kind }, 500);
        }
        return c.json({ error: 'fakeLoginFailed' }, 500);
      }
    });
  }

  return app;
}
