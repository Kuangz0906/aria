import { useAccountsStore } from '../../state/accounts.ts';
import { PlatformIcon } from './icons.tsx';

export interface AccountEntryProps {
  onOpen?: () => void;
}

export function AccountEntry({ onOpen }: AccountEntryProps) {
  const accounts = useAccountsStore((state) => state.accounts);
  const openBind = useAccountsStore((state) => state.openBind);
  const account = accounts.at(0);
  const label =
    account === undefined ? '账号' : `账号：${account.nickname}，${account.vip ? '会员' : '普通'}`;

  return (
    <button type="button" className="account-entry" aria-label={label} onClick={onOpen ?? openBind}>
      {account === undefined ? (
        <span className="account-entry__label">账号</span>
      ) : (
        <>
          <PlatformIcon provider={account.provider} size={16} />
          <img className="account-entry__avatar" src={account.avatarUrl} alt="" />
          <span className="account-entry__nickname">{account.nickname}</span>
          <span className={account.vip ? 'account-badge account-badge--vip' : 'account-badge'}>
            {account.vip ? '会员' : '普通'}
          </span>
        </>
      )}
    </button>
  );
}
