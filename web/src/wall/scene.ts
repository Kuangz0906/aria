import * as THREE from 'three';
import { createCards } from './cards.ts';
import type { WallCards } from './cards.ts';
import { minimumWallColumns } from './fill.ts';
import { focusAngleOf } from './focus.ts';
import { createWallLabels } from './labels.ts';
import { computeWallLayout } from './layout.ts';
import type { WallLayout, WallTrack } from './layout.ts';
import { planCoverLoads, viewAngleFromRotation, wrapAngle } from './load-queue.ts';
import { pickInstance } from './pick.ts';
import type { WallPick } from './pick.ts';
import { coverSourceUrl, createCoverAtlas } from './texture.ts';
import type { CoverAtlas } from './texture.ts';

export const FOCUS_CHANGE_EVENT = 'wall:focuschange';

export interface FocusInfo {
  index: number;
  title: string;
  artist: string;
}

export interface MountWallOptions {
  onPick?: (pick: WallPick) => void;
  onPlayNext?: (pick: Extract<WallPick, { kind: 'track' }>) => void;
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
      background: linear-gradient(to top, rgb(0 0 0 / 0.9) 0%, rgb(0 0 0 / 0.66) 16%, rgb(0 0 0 / 0.32) 34%, rgb(0 0 0 / 0.08) 48%, transparent 60%);
      pointer-events: none;
      transform-origin: 0 0;
      backface-visibility: hidden;
      will-change: transform, opacity;
    }
    .wall-card-label__meta {
      position: absolute;
      right: 18px;
      bottom: 16px;
      left: 18px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      min-width: 0;
    }
    .wall-card-label__title {
      overflow: hidden;
      color: #ffffff;
      font-size: 18px;
      font-weight: 600;
      line-height: 1.3;
      letter-spacing: 0.015em;
      white-space: nowrap;
      text-overflow: ellipsis;
      text-shadow: 0 1px 2px rgb(0 0 0 / 0.55), 0 6px 18px rgb(0 0 0 / 0.35);
    }
    .wall-card-label__artist {
      overflow: hidden;
      color: rgb(226 232 240 / 0.72);
      font-size: 11.5px;
      font-weight: 500;
      line-height: 1.35;
      letter-spacing: 0.06em;
      white-space: nowrap;
      text-overflow: ellipsis;
      text-shadow: 0 1px 3px rgb(0 0 0 / 0.55);
    }
    .wall-card-menu {
      position: fixed;
      z-index: 40;
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 196px;
      max-width: min(260px, calc(100vw - 16px));
      padding: 8px;
      border: 1px solid rgb(255 255 255 / 0.11);
      border-radius: 14px;
      background: rgb(13 17 25 / 0.94);
      box-shadow: 0 18px 46px rgb(0 0 0 / 0.58), 0 1px 0 rgb(255 255 255 / 0.05) inset;
      backdrop-filter: blur(20px) saturate(145%);
      -webkit-backdrop-filter: blur(20px) saturate(145%);
      color: #eef1f7;
      font-family: system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
      pointer-events: auto;
    }
    .wall-card-menu[hidden] { display: none; }
    .wall-card-menu__title {
      overflow: hidden;
      padding: 5px 8px 4px;
      color: rgb(238 241 247 / 0.62);
      font-size: 11px;
      line-height: 1.35;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .wall-card-menu__action {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      padding: 9px 10px;
      border: 0;
      border-radius: 9px;
      appearance: none;
      background: rgb(255 255 255 / 0.055);
      color: #eef1f7;
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      text-align: left;
    }
    .wall-card-menu__action:hover { background: rgb(255 255 255 / 0.11); }
    .wall-card-menu__action:focus-visible { outline: 2px solid #a9c6f5; outline-offset: 1px; }
    .wall-card-menu__action[data-unplayable='true'] { opacity: 0.5; }
  `;
  document.head.appendChild(style);
  return style;
}

export function mountWall(
  container: HTMLElement,
  initialTracks: readonly WallTrack[],
  options: MountWallOptions = {},
): WallProbe {
  const mountStartedAt = performance.now();
  const style = injectStyle();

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
  const cardMenu = document.createElement('div');
  cardMenu.className = 'wall-card-menu';
  cardMenu.setAttribute('role', 'menu');
  cardMenu.setAttribute('aria-label', '歌曲操作');
  cardMenu.hidden = true;
  const cardMenuTitle = document.createElement('div');
  cardMenuTitle.className = 'wall-card-menu__title';
  cardMenuTitle.setAttribute('aria-hidden', 'true');
  const cardMenuAction = document.createElement('button');
  cardMenuAction.type = 'button';
  cardMenuAction.className = 'wall-card-menu__action';
  cardMenuAction.setAttribute('role', 'menuitem');
  cardMenuAction.textContent = '下一首播放';
  cardMenu.append(cardMenuTitle, cardMenuAction);
  container.appendChild(cardMenu);
  let cardMenuPick: Extract<WallPick, { kind: 'track' }> | null = null;
  let cardMenuReturnFocus: HTMLElement | null = null;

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
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onWindowPointerDown);
      if (hasWall) {
        scene.remove(cards.group);
        atlas.dispose();
        cards.dispose();
      }
      renderer.dispose();
      renderer.domElement.remove();
      cardMenu.remove();
      style.remove();
      if (window.__wallProbe === probe) delete window.__wallProbe;
    },
  };

  function onResize(): void {
    closeCardMenu();
    const nextWidth = container.clientWidth || window.innerWidth;
    const nextHeight = container.clientHeight || window.innerHeight;
    renderer.setSize(nextWidth, nextHeight);
    camera.aspect = nextWidth / nextHeight;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    updateLabels();
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && cardMenuPick !== null) {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeCardMenu(true);
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setFocusAt(focusIndex + (event.key === 'ArrowRight' ? 1 : -1));
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    closeCardMenu();
    const pick = pickAt(event.clientX, event.clientY);
    if (pick.kind !== 'missing') {
      cards.ripple.center.copy(lastHitPoint);
      cards.ripple.time.value = 0;
      probe.rippleTime = 0;
      if (pick.kind === 'track') {
        setFocusAt(pick.index);
        options.onPick?.(pick);
      }
    }
  }

  let lastHitPoint = new THREE.Vector3();

  function pickAt(clientX: number, clientY: number): WallPick {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(cards.mesh, false);
    if (hits.length === 0) return { kind: 'missing' };
    lastHitPoint = hits[0].point.clone();
    return pickInstance(layout, hits[0].instanceId);
  }

  function closeCardMenu(restoreFocus = false): void {
    if (cardMenuPick === null && cardMenu.hidden) return;
    const shouldRestore = restoreFocus && cardMenu.contains(document.activeElement);
    const returnFocus = cardMenuReturnFocus;
    cardMenuPick = null;
    cardMenu.hidden = true;
    cardMenuReturnFocus = null;
    if (shouldRestore) returnFocus?.focus({ preventScroll: true });
  }

  function onContextMenu(event: MouseEvent): void {
    const pick = pickAt(event.clientX, event.clientY);
    if (pick.kind !== 'track') {
      closeCardMenu();
      return;
    }
    event.preventDefault();
    if (cardMenu.hidden) {
      cardMenuReturnFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    cardMenuPick = pick;
    cardMenuTitle.textContent = `${pick.track.title} · ${pick.track.artist}`;
    cardMenuAction.setAttribute('aria-label', `下一首播放：${pick.track.title}`);
    cardMenuAction.dataset.unplayable = pick.track.playable === true ? 'false' : 'true';
    cardMenu.hidden = false;
    const menuRect = cardMenu.getBoundingClientRect();
    const left = Math.min(
      window.innerWidth - menuRect.width - 8,
      Math.max(8, event.clientX + 8),
    );
    const top = Math.min(
      window.innerHeight - menuRect.height - 8,
      Math.max(8, event.clientY + 8),
    );
    cardMenu.style.left = `${left}px`;
    cardMenu.style.top = `${top}px`;
    cardMenuAction.focus({ preventScroll: true });
  }

  function onWindowPointerDown(event: PointerEvent): void {
    if (!(event.target instanceof Node) || !cardMenu.contains(event.target)) {
      closeCardMenu();
    }
  }

  function onCardMenuAction(): void {
    if (cardMenuPick !== null) options.onPlayNext?.(cardMenuPick);
    closeCardMenu(true);
  }

  rebuildTracks(initialTracks, true);
  renderer.domElement.title = '点击卡片播放，右键选择下一首播放';
  cardMenuAction.addEventListener('click', onCardMenuAction);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('pointerdown', onWindowPointerDown);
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
