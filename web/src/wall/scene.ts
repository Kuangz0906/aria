import * as THREE from 'three';
import { createCards } from './cards.ts';
import { computeWallLayout } from './layout.ts';
import type { WallTrack } from './layout.ts';

export interface WallProbe {
  buildMs: number;
  cardCount: number;
  angle: number;
  setAngle: (degrees: number) => void;
  dispose: () => void;
}

declare global {
  interface Window {
    __wallProbe?: WallProbe;
  }
}

const STYLE_ID = 'wall-layout-style';

function injectStyle(): HTMLStyleElement {
  const existing = document.getElementById(STYLE_ID);
  if (existing instanceof HTMLStyleElement) return existing;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .wall-host { position: fixed; inset: 0; z-index: 0; overflow: hidden; background: #070910; }
    .wall-host canvas { display: block; width: 100%; height: 100%; }
    .wall-slider { position: fixed; bottom: 18px; left: 18px; z-index: 20; width: 240px; accent-color: #4ade80; }
  `;
  document.head.appendChild(style);
  return style;
}

export function mountWall(container: HTMLElement, tracks: readonly WallTrack[]): WallProbe {
  const startedAt = performance.now();
  const style = injectStyle();
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'wall-slider';
  slider.min = '0';
  slider.max = '359';
  slider.step = '1';
  slider.value = '0';
  slider.setAttribute('aria-label', '旋转墙面');
  container.appendChild(slider);

  const width = container.clientWidth || window.innerWidth;
  const height = container.clientHeight || window.innerHeight;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height);
  container.appendChild(renderer.domElement);

  const layout = computeWallLayout(tracks);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x070910);
  const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 1000);
  camera.position.set(0, 0, -layout.radius + 3.2);
  camera.lookAt(0, 0, -layout.radius);

  const cards = createCards(layout);
  scene.add(cards.group);

  let frameHandle = 0;
  let disposed = false;
  const onSlider = (): void => {
    probe.setAngle(Number(slider.value));
  };
  const onResize = (): void => {
    const nextWidth = container.clientWidth || window.innerWidth;
    const nextHeight = container.clientHeight || window.innerHeight;
    renderer.setSize(nextWidth, nextHeight);
    camera.aspect = nextWidth / nextHeight;
    camera.updateProjectionMatrix();
  };
  const probe: WallProbe = {
    buildMs: 0,
    cardCount: layout.poses.length,
    angle: 0,
    setAngle(degrees: number) {
      cards.group.rotation.y = (degrees * Math.PI) / 180;
      probe.angle = degrees;
      slider.value = String(degrees);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frameHandle);
      slider.removeEventListener('input', onSlider);
      window.removeEventListener('resize', onResize);
      slider.remove();
      cards.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      style.remove();
      if (window.__wallProbe === probe) delete window.__wallProbe;
    },
  };

  renderer.render(scene, camera);
  probe.buildMs = performance.now() - startedAt;
  slider.addEventListener('input', onSlider);
  window.addEventListener('resize', onResize);
  const frame = (): void => {
    if (disposed) return;
    renderer.render(scene, camera);
    frameHandle = requestAnimationFrame(frame);
  };
  frameHandle = requestAnimationFrame(frame);
  window.__wallProbe = probe;
  return probe;
}
