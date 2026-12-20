import { startProbe } from './probe.ts';
import type { ProbeApi } from './types.ts';

declare global {
  interface Window {
    __probe?: ProbeApi;
  }
}

const PROBE_QUERY_VALUE = '1';
const OUTPUT_INTERVAL_MS = 500;

function mountOverlay(): HTMLPreElement {
  const output = document.createElement('pre');
  output.id = 'probe-output';
  output.style.position = 'fixed';
  output.style.right = '8px';
  output.style.bottom = '8px';
  output.style.zIndex = '20';
  output.style.margin = '0';
  output.style.maxWidth = '360px';
  output.style.maxHeight = '140px';
  output.style.overflow = 'hidden';
  output.style.padding = '6px 8px';
  output.style.borderRadius = '8px';
  output.style.background = 'rgb(11 13 18 / 0.8)';
  output.style.fontFamily = 'ui-monospace, SFMono-Regular, Consolas, monospace';
  output.style.fontSize = '10px';
  output.style.lineHeight = '1.35';
  output.style.color = '#9ca3af';
  output.style.whiteSpace = 'pre-wrap';
  output.style.wordBreak = 'break-all';
  output.style.pointerEvents = 'none';
  document.body.append(output);
  return output;
}

if (new URLSearchParams(location.search).get('probe') === PROBE_QUERY_VALUE) {
  const probe = startProbe();
  window.__probe = probe;
  const output = mountOverlay();
  const render = () => {
    output.textContent = JSON.stringify(probe.report());
  };
  render();
  window.setInterval(render, OUTPUT_INTERVAL_MS);
}
