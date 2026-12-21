import * as THREE from 'three';
import { createCards } from './cards.ts';
import type { WallCards } from './cards.ts';
import { minimumWallColumns } from './fill.ts';
import { focusAngleOf } from './focus.ts';
import { createWallLabels } from './labels.ts';
import { computeWallLayout } from './layout.ts';
import type { WallLayout, WallTrack } from './layout.ts';
import { planCoverLoads, viewAngleFromRotation, wrapAngle } from './load-queue.ts';
import { coverSourceUrl, createCoverAtlas } from './texture.ts';
import type { CoverAtlas } from './texture.ts';

export const FOCUS_CHANGE_EVENT = 'wall:focuschange';

export interface FocusInfo {
  index: number;
  title: string;
  artist: string;
}

export interface WallProbe {
  buildMs: number;
  cardCount: number;
  trackCount: number;
  fillCount: number;
  labelCount: number;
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
  setTracks: (tracks: readonly WallTrack[]) => void;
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
    .wall-labels {
      position: absolute;
      inset: 0;
      z-index: 1;
      overflow: hidden;
      pointer-events: none;
    }
    .wall-card-label {
      position: absolute;
      top: 0;
      left: 0;
      width: 256px;
      height: 256px;
      overflow: hidden;
      background: linear-gradient(to top, rgb(0 0 0 / 0.82) 0%, rgb(0 0 0 / 0.45) 24%, transparent 52%);
      pointer-events: none;
      transform-origin: 0 0;
      backface-visibility: hidden;
      will-change: transform, opacity;
    }
    .wall-card-label__badge {
      position: absolute;
      top: 14px;
      right: 14px;
      padding: 3px 9px;
      border-radius: 999px;
      box-shadow: 0 2px 8px rgb(0 0 0 / 0.35);
      color: rgb(255 255 255 / 0.96);
      font-size: 14px;
      font-weight: 700;
      line-height: 1.15;
      letter-spacing: 0.02em;
      text-shadow: 0 1px 2px rgb(0 0 0 / 0.5);
    }
    .wall-card-label__badge--qq { background: rgb(22 163 74 / 0.94); }
    .wall-card-label__badge--netease { background: rgb(220 38 38 / 0.94); }
    .wall-card-label__meta {
      position: absolute;
      right: 14px;
      bottom: 14px;
      left: 14px;
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 0;
    }
    .wall-card-label__title {
      overflow: hidden;
      color: #ffffff;
      font-size: 22px;
      font-weight: 650;
      line-height: 1.25;
      white-space: nowrap;
      text-overflow: ellipsis;
      text-shadow: 0 1px 6px rgb(0 0 0 / 0.78), 0 0 2px rgb(0 0 0 / 0.8);
    }
    .wall-card-label__artist {
      overflow: hidden;
      color: #d7dce6;
      font-size: 14px;
      line-height: 1.3;
      white-space: nowrap;
      text-overflow: ellipsis;
      text-shadow: 0 1px 4px rgb(0 0 0 / 0.75);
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

export function mountWall(container: HTMLElement, initialTracks: readonly WallTrack[]): WallProbe {
  const mountStartedAt = performance.now();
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

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x070910);
  scene.fog = new THREE.FogExp2(0x070910, 0.014);
  const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 1000);
  const labels = createWallLabels(container);

  const MAX_CONCURRENT = 2;
  const MAX_LOAD_HALF_COLUMNS = 20;
  const PUMP_ANGLE_STEP = (6 * Math.PI) / 180;
  const ATLAS_FLUSH_MS = 300;

  let layout!: WallLayout;
  let atlas!: CoverAtlas;
  let cards!: WallCards;
  let hasWall = false;
  let loaded = new Set<number>();
  let failed = new Set<number>();
  let inFlight = new Set<number>();
  const pendingImages = new Set<HTMLImageElement>();
  let pending = 0;
  let generation = 0;
  let lastPumpAngle = Number.NaN;
  let disposed = false;
  let focusIndex = 0;
  let maxFocusIndex = 0;
  let trackCount = 0;
  let frameHandle = 0;
  let lastFrameAt = performance.now();
  let lastAtlasFlushAt = 0;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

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
    const covered = inFlight.size === 0 ? loaded : new Set([...loaded, ...inFlight]);
    const requests = planCoverLoads({
      poses: layout.poses,
      viewAngle: viewAngleFromRotation(cards.group.rotation.y),
      loaded: covered,
      failed,
      limit: available,
      maxDistance: layout.angularStep * MAX_LOAD_HALF_COLUMNS,
    });
    for (const request of requests) {
      const requestGeneration = generation;
      const image = new Image();
      inFlight.add(request.index);
      pending += 1;
      probe.coverQueue = pending;
      const finish = (): void => {
        if (requestGeneration !== generation) return;
        inFlight.delete(request.index);
        pending -= 1;
        probe.coverQueue = pending;
        pendingImages.delete(image);
        image.onload = null;
        image.onerror = null;
      };
      image.onload = (): void => {
        if (requestGeneration !== generation) return;
        finish();
        if (disposed) return;
        const evicted = atlas.assign(request.index, image);
        if (evicted !== undefined) loaded.delete(evicted);
        loaded.add(request.index);
        probe.coverLoaded = loaded.size;
        probe.placeholderCount = countPlaceholders();
        cards.cover.commit();
        pump();
      };
      image.onerror = (): void => {
        if (requestGeneration !== generation) return;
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

  function applyRotationToUi(radians: number): void {
    const degrees = ((Math.round((radians * 180) / Math.PI) % 360) + 360) % 360;
    probe.angle = degrees;
    slider.value = String(degrees);
    pumpIfAngleChanged();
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

  function updateLabels(): void {
    if (disposed) return;
    probe.labelCount = labels.update({
      layout,
      camera,
      rotationY: cards.group.rotation.y,
      focusIndex,
    });
  }

  function setFocusAt(index: number, turn = true): void {
    const hasTracks = trackCount > 0;
    const next = hasTracks ? Math.max(0, Math.min(maxFocusIndex, index)) : 0;
    focusIndex = next;
    const pose = layout.poses[next];
    if (hasTracks && pose !== undefined && !pose.fill && pose.track !== null) {
      cards.setFocus(next);
    } else {
      cards.setFocus(null);
    }
    if (turn && hasTracks && pose !== undefined) {
      cards.group.rotation.y = focusAngleOf(pose);
      applyRotationToUi(cards.group.rotation.y);
    }
    probe.focusIndex = next;
    probe.focusTitle = hasTracks ? (pose?.track?.title ?? '') : '';
    probe.focusArtist = hasTracks ? (pose?.track?.artist ?? '') : '';
    probe.focusAngle = pose?.angle ?? 0;
    probe.focusOutlined = cards.outlineVisible();
    updateLabels();
    window.dispatchEvent(
      new CustomEvent<FocusInfo>(FOCUS_CHANGE_EVENT, {
        detail: { index: next, title: probe.focusTitle, artist: probe.focusArtist },
      }),
    );
  }

  function rebuildTracks(nextTracks: readonly WallTrack[], initial: boolean): void {
    if (disposed) return;
    const startedAt = initial ? mountStartedAt : performance.now();
    const preservedRotation = hasWall ? cards.group.rotation.y : 0;
    const previousFocus = focusIndex;
    const previousRippleTime = probe.rippleTime;

    generation += 1;
    for (const image of pendingImages) {
      image.onload = null;
      image.onerror = null;
      image.src = '';
    }
    pendingImages.clear();
    inFlight = new Set<number>();
    pending = 0;
    probe.coverQueue = 0;

    if (hasWall) {
      scene.remove(cards.group);
      cards.dispose();
      atlas.dispose();
    }

    trackCount = nextTracks.length;
    layout = computeWallLayout(nextTracks, { minimumColumns: minimumWallColumns(nextTracks.length) });
    atlas = createCoverAtlas(layout.poses.length);
    cards = createCards(layout, atlas);
    cards.ripple.time.value = previousRippleTime;
    scene.add(cards.group);
    hasWall = true;

    loaded = new Set<number>();
    failed = new Set<number>();
    lastPumpAngle = Number.NaN;

    camera.position.set(0, 0, -layout.radius + 3.2);
    camera.lookAt(0, 0, -layout.radius);
    camera.rotateX(-0.03);
    camera.updateMatrixWorld();

    cards.group.rotation.y = preservedRotation;
    const degrees = ((Math.round((preservedRotation * 180) / Math.PI) % 360) + 360) % 360;
    probe.angle = degrees;
    slider.value = String(degrees);

    probe.trackCount = trackCount;
    probe.fillCount = layout.poses.length - trackCount;
    probe.cardCount = layout.poses.length;
    probe.coverLoaded = 0;
    probe.coverFailed = 0;
    probe.placeholderCount = layout.poses.length;

    maxFocusIndex = Math.max(0, trackCount - 1);
    focusIndex = initial ? nearestFocusIndex(preservedRotation) : Math.min(previousFocus, maxFocusIndex);
    if (trackCount === 0) focusIndex = 0;
    setFocusAt(focusIndex, false);
    renderer.render(scene, camera);
    updateLabels();
    probe.buildMs = performance.now() - startedAt;
    lastPumpAngle = cards.group.rotation.y;
    pump();
  }

  const probe: WallProbe = {
    buildMs: 0,
    cardCount: 0,
    trackCount: 0,
    fillCount: 0,
    labelCount: 0,
    angle: 0,
    rippleTime: 100,
    coverLoaded: 0,
    coverFailed: 0,
    placeholderCount: 0,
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
    setTracks(tracks: readonly WallTrack[]): void {
      rebuildTracks(tracks, false);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frameHandle);
      generation += 1;
      for (const image of pendingImages) {
        image.onload = null;
        image.onerror = null;
        image.src = '';
      }
      pendingImages.clear();
      inFlight = new Set<number>();
      pending = 0;
      probe.coverQueue = 0;
      labels.dispose();
      slider.removeEventListener('input', onSlider);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      slider.remove();
      if (hasWall) {
        scene.remove(cards.group);
        atlas.dispose();
        cards.dispose();
      }
      renderer.dispose();
      renderer.domElement.remove();
      style.remove();
      if (window.__wallProbe === probe) delete window.__wallProbe;
    },
  };

  function onSlider(): void {
    probe.setAngle(Number(slider.value));
  }

  function onResize(): void {
    const nextWidth = container.clientWidth || window.innerWidth;
    const nextHeight = container.clientHeight || window.innerHeight;
    renderer.setSize(nextWidth, nextHeight);
    camera.aspect = nextWidth / nextHeight;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    updateLabels();
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setFocusAt(focusIndex + (event.key === 'ArrowRight' ? 1 : -1));
  }

  function onPointerDown(event: PointerEvent): void {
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
  }

  rebuildTracks(initialTracks, true);
  slider.addEventListener('input', onSlider);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', onKeyDown);
  const frame = (): void => {
    if (disposed) return;
    const now = performance.now();
    const deltaMs = Math.min(now - lastFrameAt, 100);
    cards.ripple.time.value += deltaMs / 1000;
    lastFrameAt = now;
    probe.rippleTime = cards.ripple.time.value;
    let opacityChanged = false;
    for (const index of loaded) {
      if (atlas.uvScale[index * 2] === 0) continue;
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
  return probe;
}
