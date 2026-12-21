import { useAccountsStore } from '../../state/accounts.ts';
import { useLibraryStore } from '../../state/library.ts';
import './playlist.css';

export function PlaylistEntry() {
  const hasAccount = useAccountsStore((state) => state.accounts.length > 0);
  const drawerOpen = useLibraryStore((state) => state.drawerOpen);
  const openDrawer = useLibraryStore((state) => state.openDrawer);
  if (!hasAccount || drawerOpen) return null;
  return (
    <button
      type="button"
      className="playlist-entry"
      aria-label="歌单导入"
      onClick={() => void openDrawer()}
    >
      歌单
    </button>
  );
}
