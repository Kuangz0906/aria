import * as THREE from 'three';
import { exponentialSmooth, parallaxAngles, smoothAngles, SMOOTH_TAU_MS } from './camera.ts';
import type { CameraAngles, ParallaxIntensity, ParallaxOffset } from './camera.ts';
import { createCards } from './cards.ts';
import type { WallCards } from './cards.ts';
import { minimumWallColumns, WALL_ROWS } from './fill.ts';
import { focusAngleOf } from './focus.ts';
import { attachPointerParallax, attachRoamInput } from './input.ts';
import { createWallLabels } from './labels.ts';
import { computeWallLayout } from './layout.ts';
import type { WallLayout, WallTrack } from './layout.ts';
import { planCoverLoads, viewAngleFromRotation, wrapAngle } from './load-queue.ts';
import {
  clampScroll,
  followOffset,
  INERTIA_TAU_MS,
  ROTATION_DRAG_SCALE,
  ROTATION_WHEEL_SCALE,
  SCROLL_DRAG_SCALE,
  SCROLL_WHEEL_SCALE,
  scrollLimitFor,
  stepInertia,
} from './roam.ts';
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
  parallaxIntensity?: number;
}

export interface WallProbe {
  buildMs: number;
  rows: number;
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
  parallaxYaw: number;
  parallaxPitch: number;
  parallaxIntensity: number;
  wallOffsetX: number;
  wallOffsetY: number;
  scrollOffset: number;
  scrollLimit: number;
  roamRotation: number;
  dragging: boolean;
  setParallaxIntensity: (intensity: ParallaxIntensity) => void;
  setPointer: (offset: ParallaxOffset) => void;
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
    .wall-host canvas { display: block; width: 100%; height: 100%; touch-action: none; }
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
  const MAX_LOAD_HALF_COLUMNS = Math.max(2, Math.round(100 / WALL_ROWS));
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
  const baseQuaternion = new THREE.Quaternion();
  const parallaxQuaternion = new THREE.Quaternion();
  const parallaxEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  let targetOffset: ParallaxOffset = { x: 0, y: 0 };
  let currentAngles: CameraAngles = { yaw: 0, pitch: 0 };
  let parallaxIntensity = options.parallaxIntensity ?? 1;
  let focusRotation = 0;
  let roamRotation = 0;
  let rotationVelocity = 0;
  let scrollOffset = 0;
  let scrollVelocity = 0;
  let scrollLimit = 0;
  let followX = 0;
  let followY = 0;
  let dragging = false;
  let lastDragAt = 0;

  function totalRotation(): number {
    return focusRotation + roamRotation;
  }

  function applyWallTransform(): void {
    cards.group.rotation.y = totalRotation();
    cards.group.position.set(followX, followY + scrollOffset, 0);
  }

  function clampVelocity(value: number): number {
    return Math.max(-6, Math.min(6, value));
  }

  function onDrag(dx: number, dy: number): void {
    const now = performance.now();
    const deltaMs = lastDragAt === 0 ? 16 : Math.max(1, Math.min(100, now - lastDragAt));
    lastDragAt = now;
    const rotationDelta = -dx * ROTATION_DRAG_SCALE;
    const scrollDelta = -dy * SCROLL_DRAG_SCALE;
    roamRotation += rotationDelta;
    scrollOffset = clampScroll(scrollOffset + scrollDelta, scrollLimit);
    rotationVelocity = clampVelocity(rotationDelta / (deltaMs / 1000));
    scrollVelocity = clampVelocity(scrollDelta / (deltaMs / 1000));
  }

  function onWheel(deltaX: number, deltaY: number): void {
    rotationVelocity = clampVelocity(rotationVelocity - deltaX * ROTATION_WHEEL_SCALE);
    scrollVelocity = clampVelocity(scrollVelocity - deltaY * SCROLL_WHEEL_SCALE);
  }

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
      viewAngle: viewAngleFromRotation(totalRotation()),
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
    const angle = totalRotation();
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

  function applyParallax(deltaMs: number): void {
    if (parallaxIntensity === 0) {
      currentAngles = { yaw: 0, pitch: 0 };
    } else {
      const target = parallaxAngles(targetOffset, parallaxIntensity);
      currentAngles = smoothAngles(currentAngles, target, deltaMs);
    }
    parallaxEuler.set(currentAngles.pitch, currentAngles.yaw, 0);
    parallaxQuaternion.setFromEuler(parallaxEuler);
    camera.quaternion.copy(baseQuaternion).multiply(parallaxQuaternion);
    camera.updateMatrixWorld();
    probe.parallaxYaw = currentAngles.yaw;
    probe.parallaxPitch = currentAngles.pitch;
  }

  function onPointerMove(offset: ParallaxOffset): void {
    targetOffset = offset;
  }

  function onPointerLeave(): void {
    targetOffset = { x: 0, y: 0 };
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
      rotationY: totalRotation(),
      offsetX: followX,
      offsetY: followY + scrollOffset,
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
      focusRotation = focusAngleOf(pose);
      applyWallTransform();
      applyRotationToUi(totalRotation());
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
    const preservedRotation = hasWall ? totalRotation() : 0;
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
    layout = computeWallLayout(nextTracks, {
      rows: WALL_ROWS,
      minimumColumns: minimumWallColumns(nextTracks.length),
    });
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
    baseQuaternion.copy(camera.quaternion);
    camera.updateMatrixWorld();

    focusRotation = preservedRotation;
    roamRotation = 0;
    rotationVelocity = 0;
    scrollVelocity = 0;
    scrollLimit = scrollLimitFor(layout.rows, layout.cardHeight, layout.rowGap, camera.fov, 3.2);
    scrollOffset = clampScroll(scrollOffset, scrollLimit);
    applyWallTransform();
    const degrees = ((Math.round((totalRotation() * 180) / Math.PI) % 360) + 360) % 360;
    probe.angle = degrees;

    probe.rows = layout.rows;
    probe.scrollLimit = scrollLimit;
    probe.scrollOffset = scrollOffset;
    probe.roamRotation = roamRotation;
    probe.wallOffsetX = followX;
    probe.wallOffsetY = followY + scrollOffset;
    probe.dragging = dragging;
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
    rows: 0,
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
    parallaxYaw: 0,
    parallaxPitch: 0,
    parallaxIntensity: parallaxIntensity,
    wallOffsetX: 0,
    wallOffsetY: 0,
    scrollOffset: 0,
    scrollLimit: 0,
    roamRotation: 0,
    dragging: false,
    setParallaxIntensity(intensity: ParallaxIntensity): void {
      parallaxIntensity = intensity;
      probe.parallaxIntensity = intensity;
    },
    setPointer(offset: ParallaxOffset): void {
      onPointerMove(offset);
    },
    setAngle(degrees: number) {
      const radians = (degrees * Math.PI) / 180;
      focusRotation = radians;
      roamRotation = 0;
      rotationVelocity = 0;
      scrollVelocity = 0;
      applyWallTransform();
      applyRotationToUi(totalRotation());
      setFocusAt(nearestFocusIndex(totalRotation()), false);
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
      detachParallax();
      detachRoam();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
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

  function onTap(event: PointerEvent): void {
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
      const pick = pickInstance(layout, hits[0].instanceId);
      if (pick.kind === 'track') {
        setFocusAt(pick.index);
        options.onPick?.(pick);
      }
    }
  }

  rebuildTracks(initialTracks, true);
  const detachParallax = attachPointerParallax(renderer.domElement, onPointerMove, onPointerLeave);
  const detachRoam = attachRoamInput(renderer.domElement, {
    onDrag,
    onTap,
    onWheel,
    onDragStart: () => {
      dragging = true;
      lastDragAt = 0;
      probe.dragging = true;
    },
    onDragEnd: () => {
      dragging = false;
      lastDragAt = 0;
      probe.dragging = false;
    },
  });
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
    applyParallax(deltaMs);

    const previousRotation = totalRotation();
    const previousFollowX = followX;
    const previousFollowY = followY;
    const previousScroll = scrollOffset;

    if (parallaxIntensity === 0) {
      followX = 0;
      followY = 0;
    } else {
      const target = followOffset(targetOffset, parallaxIntensity);
      followX = exponentialSmooth(followX, target.x, deltaMs, SMOOTH_TAU_MS);
      followY = exponentialSmooth(followY, target.y, deltaMs, SMOOTH_TAU_MS);
    }

    if (!dragging) {
      const rotationStep = stepInertia(roamRotation, rotationVelocity, deltaMs, INERTIA_TAU_MS);
      roamRotation = rotationStep.value;
      rotationVelocity = rotationStep.velocity;
      const scrollStep = stepInertia(scrollOffset, scrollVelocity, deltaMs, INERTIA_TAU_MS);
      scrollOffset = clampScroll(scrollStep.value, scrollLimit);
      scrollVelocity = scrollStep.velocity;
    }

    applyWallTransform();

    const rotationChanged = Math.abs(totalRotation() - previousRotation) > 0.001;
    if (rotationChanged) applyRotationToUi(totalRotation());
    if (
      rotationChanged ||
      Math.abs(followX - previousFollowX) > 0.001 ||
      Math.abs(followY - previousFollowY) > 0.001 ||
      Math.abs(scrollOffset - previousScroll) > 0.001
    ) {
      updateLabels();
    }

    probe.wallOffsetX = followX;
    probe.wallOffsetY = followY + scrollOffset;
    probe.scrollOffset = scrollOffset;
    probe.scrollLimit = scrollLimit;
    probe.roamRotation = roamRotation;
    probe.dragging = dragging;

    renderer.render(scene, camera);
    frameHandle = requestAnimationFrame(frame);
  };
  frameHandle = requestAnimationFrame(frame);
  window.__wallProbe = probe;
  return probe;
}
