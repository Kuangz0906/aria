import * as THREE from 'three';
import { createCards } from './cards.ts';
import { focusAngleOf } from './focus.ts';
import { computeWallLayout } from './layout.ts';
import type { WallTrack } from './layout.ts';
import { planCoverLoads, viewAngleFromRotation, wrapAngle } from './load-queue.ts';
import { coverSourceUrl, createCoverAtlas } from './texture.ts';

export const FOCUS_CHANGE_EVENT = 'wall:focuschange';

export interface FocusInfo {
  index: number;
  title: string;
  artist: string;
}

export interface WallProbe {
  buildMs: number;
  cardCount: number;
  angle: number;
  rippleTime: number;
  coverLoaded: number;
  coverFailed: number;
  placeholderCount: number;
  coverQueue: number;
  focusIndex: number;
  setFocus: (index: number) => void;
  focusTitle: string;
  focusArtist: string;
  focusAngle: number;
  focusOutlined: boolean;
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
    .wall-host { position: fixed; inset: 0; z-index: 1; overflow: hidden; background: #070910; }
    .wall-host canvas { display: block; width: 100%; height: 100%; }
    .wall-host::after {
      position: absolute;
      inset: 0;
      background: radial-gradient(ellipse 68% 58% at 50% 48%, transparent 26%, rgb(7 9 16 / 0.52) 72%, rgb(7 9 16 / 0.88) 100%);
      content: '';
      pointer-events: none;
    }
    .wall-slider {
      position: fixed;
      bottom: 22px;
      left: 22px;
      z-index: 20;
      width: 240px;
      height: 3px;
      margin: 0;
      appearance: none;
      background: rgb(226 232 240 / 0.16);
      border: 1px solid rgb(226 232 240 / 0.12);
      border-radius: 3px;
      box-shadow: inset 0 1px 2px rgb(0 0 0 / 0.35), 0 1px 0 rgb(255 255 255 / 0.04);
      backdrop-filter: blur(4px);
      cursor: pointer;
      outline: none;
    }
    .wall-slider::-webkit-slider-thumb {
      appearance: none;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: rgb(241 245 249 / 0.72);
      border: 1px solid rgb(255 255 255 / 0.55);
      box-shadow: 0 0 8px rgb(226 232 240 / 0.35), inset 0 1px 1px rgb(255 255 255 / 0.7);
    }
    .wall-slider::-moz-range-thumb {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: rgb(241 245 249 / 0.72);
      border: 1px solid rgb(255 255 255 / 0.55);
      box-shadow: 0 0 8px rgb(226 232 240 / 0.35), inset 0 1px 1px rgb(255 255 255 / 0.7);
    }
    .wall-slider:focus-visible {
      outline: 2px solid rgb(241 245 249 / 0.6);
      outline-offset: 4px;
    }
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
  scene.fog = new THREE.FogExp2(0x070910, 0.014);
  const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 1000);
  camera.position.set(0, 0, -layout.radius + 3.2);
  camera.lookAt(0, 0, -layout.radius);
  camera.rotateX(-0.03);

  const atlas = createCoverAtlas(layout.poses.length);
  const cards = createCards(layout, atlas);
  scene.add(cards.group);

  const MAX_CONCURRENT = 4;
  const PUMP_ANGLE_STEP = (6 * Math.PI) / 180;
  const ATLAS_FLUSH_MS = 300;
  const loaded = new Set<number>();
  const failed = new Set<number>();
  const pendingImages = new Set<HTMLImageElement>();
  let pending = 0;
  let lastPumpAngle = Number.NaN;

  function countPlaceholders(): number {
    let count = 0;
    for (const pose of layout.poses) {
      if (pose.fill || !loaded.has(pose.index)) count += 1;
    }
    return count;
  }

  function pump(): void {
    if (disposed) return;
    const available = MAX_CONCURRENT - pending;
    if (available <= 0) return;
    const requests = planCoverLoads({
      poses: layout.poses,
      viewAngle: viewAngleFromRotation(cards.group.rotation.y),
      loaded,
      failed,
      limit: available,
    });
    for (const request of requests) {
      const image = new Image();
      pending += 1;
      probe.coverQueue = pending;
      const finish = (): void => {
        pending -= 1;
        probe.coverQueue = pending;
        pendingImages.delete(image);
        image.onload = null;
        image.onerror = null;
      };
      image.onload = (): void => {
        finish();
        if (disposed) return;
        atlas.assign(request.index, image);
        loaded.add(request.index);
        probe.coverLoaded = loaded.size;
        probe.placeholderCount = countPlaceholders();
        cards.cover.commit();
        pump();
      };
      image.onerror = (): void => {
        finish();
        if (disposed) return;
        failed.add(request.index);
        probe.coverFailed = failed.size;
        probe.placeholderCount = countPlaceholders();
        pump();
      };
      pendingImages.add(image);
      image.src = coverSourceUrl(request.coverUrl, request.tier);
    }
  }

  function pumpIfAngleChanged(): void {
    const angle = cards.group.rotation.y;
    if (
      Number.isNaN(lastPumpAngle) ||
      Math.abs(wrapAngle(angle - lastPumpAngle)) >= PUMP_ANGLE_STEP
    ) {
      lastPumpAngle = angle;
      pump();
    }
  }

  let frameHandle = 0;
  let disposed = false;
  let lastFrameAt = performance.now();
  let lastAtlasFlushAt = 0;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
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
    rippleTime: 100,
    coverLoaded: 0,
    coverFailed: 0,
    placeholderCount: layout.poses.length,
    coverQueue: 0,
    focusIndex: 0,
    setFocus(index: number): void {
      setFocusAt(index);
    },
    focusTitle: '',
    focusArtist: '',
    focusAngle: 0,
    focusOutlined: false,
    setAngle(degrees: number) {
      const radians = (degrees * Math.PI) / 180;
      cards.group.rotation.y = radians;
      probe.angle = degrees;
      slider.value = String(degrees);
      pumpIfAngleChanged();
      setFocusAt(nearestFocusIndex(radians), false);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frameHandle);
      for (const image of pendingImages) {
        image.onload = null;
        image.onerror = null;
        image.src = '';
      }
      pendingImages.clear();
      pending = 0;
      probe.coverQueue = 0;
      slider.removeEventListener('input', onSlider);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      slider.remove();
      atlas.dispose();
      cards.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      style.remove();
      if (window.__wallProbe === probe) delete window.__wallProbe;
    },
  };

  let maxFocusIndex = 0;
  for (const pose of layout.poses) {
    if (!pose.fill && pose.track !== null) maxFocusIndex = pose.index;
  }
  function nearestFocusIndex(angle: number): number {
    let nearest = 0;
    let best = Number.POSITIVE_INFINITY;
    for (const pose of layout.poses) {
      if (pose.fill || pose.track === null) continue;
      const distance = Math.abs(wrapAngle(pose.angle - angle));
      const score = distance * 1000 + Math.abs(pose.y);
      if (score < best) {
        best = score;
        nearest = pose.index;
      }
    }
    return nearest;
  }
  let focusIndex = nearestFocusIndex(0);

  function applyRotationToUi(radians: number): void {
    const degrees = ((Math.round((radians * 180) / Math.PI) % 360) + 360) % 360;
    probe.angle = degrees;
    slider.value = String(degrees);
    pumpIfAngleChanged();
  }

  function setFocusAt(index: number, turn = true): void {
    const next = Math.max(0, Math.min(maxFocusIndex, index));
    focusIndex = next;
    const pose = layout.poses[next];
    cards.setFocus(next);
    if (turn) {
      cards.group.rotation.y = focusAngleOf(pose);
      applyRotationToUi(cards.group.rotation.y);
    }
    probe.focusIndex = next;
    probe.focusTitle = pose.track?.title ?? '';
    probe.focusArtist = pose.track?.artist ?? '';
    probe.focusAngle = pose.angle;
    probe.focusOutlined = cards.outlineVisible();
    window.dispatchEvent(
      new CustomEvent<FocusInfo>(FOCUS_CHANGE_EVENT, {
        detail: { index: next, title: probe.focusTitle, artist: probe.focusArtist },
      }),
    );
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setFocusAt(focusIndex + (event.key === 'ArrowRight' ? 1 : -1));
  };

  const onPointerDown = (event: PointerEvent): void => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(cards.mesh, false);
    if (hits.length > 0) {
      cards.ripple.center.copy(hits[0].point);
      cards.ripple.time.value = 0;
      probe.rippleTime = 0;
    }
  };

  renderer.render(scene, camera);
  probe.buildMs = performance.now() - startedAt;
  slider.addEventListener('input', onSlider);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', onKeyDown);
  setFocusAt(focusIndex);
  const frame = (): void => {
    if (disposed) return;
    const now = performance.now();
    const deltaMs = Math.min(now - lastFrameAt, 100);
    cards.ripple.time.value += deltaMs / 1000;
    lastFrameAt = now;
    probe.rippleTime = cards.ripple.time.value;
    let opacityChanged = false;
    for (const index of loaded) {
      const value = atlas.opacity[index];
      if (value < 1) {
        atlas.opacity[index] = Math.min(1, value + deltaMs / 300);
        opacityChanged = true;
      }
    }
    if (opacityChanged) cards.cover.commit();
    if (now - lastAtlasFlushAt >= ATLAS_FLUSH_MS) {
      atlas.flush();
      lastAtlasFlushAt = now;
    }
    renderer.render(scene, camera);
    frameHandle = requestAnimationFrame(frame);
  };
  frameHandle = requestAnimationFrame(frame);
  window.__wallProbe = probe;
  pump();
  return probe;
}
