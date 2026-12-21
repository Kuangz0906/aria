import { useEffect, useState } from 'react';
import { coverColorCss, extractCoverColor } from './cover-color.ts';

const SAMPLE_SIZE = 32;

export function useCoverAccent(src: string): string {
  const [accent, setAccent] = useState('');

  useEffect(() => {
    if (src === '') {
      setAccent('');
      return undefined;
    }
    let cancelled = false;
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = SAMPLE_SIZE;
        canvas.height = SAMPLE_SIZE;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (context === null) return;
        context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        const pixels = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
        setAccent(coverColorCss(extractCoverColor(pixels)));
      } catch {
        setAccent('');
      }
    };
    image.onerror = () => {
      if (!cancelled) setAccent('');
    };
    image.src = src;
    return () => {
      cancelled = true;
      image.onload = null;
      image.onerror = null;
    };
  }, [src]);

  return accent;
}
