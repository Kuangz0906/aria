import { useEffect, useState } from 'react';
import { fetchHealth } from './api/health.ts';
import { useAccountsStore } from './state/accounts.ts';
import { AccountEntry } from './ui/account/AccountEntry.tsx';
import { AccountPage } from './ui/account/AccountPage.tsx';
import { BindModal } from './ui/account/BindModal.tsx';
import { PlaylistDrawer } from './ui/playlist/PlaylistDrawer.tsx';
import { PlaylistEntry } from './ui/playlist/PlaylistEntry.tsx';
import { attachLoginAutoOpen } from './ui/playlist/autoOpen.ts';
import { FocusBar } from './ui/focusbar/FocusBar.tsx';
import { FIXTURE_2000 } from './wall/__fixtures__/tracks.ts';
import { mountWall } from './wall/scene.ts';

type Connection = 'connecting' | 'connected' | 'disconnected';

const STATUS_TEXT: Record<Connection, string> = {
  connecting: '正在连接本地服务',
  connected: '本地服务已连接',
  disconnected: '本地服务未连接',
};

const RETRY_MS = 500;

export function App() {
  const wallFixture = new URLSearchParams(window.location.search).get('fixture') === '2000';
  const [connection, setConnection] = useState<Connection>('connecting');
  const [accountPageOpen, setAccountPageOpen] = useState(false);
  const loadAccounts = useAccountsStore((state) => state.loadAccounts);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  useEffect(() => attachLoginAutoOpen(), []);

  useEffect(() => {
    if (!wallFixture) return undefined;
    const app = document.querySelector('.app');
    if (app === null) return undefined;
    const host = document.createElement('div');
    host.className = 'wall-host';
    app.prepend(host);
    const probe = mountWall(host, FIXTURE_2000);
    return () => {
      probe.dispose();
      host.remove();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const connect = async () => {
      try {
        await fetchHealth();
        if (cancelled) return;
        setConnection('connected');
      } catch {
        if (cancelled) return;
        setConnection('disconnected');
        timer = setTimeout(connect, RETRY_MS);
      }
    };

    void connect();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  return (
    <div className="app">
      <div className="scene" aria-hidden="true" />
      {wallFixture && <FocusBar />}
      {!wallFixture && (
        <header className="topbar">
          <div className="topbar-actions">
            <PlaylistEntry />
            <AccountEntry onOpen={() => setAccountPageOpen(true)} />
            <span id="server-status" role="status" className={`status status--${connection}`}>
              {STATUS_TEXT[connection]}
            </span>
          </div>
        </header>
      )}
      <AccountPage open={accountPageOpen} onClose={() => setAccountPageOpen(false)} />
      <BindModal />
      <PlaylistDrawer />
    </div>
  );
}
