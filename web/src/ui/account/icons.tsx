import type { Provider } from '../../../../shared/src/domain.ts';

interface PlatformIconProps {
  provider: Provider;
  size?: number;
}

export function PlatformIcon({ provider, size = 20 }: PlatformIconProps) {
  switch (provider) {
    case 'qq':
      return <QqMark size={size} />;
    case 'netease':
      return <NeteaseMark size={size} />;
    default: {
      const _exhaustive: never = provider;
      return _exhaustive;
    }
  }
}

function QqMark({ size }: { size: number }) {
  return (
    <svg className="platform-badge platform-badge--qq" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <rect x="1" y="1" width="22" height="22" rx="6" fill="#31c27c" />
      <ellipse cx="8.2" cy="16.8" rx="2.7" ry="2.1" fill="#ffffff" />
      <ellipse cx="17.2" cy="14.8" rx="2.7" ry="2.1" fill="#ffffff" />
      <path
        d="M10.9 16.8V7.4l8.9-2.2v9.6"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function NeteaseMark({ size }: { size: number }) {
  return (
    <svg className="platform-badge platform-badge--netease" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="#e60026" />
      <ellipse cx="8.4" cy="16.6" rx="2.6" ry="2" fill="#ffffff" />
      <ellipse cx="17" cy="14.6" rx="2.6" ry="2" fill="#ffffff" />
      <path
        d="M11 16.6V7.6l8.6-2.2v9.2"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
