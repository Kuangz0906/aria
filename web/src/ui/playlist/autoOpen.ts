import { useAccountsStore } from '../../state/accounts.ts';
import { useLibraryStore } from '../../state/library.ts';

export function attachLoginAutoOpen(): () => void {
  let previousPhase = useAccountsStore.getState().login.phase;
  return useAccountsStore.subscribe((state) => {
    const phase = state.login.phase;
    if (phase === 'success' && previousPhase !== 'success') {
      void useLibraryStore.getState().openDrawer();
    }
    previousPhase = phase;
  });
}
