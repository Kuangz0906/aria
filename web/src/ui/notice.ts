import { useCallback, useEffect, useRef, useState } from 'react';

export const NOTICE_MS = 2500;

export interface NoticeController {
  message: string | null;
  show: (message: string) => void;
}

export function useNotice(durationMs = NOTICE_MS): NoticeController {
  const [message, setMessage] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback(
    (next: string) => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      setMessage(next);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setMessage(null);
      }, durationMs);
    },
    [durationMs],
  );

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  return { message, show };
}
