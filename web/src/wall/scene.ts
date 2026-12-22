import * as THREE from 'three';
import { COVER_DEPTH, createCards } from './cards.ts';
import type { WallCards } from './cards.ts';
import { minimumWallColumns } from './fill.ts';
import { focusAngleOf } from './focus.ts';
import { createWallLabels } from './labels.ts';
import { computeWallLayout } from './layout.ts';
import type { WallLayout, WallTrack } from './layout.ts';
import { planCoverLoads, viewAngleFromRotation, wrapAngle } from './load-queue.ts';
import { pickInstance } from './pick.ts';
import type { WallPick } from './pick.ts';
import {
  decayRoamVelocity,
  dragExceededThreshold,
  dragRotationDelta,
  releaseColumnVelocity,
  roamRadiansPerPixel,
  wheelAxisPixels,
  wheelColumnVelocity,
} from './roam.ts';
import type { RoamSample } from './roam.ts';
import { coverSourceUrl, createCoverAtlas } from './texture.ts';
import type { CoverAtlas } from './texture.ts';
import {
  FOCUS_TRANSITION_MS,
  alignFocusPose,
  focusAlignmentRampAt,
  focusAdvanceAt,
  focusAngleAt,
  focusHeightOffsetAt,
  focusScaleAt,
  focusTransitionProgress,
  settleFocusAlignments,
  settleFocusWeights,
  shortestAngleDelta,
} from './transition.ts';
import type { FocusAlignments, FocusWeights } from './transition.ts';

export const FOCUS_CHANGE_EVENT = 'wall:focuschange';

export interface FocusInfo {
  index: number;
  title: string;
  artist: string;
}

export interface MountWallOptions {
  onPick?: (pick: WallPick) => void;
}

export interface WallProbe {
  buildMs: number;
  cardCount: number;
  trackCount: number;
  fillCount: number;
  labelCount: number;
  angle: number;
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
  transitioning: boolean;
  transitionProgress: number;
  transitionMs: number;
  focusVisible: boolean;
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
    .wall-host canvas {
      display: block;
      width: 100%;
      height: 100%;
      cursor: grab;
      touch-action: none;
    }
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
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = reducedMotionQuery.matches;
  let focusWeights: FocusWeights = new Map();
  let focusAlignments: FocusAlignments = new Map();
  let focusBrightnessAngle = 0;
  let roamVelocity = 0;
  let roamActive = false;
  let wheelLastAt = 0;
  let gesture: {
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    lastX: number;
    dragging: boolean;
    samples: RoamSample[];
  } | null = null;
  let focusTransition: {
    startedAt: number;
    durationMs: number;
    fromAlignments: FocusAlignments;
    fromWeights: FocusWeights;
    fromRotation: number;
    toRotation: number;
    fromFocusAngle: number;
    toFocusAngle: number;
    targetIndex: number | null;
  } | null = null;
  const focusGroupMatrix = new THREE.Matrix4();
  const focusLocalMatrix = new THREE.Matrix4();
  const focusWorldMatrix = new THREE.Matrix4();
  const focusPosition = new THREE.Vector3();
  const focusQuaternion = new THREE.Quaternion();
  const focusScale = new THREE.Vector3();
  const focusCorner = new THREE.Vector3();
  const focusEuler = new THREE.Euler();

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

  function applyRotationToUi(radians: number, loadCovers = true): void {
    const degrees = ((Math.round((radians * 180) / Math.PI) % 360) + 360) % 360;
    probe.angle = degrees;
    if (loadCovers) pumpIfAngleChanged();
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
      focusWeights,
      focusAngle: focusBrightnessAngle,
      focusAlignments,
    });
  }

  function isFocusVisible(
    poseIndex: number,
    weight: number,
    rotationY: number,
    alignments: FocusAlignments,
  ): boolean {
    const source = layout.poses[poseIndex];
    if (source === undefined) return false;
    const alignment = alignments.get(poseIndex) ?? 0;
    const pose = alignFocusPose(
      source,
      layout.radius,
      rotationY,
      alignment,
    );
    const scale = focusScaleAt(weight);
    const advance = focusAdvanceAt(weight);
    const depth = advance + COVER_DEPTH * scale;
    focusPosition.set(
      pose.x - Math.sin(pose.angle) * depth,
      pose.y + focusHeightOffsetAt(pose.y, Math.max(weight, alignment)),
      pose.z + Math.cos(pose.angle) * depth,
    );
    focusEuler.set(0, pose.rotationY, 0);
    focusQuaternion.setFromEuler(focusEuler);
    focusScale.set(scale, scale, scale);
    focusLocalMatrix.compose(focusPosition, focusQuaternion, focusScale);
    focusGroupMatrix.makeRotationY(rotationY);
    focusWorldMatrix.multiplyMatrices(focusGroupMatrix, focusLocalMatrix);
    for (const [unitX, unitY] of [
      [-0.5, 0.5],
      [0.5, 0.5],
      [0.5, -0.5],
      [-0.5, -0.5],
    ]) {
      focusCorner
        .set(unitX * layout.cardWidth, unitY * layout.cardHeight, 0)
        .applyMatrix4(focusWorldMatrix)
        .project(camera);
      if (
        focusCorner.z < -1 ||
        focusCorner.z > 1 ||
        Math.abs(focusCorner.x) > 1 ||
        Math.abs(focusCorner.y) > 1
      ) {
        return false;
      }
    }
    return true;
  }

  function applyFocusGeometry(
    weights: FocusWeights,
    brightnessAngle: number,
    alignments: FocusAlignments,
  ): void {
    focusWeights = weights;
    focusAlignments = alignments;
    focusBrightnessAngle = brightnessAngle;
    cards.setFocusWeights(weights, brightnessAngle, cards.group.rotation.y, alignments);
    probe.focusOutlined = cards.outlineVisible();
    let dominantIndex: number | null = null;
    let dominantWeight = 0;
    for (const [index, weight] of weights) {
      if (weight > dominantWeight) {
        dominantIndex = index;
        dominantWeight = weight;
      }
    }
    probe.focusVisible =
      dominantIndex !== null &&
      isFocusVisible(dominantIndex, dominantWeight, cards.group.rotation.y, alignments);
  }

  function currentRoamSensitivity(): number {
    return roamRadiansPerPixel(
      layout.angularStep,
      renderer.domElement.clientWidth || window.innerWidth,
    );
  }

  function stopRoamMotion(): void {
    roamVelocity = 0;
    wheelLastAt = 0;
  }

  function beginRoam(): void {
    roamActive = true;
    roamVelocity = 0;
    wheelLastAt = 0;
    focusTransition = null;
    probe.transitioning = false;
    probe.transitionProgress = 1;
    applyFocusGeometry(new Map(), cards.group.rotation.y, new Map());
    updateLabels();
  }

  function applyRoamRotation(deltaRadians: number): void {
    if (deltaRadians === 0) return;
    if (focusTransition !== null) {
      focusTransition = null;
      probe.transitioning = false;
      probe.transitionProgress = 1;
    }
    cards.group.rotation.y += deltaRadians;
    applyRotationToUi(cards.group.rotation.y);
    if (roamActive) {
      applyFocusGeometry(new Map(), cards.group.rotation.y, new Map());
    }
    updateLabels();
  }

  function settleRoam(): void {
    if (!roamActive) return;
    roamActive = false;
    stopRoamMotion();
    const rotation = wrapAngle(cards.group.rotation.y);
    cards.group.rotation.y = rotation;
    focusBrightnessAngle = rotation;
    applyRotationToUi(rotation);
    setFocusAt(nearestFocusIndex(rotation), true, true);
  }

  function setFocusAt(index: number, turn = true, animate = turn): void {
    stopRoamMotion();
    roamActive = false;
    const hasTracks = trackCount > 0;
    const next = hasTracks ? Math.max(0, Math.min(maxFocusIndex, index)) : 0;
    const previous = focusIndex;
    const pose = layout.poses[next];
    const valid = hasTracks && pose !== undefined && !pose.fill && pose.track !== null;
    if (animate && next === previous && focusTransition !== null) return;
    const settledAtSame =
      valid &&
      next === previous &&
      (focusWeights.get(next) ?? 0) >= 0.9999 &&
      Math.abs(shortestAngleDelta(cards.group.rotation.y, focusAngleOf(pose))) < 0.0001;

    if (animate && valid && !settledAtSame && !reducedMotion) {
      const now = performance.now();
      const fromRotation = cards.group.rotation.y;
      const toRotation = turn
        ? fromRotation + shortestAngleDelta(fromRotation, focusAngleOf(pose))
        : fromRotation;
      focusIndex = next;
      focusTransition = {
        startedAt: now,
        durationMs: FOCUS_TRANSITION_MS,
        fromAlignments: new Map(focusAlignments),
        fromWeights: new Map(focusWeights),
        fromRotation,
        toRotation,
        fromFocusAngle: focusBrightnessAngle,
        toFocusAngle: pose.angle,
        targetIndex: next,
      };
      probe.transitioning = true;
      probe.transitionProgress = 0;
      probe.transitionMs = 0;
    } else {
      focusIndex = next;
      focusTransition = null;
      focusAlignments = new Map();
      if (turn && valid) cards.group.rotation.y = focusAngleOf(pose);
      const weights: FocusWeights = valid ? new Map([[next, 1]]) : new Map();
      applyFocusGeometry(
        weights,
        valid ? pose.angle : cards.group.rotation.y,
        focusAlignments,
      );
      probe.transitioning = false;
      probe.transitionProgress = 1;
    }

    if (focusTransition !== null) {
      applyFocusGeometry(focusWeights, focusBrightnessAngle, focusAlignments);
    }
    applyRotationToUi(cards.group.rotation.y);
    probe.focusIndex = next;
    probe.focusTitle = hasTracks ? (pose?.track?.title ?? '') : '';
    probe.focusArtist = hasTracks ? (pose?.track?.artist ?? '') : '';
    probe.focusAngle = pose?.angle ?? 0;
    updateLabels();
    window.dispatchEvent(
      new CustomEvent<FocusInfo>(FOCUS_CHANGE_EVENT, {
        detail: { index: next, title: probe.focusTitle, artist: probe.focusArtist },
      }),
    );
  }

  function advanceFocusTransition(now: number): boolean {
    if (focusTransition === null) return false;
    const elapsed = Math.max(0, now - focusTransition.startedAt);
    const progress = focusTransitionProgress(elapsed, focusTransition.durationMs);
    const nextWeights = settleFocusWeights(
      focusTransition.fromWeights,
      focusTransition.targetIndex,
      progress,
    );
    const nextAlignments = settleFocusAlignments(
      focusTransition.fromWeights,
      focusTransition.fromAlignments,
      focusTransition.targetIndex,
      progress,
      focusAlignmentRampAt(elapsed),
    );
    const rotation = focusAngleAt(
      focusTransition.fromRotation,
      focusTransition.toRotation,
      progress,
    );
    cards.group.rotation.y = rotation;
    const brightnessAngle = focusAngleAt(
      focusTransition.fromFocusAngle,
      focusTransition.toFocusAngle,
      progress,
    );
    applyFocusGeometry(nextWeights, brightnessAngle, nextAlignments);
    applyRotationToUi(rotation, false);
    probe.transitionProgress = progress;
    updateLabels();

    if (elapsed >= focusTransition.durationMs) {
      const completed = focusTransition;
      const finalWeights: FocusWeights =
        completed.targetIndex === null
          ? new Map()
          : new Map([[completed.targetIndex, 1]]);
      cards.group.rotation.y = completed.toRotation;
      focusAlignments = new Map();
      applyFocusGeometry(finalWeights, completed.toFocusAngle, focusAlignments);
      applyRotationToUi(completed.toRotation);
      probe.transitioning = false;
      probe.transitionProgress = 1;
      probe.transitionMs = Math.round(elapsed);
      focusTransition = null;
      updateLabels();
    }
    return true;
  }

  function rebuildTracks(nextTracks: readonly WallTrack[], initial: boolean): void {
    if (disposed) return;
    cancelGesture();
    stopRoamMotion();
    roamActive = false;
    const startedAt = initial ? mountStartedAt : performance.now();
    const preservedRotation = hasWall ? cards.group.rotation.y : 0;
    const previousFocus = focusIndex;
    focusTransition = null;
    focusWeights = new Map();
    focusAlignments = new Map();
    focusBrightnessAngle = preservedRotation;
    probe.transitioning = false;
    probe.transitionProgress = 1;
    probe.transitionMs = 0;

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
    transitioning: false,
    transitionProgress: 1,
    transitionMs: 0,
    focusVisible: false,
    setAngle(degrees: number) {
      stopRoamMotion();
      roamActive = false;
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
      cancelGesture();
      stopRoamMotion();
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
      renderer.domElement.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      reducedMotionQuery.removeEventListener('change', onReducedMotionChange);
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

  function onReducedMotionChange(event: MediaQueryListEvent): void {
    reducedMotion = event.matches;
    if (!reducedMotion) return;
    if (focusTransition !== null) {
      focusTransition.startedAt = performance.now() - focusTransition.durationMs;
    }
    if (roamActive && gesture?.dragging !== true) {
      stopRoamMotion();
      settleRoam();
    }
  }

  function shouldIgnoreWallNavigationKey(event: KeyboardEvent): boolean {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return true;
    }
    if (document.querySelector('[role="dialog"]') !== null) return true;
    if (!(event.target instanceof Element)) return false;
    return (
      event.target.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
          '[role="slider"], [role="spinbutton"], [role="textbox"], [role="combobox"], [role="listbox"]',
      ) !== null
    );
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (gesture?.dragging === true) return;
    if (shouldIgnoreWallNavigationKey(event)) return;
    event.preventDefault();
    setFocusAt(focusIndex + (event.key === 'ArrowRight' ? 1 : -1));
  }

  function cancelGesture(): void {
    const active = gesture;
    if (active === null) return;
    gesture = null;
    if (renderer.domElement.hasPointerCapture(active.pointerId)) {
      renderer.domElement.releasePointerCapture(active.pointerId);
    }
    renderer.domElement.style.cursor = '';
  }

  function pickCardAt(clientX: number, clientY: number): boolean {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(cards.mesh, false);
    if (hits.length === 0) return false;
    const pick = pickInstance(layout, hits[0].instanceId);
    if (pick.kind !== 'track') return false;
    setFocusAt(pick.index);
    options.onPick?.(pick);
    return true;
  }

  function onPointerDown(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0 || gesture !== null) return;
    stopRoamMotion();
    const now = performance.now();
    gesture = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      dragging: false,
      samples: [{ x: event.clientX, at: now }],
    };
  }

  function finishGesture(
    clientX: number,
    clientY: number,
    now: number,
    cancelled: boolean,
  ): void {
    const active = gesture;
    if (active === null) return;
    gesture = null;
    if (renderer.domElement.hasPointerCapture(active.pointerId)) {
      renderer.domElement.releasePointerCapture(active.pointerId);
    }
    renderer.domElement.style.cursor = '';
    if (active.dragging) {
      if (!cancelled) {
        const step = clientX - active.lastX;
        if (step !== 0) {
          applyRoamRotation(dragRotationDelta(step, currentRoamSensitivity()));
        }
        active.lastX = clientX;
      }
      if (cancelled || reducedMotion) {
        settleRoam();
        return;
      }
      active.samples.push({ x: clientX, at: now });
      const width = renderer.domElement.clientWidth || window.innerWidth;
      roamVelocity = releaseColumnVelocity(active.samples, width, now);
      if (roamVelocity === 0) settleRoam();
      return;
    }
    if (cancelled) {
      if (roamActive && roamVelocity === 0) settleRoam();
      return;
    }
    const picked = pickCardAt(clientX, clientY);
    if (!picked && roamActive && roamVelocity === 0) settleRoam();
  }

  function onPointerMove(event: PointerEvent): void {
    const active = gesture;
    if (active === null || event.pointerId !== active.pointerId) return;
    const now = performance.now();
    if (active.pointerType === 'mouse' && (event.buttons & 1) === 0) {
      finishGesture(event.clientX, event.clientY, now, true);
      return;
    }
    if (!active.dragging) {
      const dx = event.clientX - active.startX;
      const dy = event.clientY - active.startY;
      if (!dragExceededThreshold(dx, dy)) return;
      active.dragging = true;
      active.lastX = active.startX;
      if (renderer.domElement.hasPointerCapture(active.pointerId) === false) {
        renderer.domElement.setPointerCapture(event.pointerId);
      }
      renderer.domElement.style.cursor = 'grabbing';
      beginRoam();
    }
    const step = event.clientX - active.lastX;
    if (step !== 0) {
      applyRoamRotation(dragRotationDelta(step, currentRoamSensitivity()));
    }
    active.lastX = event.clientX;
    active.samples.push({ x: event.clientX, at: now });
    if (active.samples.length > 16) active.samples.shift();
  }

  function onPointerUp(event: PointerEvent): void {
    if (gesture?.pointerId !== event.pointerId) return;
    finishGesture(event.clientX, event.clientY, performance.now(), false);
  }

  function onPointerCancel(event: PointerEvent): void {
    if (gesture?.pointerId !== event.pointerId) return;
    finishGesture(event.clientX, event.clientY, performance.now(), true);
  }

  function onWindowBlur(): void {
    const active = gesture;
    if (active === null) return;
    finishGesture(active.lastX, active.startY, performance.now(), true);
  }

  function onWheel(event: WheelEvent): void {
    if (event.ctrlKey || gesture?.dragging === true) return;
    const pixels = wheelAxisPixels(event.deltaX, event.deltaY, event.deltaMode);
    if (pixels === 0) return;
    const sensitivity = currentRoamSensitivity();
    if (sensitivity === 0) return;
    event.preventDefault();
    if (!roamActive) beginRoam();
    applyRoamRotation(pixels * sensitivity);
    if (reducedMotion) {
      settleRoam();
      return;
    }
    const now = performance.now();
    const elapsedMs = wheelLastAt === 0 ? 32 : Math.min(100, Math.max(4, now - wheelLastAt));
    wheelLastAt = now;
    const width = renderer.domElement.clientWidth || window.innerWidth;
    roamVelocity = wheelColumnVelocity(roamVelocity, pixels, elapsedMs, width);
  }

  rebuildTracks(initialTracks, true);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', onKeyDown);
  reducedMotionQuery.addEventListener('change', onReducedMotionChange);
  const frame = (): void => {
    if (disposed) return;
    const now = performance.now();
    const deltaMs = Math.min(Math.max(0, now - lastFrameAt), 100);
    lastFrameAt = now;
    if (gesture?.dragging !== true) {
      if (roamVelocity !== 0) {
        const step = decayRoamVelocity(roamVelocity, deltaMs / 1000);
        roamVelocity = step.velocity;
        if (step.deltaColumns !== 0) {
          applyRoamRotation(step.deltaColumns * layout.angularStep);
        }
        if (roamVelocity === 0) settleRoam();
      } else if (roamActive && gesture === null && now - wheelLastAt >= 120) {
        settleRoam();
      }
    }
    advanceFocusTransition(now);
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
