import * as THREE from 'three';
import { COVER_DEPTH, createCards } from './cards.ts';
import type { WallCards } from './cards.ts';
import {
  DecodedCoverCache,
  coverCacheKey,
  planCoverCacheRestores,
  viewAngleForCoverCache,
} from './cover-cache.ts';
import { minimumWallColumns } from './fill.ts';
import { focusAngleOf } from './focus.ts';
import { wallNavigationStep } from './keyboard.ts';
import { createWallLabels } from './labels.ts';
import { computeWallLayout } from './layout.ts';
import type { WallLayout, WallPose, WallTrack } from './layout.ts';
import { planCoverLoads, viewAngleFromRotation, wrapAngle } from './load-queue.ts';
import { pickInstance } from './pick.ts';
import type { WallPick } from './pick.ts';
import {
  WALL_REFLOW_MS,
  buildReflowStarts,
  cloneWallPose,
  interpolateReflowPose,
  reflowProgress,
  reflowScaleAt,
} from './reflow.ts';
import {
  ROAM_SPRING_OMEGA,
  clampRoamVelocity,
  dragExceededThreshold,
  dragRotationDelta,
  predictedRoamColumns,
  releaseColumnVelocity,
  roamRadiansPerPixel,
  stepRoamSpring,
  wheelAxisPixels,
  wheelColumnVelocity,
} from './roam.ts';
import type { RoamSample } from './roam.ts';
import {
  DETAIL_TEXTURE_LAYERS,
  DETAIL_TEXTURE_TILE,
  coverSourceUrl,
  createCoverAtlas,
  createDetailCoverArray,
} from './texture.ts';
import type { CoverAtlas, DetailCoverArray } from './texture.ts';
import {
  FOCUS_TRANSITION_MS,
  FOCUS_WEIGHT_EPSILON,
  focusAdvanceAt,
  focusAngleAt,
  focusHeightOffsetAt,
  focusScaleAt,
  focusTransitionProgress,
  growFocusWeight,
  settleFocusWeights,
  shortestAngleDelta,
} from './transition.ts';
import type { FocusWeights } from './transition.ts';

export const FOCUS_CHANGE_EVENT = 'wall:focuschange';

export interface FocusInfo {
  index: number;
  title: string;
  artist: string;
}

export interface MountWallOptions {
  onPick?: (pick: WallPick) => void;
}

export interface SetTracksOptions {
  animate?: boolean;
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
  detailCoverLoaded: number;
  detailCoverFailed: number;
  placeholderCount: number;
  coverQueue: number;
  detailCoverQueue: number;
  heroCoverIndex: number | null;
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
  roamPhase: 'idle' | 'drag' | 'settling';
  roamTargetIndex: number | null;
  roamVelocity: number;
  roamReleaseVelocity: number;
  dragInputSamples: number;
  dragBatchFrames: number;
  reflowing: boolean;
  reflowProgress: number;
  lastReflowMs: number;
  reflowDurationMs: number;
  reflowFrames: number;
  coversRestoredOnReflow: number;
  focusCoverAvailable: boolean;
  trackIds: string[];
  setAngle: (degrees: number) => void;
  setTracks: (tracks: readonly WallTrack[], options?: SetTracksOptions) => void;
  dispose: () => void;
}

declare global {
  interface Window {
    __wallProbe?: WallProbe;
  }
}

const STYLE_ID = 'wall-layout-style';

function pointerEventTime(event: PointerEvent, fallback: number): number {
  const stamp = event.timeStamp;
  return Number.isFinite(stamp) && stamp > 0 && Math.abs(stamp - fallback) <= 250
    ? stamp
    : fallback;
}

function coalescedPointerEvents(event: PointerEvent): PointerEvent[] {
  if (typeof event.getCoalescedEvents !== 'function') return [event];
  let coalesced: PointerEvent[];
  try {
    coalesced = [...event.getCoalescedEvents()].filter(
      (sample) => sample.pointerId === event.pointerId,
    );
  } catch {
    return [event];
  }
  if (coalesced.length === 0) return [event];
  const last = coalesced[coalesced.length - 1];
  if (last.clientX === event.clientX && last.clientY === event.clientY) return coalesced;
  return [...coalesced, event];
}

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
  const MAX_DETAIL_CONCURRENT = 2;
  const MAX_LOAD_HALF_COLUMNS = 20;
  const MAX_BASE_CACHE_ENTRIES = 256;
  const DETAIL_LOAD_HALF_COLUMNS = 6;
  const DETAIL_QUIET_MS = 100;
  const DETAIL_FLUSH_MS = 32;
  const HERO_FOCUS_DELAY_MS = 24;
  const HERO_IMAGE_CACHE_SIZE = 12;
  const MAX_ROAM_SAMPLES = 120;
  const PUMP_ANGLE_STEP = (6 * Math.PI) / 180;
  const ATLAS_FLUSH_MS = 300;

  let layout!: WallLayout;
  let atlas!: CoverAtlas;
  let detailCovers!: DetailCoverArray;
  let cards!: WallCards;
  let hasWall = false;
  let loaded = new Set<number>();
  let failed = new Set<number>();
  let inFlight = new Set<number>();
  let detailLoaded = new Set<number>();
  let detailFailed = new Set<number>();
  let detailInFlight = new Set<number>();
  let heroLoadedIndex: number | null = null;
  let heroRequest: { index: number; image: HTMLImageElement; token: number } | null = null;
  let heroFailed = new Set<number>();
  const heroImageCache = new Map<number, HTMLImageElement>();
  const decodedBaseCovers = new DecodedCoverCache<HTMLImageElement>(MAX_BASE_CACHE_ENTRIES);
  let heroToken = 0;
  let heroFocusSince = 0;
  let lastAngleChangeAt = performance.now();
  let lastActivityRotation = Number.NaN;
  let detailPumpScheduled = true;
  const pendingImages = new Set<HTMLImageElement>();
  let pending = 0;
  let detailPending = 0;
  let generation = 0;
  let lastPumpAngle = Number.NaN;
  let disposed = false;
  let focusIndex = 0;
  let maxFocusIndex = 0;
  let trackCount = 0;
  let frameHandle = 0;
  let lastFrameAt = performance.now();
  let lastAtlasFlushAt = 0;
  let lastDetailFlushAt = 0;
  let pendingDragRadians = 0;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = reducedMotionQuery.matches;
  const EMPTY_FOCUS_WEIGHTS: FocusWeights = new Map();
  let focusWeights: FocusWeights = EMPTY_FOCUS_WEIGHTS;
  let focusBrightnessAngle = 0;
  let roamActive = false;
  let wheelLastAt = 0;
  let labelsDirty = false;
  let roamSpring: {
    targetIndex: number;
    targetRotation: number;
    offsetColumns: number;
    velocity: number;
    lastStepAt: number;
  } | null = null;
  let gesture: {
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    lastX: number;
    dragging: boolean;
    radiansPerPixel: number;
    samples: RoamSample[];
  } | null = null;
  let focusTransition: {
    startedAt: number;
    durationMs: number;
    fromWeights: FocusWeights;
    fromRotation: number;
    toRotation: number;
    fromFocusAngle: number;
    toFocusAngle: number;
    targetIndex: number | null;
    growInPlace: boolean;
  } | null = null;
  let reflow: {
    startedAt: number;
    durationMs: number;
    fromPoses: WallPose[];
    fromScales: Float32Array;
    renderPoses: WallPose[];
    renderScales: Float32Array;
    fromFocusAngle: number;
    toFocusAngle: number;
    frames: number;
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

  function rememberDetailImage(index: number, image: HTMLImageElement): void {
    heroImageCache.delete(index);
    heroImageCache.set(index, image);
    while (heroImageCache.size > HERO_IMAGE_CACHE_SIZE) {
      let removed = false;
      for (const candidate of [...heroImageCache.keys()]) {
        if (candidate === focusIndex) continue;
        heroImageCache.delete(candidate);
        removed = true;
        break;
      }
      if (!removed) break;
    }
  }

  function hydrateBaseCovers(viewAngle: number): number {
    const indexes = planCoverCacheRestores({
      poses: layout.poses,
      viewAngle,
      maxDistance: layout.angularStep * MAX_LOAD_HALF_COLUMNS,
      has: (key) => decodedBaseCovers.peek(key) !== undefined,
    });
    let restored = 0;
    for (const index of indexes) {
      const track = layout.poses[index]?.track;
      if (track === null || track === undefined) continue;
      const image = decodedBaseCovers.get(coverCacheKey(track.id, track.coverUrl));
      if (image === undefined) continue;
      const evicted = atlas.assign(index, image);
      if (evicted !== undefined) loaded.delete(evicted);
      loaded.add(index);
      atlas.opacity[index] = 1;
      if (index === focusIndex) probe.focusCoverAvailable = true;
      restored += 1;
    }
    if (restored > 0) {
      cards.cover.commit();
      atlas.flush();
      lastAtlasFlushAt = performance.now();
    }
    return restored;
  }

  function pumpBase(): void {
    if (disposed) return;
    const available = MAX_CONCURRENT - pending;
    if (available <= 0) return;
    const covered = inFlight.size === 0 ? loaded : new Set([...loaded, ...inFlight]);
    const focusPose = reflow === null ? undefined : layout.poses[focusIndex];
    const requests =
      reflow !== null
        ? planCoverLoads({
            poses: focusPose === undefined ? [] : [focusPose],
            viewAngle: focusPose?.angle ?? 0,
            loaded: covered,
            failed,
            limit: 1,
            tierOverride: 'small',
          })
        : planCoverLoads({
            poses: layout.poses,
            viewAngle: viewAngleFromRotation(cards.group.rotation.y),
            loaded: covered,
            failed,
            limit: available,
            maxDistance: layout.angularStep * MAX_LOAD_HALF_COLUMNS,
            tierOverride: 'small',
          });
    for (const request of requests) {
      const requestGeneration = generation;
      const image = new Image();
      image.decoding = 'async';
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
        void image
          .decode()
          .catch(() => undefined)
          .then(() => {
            if (requestGeneration !== generation || disposed) return;
            finish();
            const track = layout.poses[request.index]?.track;
            if (track !== null && track !== undefined) {
              decodedBaseCovers.set(coverCacheKey(track.id, request.coverUrl), image);
            }
            const evicted = atlas.assign(request.index, image);
            if (evicted !== undefined) loaded.delete(evicted);
            loaded.add(request.index);
            if (request.index === focusIndex) probe.focusCoverAvailable = true;
            if (reflow !== null && request.index === focusIndex) {
              atlas.opacity[request.index] = 1;
              atlas.flush();
              lastAtlasFlushAt = performance.now();
            }
            probe.coverLoaded = loaded.size;
            probe.placeholderCount = countPlaceholders();
            cards.cover.commit();
            pumpBase();
          });
      };
      image.onerror = (): void => {
        if (requestGeneration !== generation) return;
        finish();
        if (disposed) return;
        failed.add(request.index);
        probe.coverFailed = failed.size;
        probe.placeholderCount = countPlaceholders();
        pumpBase();
      };
      pendingImages.add(image);
      image.src = coverSourceUrl(request.coverUrl, 'small');
    }
  }

  function pumpDetail(): void {
    if (disposed) return;
    const available = MAX_DETAIL_CONCURRENT - detailPending;
    if (available <= 0) return;
    const covered = new Set([...detailLoaded, ...detailInFlight]);
    if (heroRequest !== null) covered.add(heroRequest.index);
    const requests = planCoverLoads({
      poses: layout.poses,
      viewAngle: viewAngleFromRotation(cards.group.rotation.y),
      loaded: covered,
      failed: detailFailed,
      limit: available,
      maxDistance: layout.angularStep * DETAIL_LOAD_HALF_COLUMNS,
      tierOverride: 'large',
    });
    for (const request of requests) {
      const requestGeneration = generation;
      const image = new Image();
      image.decoding = 'async';
      detailInFlight.add(request.index);
      detailPending += 1;
      probe.detailCoverQueue = detailPending;
      const finish = (): void => {
        if (requestGeneration !== generation) return;
        detailInFlight.delete(request.index);
        detailPending -= 1;
        probe.detailCoverQueue = detailPending;
        pendingImages.delete(image);
        image.onload = null;
        image.onerror = null;
      };
      image.onload = (): void => {
        if (requestGeneration !== generation) return;
        void image
          .decode()
          .catch(() => undefined)
          .then(() => {
            if (requestGeneration !== generation || disposed) return;
            finish();
            const evicted = detailCovers.assign(request.index, image);
            if (evicted !== undefined) detailLoaded.delete(evicted);
            detailLoaded.add(request.index);
            rememberDetailImage(request.index, image);
            probe.detailCoverLoaded = detailLoaded.size;
            cards.detail.commit();
            if (request.index === focusIndex) {
              cancelHeroRequest();
              showHeroImage(request.index, image);
            }
            requestDetailPump();
          });
      };
      image.onerror = (): void => {
        if (requestGeneration !== generation) return;
        finish();
        if (disposed) return;
        detailFailed.add(request.index);
        probe.detailCoverFailed = detailFailed.size;
        requestDetailPump();
      };
      pendingImages.add(image);
      image.src = coverSourceUrl(request.coverUrl, 'large');
    }
  }

  function pumpDetailIfQuiet(now: number): void {
    if (disposed || !detailPumpScheduled || reflow !== null) return;
    if (roamActive || now - lastAngleChangeAt < DETAIL_QUIET_MS) return;
    detailPumpScheduled = false;
    pumpDetail();
  }

  function requestDetailPump(): void {
    detailPumpScheduled = true;
    pumpDetailIfQuiet(performance.now());
  }

  function pump(): void {
    pumpBase();
    requestDetailPump();
  }

  function cancelHeroRequest(): void {
    heroToken += 1;
    const current = heroRequest;
    if (current === null) return;
    current.image.onload = null;
    current.image.onerror = null;
    current.image.src = '';
    pendingImages.delete(current.image);
    heroRequest = null;
  }

  function showHeroImage(index: number, image: HTMLImageElement): void {
    heroLoadedIndex = index;
    probe.heroCoverIndex = index;
    cards.hero.setImage(
      index,
      image,
      layout.poses[index]?.track?.playable === false ? 1 : 0,
    );
    applyFocusGeometry(focusWeights, focusBrightnessAngle);
  }

  function requestHeroForFocus(): void {
    if (disposed) return;
    const index = focusIndex;
    const pose = layout.poses[index];
    if (
      trackCount === 0 ||
      pose === undefined ||
      pose.fill ||
      pose.track === null ||
      pose.track.coverUrl === '' ||
      detailFailed.has(index) ||
      heroFailed.has(index)
    ) {
      cancelHeroRequest();
      return;
    }
    if (heroLoadedIndex === index || heroRequest?.index === index) return;
    cancelHeroRequest();
    const cached = heroImageCache.get(index);
    if (cached !== undefined) {
      showHeroImage(index, cached);
      return;
    }
    // A foreground request already downloading this cover will hand it to the
    // hero layer as soon as it decodes; avoid fetching the same URL twice.
    if (detailInFlight.has(index)) return;

    const coverUrl = pose.track.coverUrl;
    const requestGeneration = generation;
    const requestToken = ++heroToken;
    const image = new Image();
    image.decoding = 'async';
    heroRequest = { index, image, token: requestToken };
    const finish = (): void => {
      if (heroRequest?.image !== image) return;
      heroRequest = null;
      pendingImages.delete(image);
      image.onload = null;
      image.onerror = null;
    };
    image.onload = (): void => {
      if (requestGeneration !== generation || requestToken !== heroToken) return;
      void image
        .decode()
        .catch(() => undefined)
        .then(() => {
          if (
            disposed ||
            requestGeneration !== generation ||
            requestToken !== heroToken ||
            focusIndex !== index
          ) {
            return;
          }
          finish();
          rememberDetailImage(index, image);
          if (!detailLoaded.has(index)) {
            const evicted = detailCovers.assign(index, image);
            if (evicted !== undefined) detailLoaded.delete(evicted);
            detailLoaded.add(index);
            probe.detailCoverLoaded = detailLoaded.size;
            cards.detail.commit();
          }
          showHeroImage(index, image);
        });
    };
    image.onerror = (): void => {
      if (requestGeneration !== generation || requestToken !== heroToken) return;
      finish();
      heroFailed.add(index);
      if (!detailLoaded.has(index) && !detailFailed.has(index)) {
        detailFailed.add(index);
        probe.detailCoverFailed = detailFailed.size;
      }
    };
    pendingImages.add(image);
    image.src = coverSourceUrl(coverUrl, 'large');
  }

  function maybeRequestHeroForFocus(now: number): void {
    if (
      reflow !== null ||
      now - heroFocusSince < HERO_FOCUS_DELAY_MS ||
      heroRequest !== null ||
      heroLoadedIndex === focusIndex
    ) {
      return;
    }
    if ((focusWeights.get(focusIndex) ?? 0) < 0.02) return;
    requestHeroForFocus();
  }

  function pumpIfAngleChanged(): void {
    const angle = cards.group.rotation.y;
    const threshold = Math.min(PUMP_ANGLE_STEP, layout.angularStep * 2);
    if (
      Number.isNaN(lastPumpAngle) ||
      Math.abs(wrapAngle(angle - lastPumpAngle)) >= threshold
    ) {
      lastPumpAngle = angle;
      pump();
    }
  }

  function applyRotationToUi(radians: number): void {
    if (
      !Number.isFinite(lastActivityRotation) ||
      Math.abs(wrapAngle(radians - lastActivityRotation)) > 0.0001
    ) {
      lastActivityRotation = radians;
      lastAngleChangeAt = performance.now();
      detailPumpScheduled = true;
    }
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

  function displayedPoses(): readonly WallPose[] {
    return reflow === null ? layout.poses : reflow.renderPoses;
  }

  function displayedScales(): ArrayLike<number> | null {
    return reflow === null ? null : reflow.renderScales;
  }

  function updateLabels(): void {
    if (disposed) return;
    labelsDirty = false;
    probe.labelCount = labels.update({
      layout,
      poses: displayedPoses(),
      scales: displayedScales(),
      camera,
      rotationY: cards.group.rotation.y,
      focusIndex,
      focusWeights,
      focusAngle: focusBrightnessAngle,
    });
  }

  function isFocusVisible(
    poseIndex: number,
    weight: number,
    rotationY: number,
  ): boolean {
    const pose = displayedPoses()[poseIndex];
    if (pose === undefined) return false;
    const scale = focusScaleAt(weight);
    const advance = focusAdvanceAt(weight);
    const depth = advance + COVER_DEPTH * scale;
    focusPosition.set(
      pose.x - Math.sin(pose.angle) * depth,
      pose.y + focusHeightOffsetAt(pose.y, weight),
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

  function updateFocusProbe(weights: FocusWeights): void {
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
      dominantIndex === null ||
      dominantWeight < 0.5 ||
      isFocusVisible(dominantIndex, dominantWeight, cards.group.rotation.y);
  }

  function applyFocusGeometry(weights: FocusWeights, brightnessAngle: number): void {
    focusWeights = weights;
    focusBrightnessAngle = brightnessAngle;
    cards.setFocusWeights(weights, brightnessAngle);
    updateFocusProbe(weights);
  }

  function currentRoamSensitivity(): number {
    return roamRadiansPerPixel(
      layout.angularStep,
      renderer.domElement.clientWidth || window.innerWidth,
    );
  }

  function stopRoamMotion(): void {
    roamSpring = null;
    wheelLastAt = 0;
    probe.roamPhase = 'idle';
    probe.roamTargetIndex = null;
    probe.roamVelocity = 0;
  }

  function beginRoam(): void {
    cancelReflow();
    cancelHeroRequest();
    pendingDragRadians = 0;
    probe.dragInputSamples = 0;
    probe.dragBatchFrames = 0;
    roamActive = true;
    stopRoamMotion();
    probe.roamPhase = 'drag';
    focusTransition = null;
    probe.transitioning = false;
    probe.transitionProgress = 1;
    applyFocusGeometry(EMPTY_FOCUS_WEIGHTS, cards.group.rotation.y);
    labelsDirty = true;
  }

  function applyRoamRotation(deltaRadians: number, syncLabels = true): void {
    if (deltaRadians === 0) return;
    if (focusTransition !== null) {
      focusTransition = null;
      probe.transitioning = false;
      probe.transitionProgress = 1;
    }
    cards.group.rotation.y += deltaRadians;
    applyRotationToUi(cards.group.rotation.y);
    if (roamActive) {
      applyFocusGeometry(EMPTY_FOCUS_WEIGHTS, cards.group.rotation.y);
    }
    labelsDirty = true;
    if (syncLabels) updateLabels();
  }

  function queueDragRotation(deltaRadians: number): void {
    if (!Number.isFinite(deltaRadians) || deltaRadians === 0) return;
    pendingDragRadians += deltaRadians;
  }

  function flushPendingDragRotation(): void {
    if (pendingDragRadians === 0) return;
    const deltaRadians = pendingDragRadians;
    pendingDragRadians = 0;
    probe.dragBatchFrames += 1;
    applyRoamRotation(deltaRadians, false);
  }

  function parkRoamFocus(index: number): void {
    cancelHeroRequest();
    stopRoamMotion();
    roamActive = false;
    const hasTracks = trackCount > 0;
    const next = hasTracks ? Math.max(0, Math.min(maxFocusIndex, index)) : 0;
    const pose = layout.poses[next];
    focusIndex = next;
    heroFocusSince = performance.now();
    focusTransition = null;
    probe.transitioning = false;
    probe.transitionProgress = 1;
    applyFocusGeometry(EMPTY_FOCUS_WEIGHTS, cards.group.rotation.y);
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

  function settleRoamImmediately(): void {
    if (!roamActive) return;
    const rotation = cards.group.rotation.y;
    const index = nearestFocusIndex(rotation);
    const pose = layout.poses[index];
    const valid = trackCount > 0 && pose !== undefined && !pose.fill && pose.track !== null;
    const target = valid ? rotation + shortestAngleDelta(rotation, pose.angle) : rotation;
    cards.group.rotation.y = wrapAngle(target);
    parkRoamFocus(index);
  }

  function beginMagneticSettle(velocityColumns: number, now: number): void {
    const rotation = cards.group.rotation.y;
    const speed = clampRoamVelocity(velocityColumns);
    const predictedRotation =
      rotation + predictedRoamColumns(0, speed, ROAM_SPRING_OMEGA) * layout.angularStep;
    const targetIndex = nearestFocusIndex(predictedRotation);
    const pose = layout.poses[targetIndex];
    if (
      trackCount === 0 ||
      pose === undefined ||
      pose.fill ||
      pose.track === null
    ) {
      settleRoamImmediately();
      return;
    }
    const targetRotation = rotation + shortestAngleDelta(rotation, pose?.angle ?? rotation);
    const offsetColumns = (rotation - targetRotation) / layout.angularStep;
    roamActive = true;
    focusTransition = null;
    probe.transitioning = false;
    probe.transitionProgress = 1;
    roamSpring = {
      targetIndex,
      targetRotation,
      offsetColumns,
      velocity: speed,
      lastStepAt: now,
    };
    probe.roamPhase = 'settling';
    probe.roamTargetIndex = targetIndex;
    probe.roamVelocity = speed;
    probe.roamReleaseVelocity = speed;
    applyFocusGeometry(EMPTY_FOCUS_WEIGHTS, rotation);
    labelsDirty = true;
  }

  function advanceRoamSpring(now: number): void {
    const spring = roamSpring;
    if (spring === null) return;
    const elapsedMs = Math.min(Math.max(0, now - spring.lastStepAt), 100);
    spring.lastStepAt = now;
    const step = stepRoamSpring(
      spring.offsetColumns,
      spring.velocity,
      elapsedMs / 1000,
      ROAM_SPRING_OMEGA,
    );
    if (step.settled) {
      cards.group.rotation.y = wrapAngle(spring.targetRotation);
      applyRotationToUi(cards.group.rotation.y);
      applyFocusGeometry(EMPTY_FOCUS_WEIGHTS, cards.group.rotation.y);
      labelsDirty = true;
      parkRoamFocus(spring.targetIndex);
      return;
    }
    if (step.deltaColumns !== 0) {
      cards.group.rotation.y += step.deltaColumns * layout.angularStep;
      applyRotationToUi(cards.group.rotation.y);
      applyFocusGeometry(EMPTY_FOCUS_WEIGHTS, cards.group.rotation.y);
      labelsDirty = true;
    }
    spring.offsetColumns += step.deltaColumns;
    spring.velocity = step.velocity;
    probe.roamVelocity = spring.velocity;
  }

  function writeReflowFrame(progress: number): void {
    const active = reflow;
    if (active === null) return;
    for (let index = 0; index < layout.poses.length; index += 1) {
      interpolateReflowPose(
        active.fromPoses[index],
        layout.poses[index],
        progress,
        active.renderPoses[index],
      );
      active.renderScales[index] = reflowScaleAt(active.fromScales[index], progress);
    }
  }

  function finishReflow(now: number): void {
    const active = reflow;
    if (active === null) return;
    reflow = null;
    heroFocusSince = now;
    focusBrightnessAngle = active.toFocusAngle;
    cards.setRenderPoses(layout.poses);
    cards.setFocusWeights(focusWeights, focusBrightnessAngle);
    updateFocusProbe(focusWeights);
    probe.reflowing = false;
    probe.reflowProgress = 1;
    probe.lastReflowMs = Math.round(Math.max(0, now - active.startedAt));
    probe.reflowDurationMs = active.durationMs;
    probe.reflowFrames = active.frames;
    labelsDirty = true;
    pump();
  }

  function cancelReflow(now = performance.now()): void {
    if (reflow === null) return;
    finishReflow(now);
    updateLabels();
    renderer.render(scene, camera);
  }

  function advanceReflow(now: number): boolean {
    const active = reflow;
    if (active === null) return false;
    const elapsed = Math.max(0, now - active.startedAt);
    const eased = reflowProgress(elapsed, active.durationMs);
    active.frames += 1;
    writeReflowFrame(eased);
    const brightnessAngle = focusAngleAt(active.fromFocusAngle, active.toFocusAngle, eased);
    focusBrightnessAngle = brightnessAngle;
    cards.setRenderPoses(active.renderPoses, active.renderScales);
    cards.setFocusWeights(focusWeights, brightnessAngle);
    updateFocusProbe(focusWeights);
    probe.reflowProgress = eased;
    probe.reflowFrames = active.frames;
    labelsDirty = true;
    if (elapsed >= active.durationMs) finishReflow(now);
    return true;
  }

  function setFocusAt(index: number, turn = true, animate = turn): void {
    cancelReflow();
    // A pending click must not reclaim focus after another source changes it.
    if (gesture !== null && !gesture.dragging) cancelGesture();
    stopRoamMotion();
    roamActive = false;
    const hasTracks = trackCount > 0;
    const next = hasTracks ? Math.max(0, Math.min(maxFocusIndex, index)) : 0;
    const previous = focusIndex;
    const pose = layout.poses[next];
    const valid = hasTracks && pose !== undefined && !pose.fill && pose.track !== null;
    if (next !== previous) cancelHeroRequest();
    heroFocusSince = performance.now();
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
      const fromWeights = new Map(focusWeights);
      focusIndex = next;
      focusTransition = {
        startedAt: now,
        durationMs: FOCUS_TRANSITION_MS,
        fromWeights,
        fromRotation,
        toRotation,
        fromFocusAngle: focusBrightnessAngle,
        toFocusAngle: pose.angle,
        targetIndex: next,
        growInPlace:
          turn && fromWeights.size === 0 && Math.abs(toRotation - fromRotation) < 0.0001,
      };
      probe.transitioning = true;
      probe.transitionProgress = 0;
      probe.transitionMs = 0;
    } else {
      focusIndex = next;
      focusTransition = null;
      if (turn && valid) cards.group.rotation.y = focusAngleOf(pose);
      const weights: FocusWeights = valid ? new Map([[next, 1]]) : EMPTY_FOCUS_WEIGHTS;
      applyFocusGeometry(weights, valid ? pose.angle : cards.group.rotation.y);
      probe.transitioning = false;
      probe.transitionProgress = 1;
    }

    if (focusTransition !== null) {
      applyFocusGeometry(focusWeights, focusBrightnessAngle);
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
    let nextWeights: FocusWeights;
    if (focusTransition.growInPlace && focusTransition.targetIndex !== null) {
      const weight = growFocusWeight(elapsed, focusTransition.durationMs);
      nextWeights =
        weight >= FOCUS_WEIGHT_EPSILON
          ? new Map([[focusTransition.targetIndex, weight]])
          : new Map();
    } else {
      nextWeights = settleFocusWeights(
        focusTransition.fromWeights,
        focusTransition.targetIndex,
        progress,
      );
    }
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
    applyFocusGeometry(nextWeights, brightnessAngle);
    applyRotationToUi(rotation);
    probe.transitionProgress = progress;
    updateLabels();

    if (elapsed >= focusTransition.durationMs) {
      const completed = focusTransition;
      const finalWeights: FocusWeights =
        completed.targetIndex === null
          ? new Map()
          : new Map([[completed.targetIndex, 1]]);
      cards.group.rotation.y = completed.toRotation;
      applyFocusGeometry(finalWeights, completed.toFocusAngle);
      applyRotationToUi(completed.toRotation);
      probe.transitioning = false;
      probe.transitionProgress = 1;
      probe.transitionMs = Math.round(elapsed);
      focusTransition = null;
      updateLabels();
    }
    return true;
  }

  function rebuildTracks(
    nextTracks: readonly WallTrack[],
    initial: boolean,
    animate = false,
  ): void {
    if (disposed) return;
    cancelGesture();
    stopRoamMotion();
    roamActive = false;
    const startedAt = initial ? mountStartedAt : performance.now();
    const previousPoses: readonly WallPose[] = hasWall ? displayedPoses() : [];
    const previousScales = hasWall ? displayedScales() : null;
    const preservedRotation = hasWall ? cards.group.rotation.y : 0;
    const previousFocusTrackId =
      hasWall && trackCount > 0 ? (previousPoses[focusIndex]?.track?.id ?? null) : null;
    const previousFocusAngle = hasWall ? focusBrightnessAngle : preservedRotation;
    reflow = null;
    focusTransition = null;
    focusWeights = new Map();
    focusBrightnessAngle = preservedRotation;
    probe.transitioning = false;
    probe.transitionProgress = 1;
    probe.transitionMs = 0;
    probe.reflowing = false;
    probe.reflowProgress = 1;
    probe.lastReflowMs = 0;
    probe.reflowDurationMs = 0;
    probe.reflowFrames = 0;
    probe.coversRestoredOnReflow = 0;
    probe.focusCoverAvailable = false;

    generation += 1;
    cancelHeroRequest();
    for (const image of pendingImages) {
      image.onload = null;
      image.onerror = null;
      image.src = '';
    }
    pendingImages.clear();
    inFlight = new Set<number>();
    detailInFlight = new Set<number>();
    heroFailed = new Set<number>();
    heroImageCache.clear();
    pending = 0;
    detailPending = 0;
    heroLoadedIndex = null;
    heroFocusSince = performance.now();
    lastAngleChangeAt = performance.now();
    lastActivityRotation = preservedRotation;
    detailPumpScheduled = true;
    probe.coverQueue = 0;
    probe.detailCoverQueue = 0;
    probe.heroCoverIndex = null;

    if (hasWall) {
      scene.remove(cards.group);
      cards.dispose();
      atlas.dispose();
      detailCovers.dispose();
    }

    trackCount = nextTracks.length;
    layout = computeWallLayout(nextTracks, { minimumColumns: minimumWallColumns(nextTracks.length) });
    atlas = createCoverAtlas(layout.poses.length);
    detailCovers = createDetailCoverArray(
      layout.poses.length,
      DETAIL_TEXTURE_LAYERS,
      DETAIL_TEXTURE_TILE,
    );
    cards = createCards(layout, atlas, detailCovers);
    scene.add(cards.group);
    hasWall = true;

    loaded = new Set<number>();
    failed = new Set<number>();
    detailLoaded = new Set<number>();
    detailFailed = new Set<number>();
    lastPumpAngle = Number.NaN;

    camera.position.set(0, 0, -layout.radius + 3.2);
    camera.lookAt(0, 0, -layout.radius);
    camera.rotateX(-0.03);
    camera.updateMatrixWorld();

    probe.trackCount = trackCount;
    probe.trackIds = nextTracks.map((track) => track.id);
    probe.fillCount = layout.poses.length - trackCount;
    probe.cardCount = layout.poses.length;
    probe.coverLoaded = 0;
    probe.coverFailed = 0;
    probe.detailCoverLoaded = 0;
    probe.detailCoverFailed = 0;
    probe.placeholderCount = layout.poses.length;

    maxFocusIndex = Math.max(0, trackCount - 1);
    let retainedFocusIndex = -1;
    if (!initial && trackCount > 0 && previousFocusTrackId !== null) {
      for (const pose of layout.poses) {
        if (pose.track?.id === previousFocusTrackId) {
          retainedFocusIndex = pose.index;
          break;
        }
      }
    }
    focusIndex =
      trackCount === 0
        ? 0
        : retainedFocusIndex >= 0
          ? retainedFocusIndex
          : nearestFocusIndex(preservedRotation);
    const focusPose = layout.poses[focusIndex];
    const validFocus =
      trackCount > 0 && focusPose !== undefined && !focusPose.fill && focusPose.track !== null;
    const nextRotation =
      retainedFocusIndex >= 0 && focusPose !== undefined
        ? focusAngleOf(focusPose)
        : preservedRotation;
    cards.group.rotation.y = nextRotation;
    lastActivityRotation = nextRotation;
    lastAngleChangeAt = performance.now();
    const degrees = ((Math.round((nextRotation * 180) / Math.PI) % 360) + 360) % 360;
    probe.angle = degrees;

    const nextFocusWeights: FocusWeights = validFocus
      ? new Map([[focusIndex, 1]])
      : EMPTY_FOCUS_WEIGHTS;
    probe.coversRestoredOnReflow = hydrateBaseCovers(viewAngleForCoverCache(nextRotation));
    probe.coverLoaded = loaded.size;
    probe.placeholderCount = countPlaceholders();
    const shouldAnimate = animate && !initial && !reducedMotion && trackCount > 0;
    if (shouldAnimate) {
      const starts = buildReflowStarts(
        previousPoses,
        layout.poses,
        previousScales ?? undefined,
      );
      const renderPoses = layout.poses.map(cloneWallPose);
      const renderScales = new Float32Array(layout.poses.length);
      renderScales.fill(1);
      const toFocusAngle = focusPose?.angle ?? nextRotation;
      reflow = {
        startedAt,
        durationMs: WALL_REFLOW_MS,
        fromPoses: starts.poses,
        fromScales: starts.scales,
        renderPoses,
        renderScales,
        fromFocusAngle: previousFocusAngle,
        toFocusAngle,
        frames: 0,
      };
      const progress = reflowProgress(performance.now() - startedAt, WALL_REFLOW_MS);
      writeReflowFrame(progress);
      const brightnessAngle = focusAngleAt(previousFocusAngle, toFocusAngle, progress);
      focusWeights = nextFocusWeights;
      focusBrightnessAngle = brightnessAngle;
      cards.setFocusWeights(nextFocusWeights, brightnessAngle);
      cards.setRenderPoses(reflow.renderPoses, reflow.renderScales);
      probe.reflowing = progress < 1;
      probe.reflowProgress = progress;
      probe.reflowDurationMs = WALL_REFLOW_MS;
      updateFocusProbe(nextFocusWeights);
      if (progress >= 1) finishReflow(performance.now());
    } else {
      focusBrightnessAngle = validFocus ? (focusPose?.angle ?? nextRotation) : nextRotation;
      applyFocusGeometry(nextFocusWeights, focusBrightnessAngle);
    }

    probe.focusIndex = focusIndex;
    probe.focusTitle = validFocus ? (focusPose?.track?.title ?? '') : '';
    probe.focusArtist = validFocus ? (focusPose?.track?.artist ?? '') : '';
    probe.focusAngle = focusPose?.angle ?? 0;
    window.dispatchEvent(
      new CustomEvent<FocusInfo>(FOCUS_CHANGE_EVENT, {
        detail: {
          index: focusIndex,
          title: probe.focusTitle,
          artist: probe.focusArtist,
        },
      }),
    );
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
    detailCoverLoaded: 0,
    detailCoverFailed: 0,
    placeholderCount: 0,
    coverQueue: 0,
    detailCoverQueue: 0,
    heroCoverIndex: null,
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
    roamPhase: 'idle',
    roamTargetIndex: null,
    roamVelocity: 0,
    roamReleaseVelocity: 0,
    dragInputSamples: 0,
    dragBatchFrames: 0,
    reflowing: false,
    reflowProgress: 1,
    lastReflowMs: 0,
    reflowDurationMs: 0,
    reflowFrames: 0,
    coversRestoredOnReflow: 0,
    focusCoverAvailable: false,
    trackIds: [],
    setAngle(degrees: number) {
      cancelReflow();
      stopRoamMotion();
      roamActive = false;
      const radians = (degrees * Math.PI) / 180;
      cards.group.rotation.y = radians;
      probe.angle = degrees;
      pumpIfAngleChanged();
      setFocusAt(nearestFocusIndex(radians), false);
    },
    setTracks(tracks: readonly WallTrack[], options: SetTracksOptions = {}): void {
      rebuildTracks(tracks, false, options.animate === true);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      reflow = null;
      cancelAnimationFrame(frameHandle);
      cancelGesture();
      stopRoamMotion();
      generation += 1;
      cancelHeroRequest();
      for (const image of pendingImages) {
        image.onload = null;
        image.onerror = null;
        image.src = '';
      }
      pendingImages.clear();
      inFlight = new Set<number>();
      detailInFlight = new Set<number>();
      pending = 0;
      detailPending = 0;
      probe.coverQueue = 0;
      probe.detailCoverQueue = 0;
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
        detailCovers.dispose();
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
    const now = performance.now();
    cancelReflow(now);
    if (focusTransition !== null) {
      focusTransition.startedAt = now - focusTransition.durationMs;
      advanceFocusTransition(now);
    }
    if (roamActive && gesture?.dragging !== true) {
      settleRoamImmediately();
    }
  }

  function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return (
      target.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
          '[role="slider"], [role="spinbutton"], [role="textbox"], [role="combobox"], [role="listbox"]',
      ) !== null
    );
  }

  function hasOpenDialog(): boolean {
    const dialogs = document.querySelectorAll(
      '[role="dialog"], [role="alertdialog"], dialog[open]',
    );
    for (const dialog of dialogs) {
      if (!(dialog instanceof HTMLElement) || dialog.hidden) continue;
      const style = getComputedStyle(dialog);
      if (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        dialog.getClientRects().length > 0
      ) {
        return true;
      }
    }
    return false;
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (gesture?.dragging === true) return;
    const step = wallNavigationStep({
      key: event.key,
      defaultPrevented: event.defaultPrevented,
      isComposing: event.isComposing,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      modalOpen: hasOpenDialog(),
      editableTarget: isEditableTarget(event.target),
    });
    if (step === 0) return;
    if (gesture !== null) cancelGesture();
    cancelReflow();
    event.preventDefault();
    const origin = roamActive ? nearestFocusIndex(cards.group.rotation.y) : focusIndex;
    setFocusAt(origin + step);
  }

  function cancelGesture(): void {
    const active = gesture;
    if (active === null) return;
    gesture = null;
    pendingDragRadians = 0;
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
    cancelReflow();
    const hadRoam = roamActive || roamSpring !== null;
    stopRoamMotion();
    if (hadRoam) {
      roamActive = true;
      probe.roamPhase = 'drag';
      applyFocusGeometry(EMPTY_FOCUS_WEIGHTS, cards.group.rotation.y);
      updateLabels();
    }
    const now = performance.now();
    gesture = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      dragging: false,
      radiansPerPixel: 0,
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
          queueDragRotation(dragRotationDelta(step, active.radiansPerPixel));
          active.lastX = clientX;
          pushPointerSample(active, clientX, now);
        }
      }
      flushPendingDragRotation();
      if (cancelled || reducedMotion) {
        if (reducedMotion) settleRoamImmediately();
        else beginMagneticSettle(0, now);
        return;
      }
      const width = renderer.domElement.clientWidth || window.innerWidth;
      beginMagneticSettle(releaseColumnVelocity(active.samples, width, now), now);
      return;
    }
    if (cancelled) {
      if (roamActive) {
        if (reducedMotion) settleRoamImmediately();
        else beginMagneticSettle(0, now);
      }
      return;
    }
    const picked = pickCardAt(clientX, clientY);
    if (!picked && roamActive) {
      if (reducedMotion) settleRoamImmediately();
      else beginMagneticSettle(0, now);
    }
  }

  function pushPointerSample(
    active: NonNullable<typeof gesture>,
    x: number,
    at: number,
  ): void {
    const previous = active.samples[active.samples.length - 1];
    const timestamp = previous !== undefined && at < previous.at ? previous.at : at;
    if (
      previous !== undefined &&
      previous.x === x &&
      Math.abs(previous.at - timestamp) < 0.01
    ) {
      return;
    }
    active.samples.push({ x, at: timestamp });
    if (active.samples.length > MAX_ROAM_SAMPLES) {
      active.samples.splice(0, active.samples.length - MAX_ROAM_SAMPLES);
    }
  }

  function processPointerPosition(
    active: NonNullable<typeof gesture>,
    clientX: number,
    clientY: number,
    at: number,
  ): void {
    if (!active.dragging) {
      pushPointerSample(active, clientX, at);
      const dx = clientX - active.startX;
      const dy = clientY - active.startY;
      if (!dragExceededThreshold(dx, dy)) return;
      active.dragging = true;
      active.lastX = active.startX;
      active.radiansPerPixel = currentRoamSensitivity();
      if (renderer.domElement.hasPointerCapture(active.pointerId) === false) {
        renderer.domElement.setPointerCapture(active.pointerId);
      }
      renderer.domElement.style.cursor = 'grabbing';
      beginRoam();
    }
    probe.dragInputSamples += 1;
    const step = clientX - active.lastX;
    if (step !== 0) {
      queueDragRotation(dragRotationDelta(step, active.radiansPerPixel));
    }
    active.lastX = clientX;
    pushPointerSample(active, clientX, at);
  }

  function onPointerMove(event: PointerEvent): void {
    const active = gesture;
    if (active === null || event.pointerId !== active.pointerId) return;
    const now = performance.now();
    if (active.pointerType === 'mouse' && (event.buttons & 1) === 0) {
      finishGesture(event.clientX, event.clientY, now, true);
      return;
    }
    for (const sample of coalescedPointerEvents(event)) {
      processPointerPosition(
        active,
        sample.clientX,
        sample.clientY,
        pointerEventTime(sample, now),
      );
    }
  }

  function onPointerUp(event: PointerEvent): void {
    const active = gesture;
    if (active?.pointerId !== event.pointerId) return;
    const releaseTarget = document.elementFromPoint(event.clientX, event.clientY);
    if (!active.dragging && releaseTarget !== renderer.domElement) {
      finishGesture(event.clientX, event.clientY, performance.now(), true);
      return;
    }
    finishGesture(event.clientX, event.clientY, performance.now(), false);
  }

  function onPointerCancel(event: PointerEvent): void {
    if (gesture?.pointerId !== event.pointerId) return;
    finishGesture(event.clientX, event.clientY, performance.now(), true);
  }

  function onWindowBlur(): void {
    const active = gesture;
    if (active !== null) {
      finishGesture(active.lastX, active.startY, performance.now(), true);
    }
    if (roamActive && gesture?.dragging !== true) {
      settleRoamImmediately();
    }
  }

  function onWheel(event: WheelEvent): void {
    if (event.ctrlKey || gesture?.dragging === true) return;
    const pixels = wheelAxisPixels(event.deltaX, event.deltaY, event.deltaMode);
    if (pixels === 0) return;
    const sensitivity = currentRoamSensitivity();
    if (sensitivity === 0) return;
    if (gesture !== null) cancelGesture();
    cancelReflow();
    event.preventDefault();
    const now = performance.now();
    const previousVelocity = roamSpring?.velocity ?? 0;
    if (!roamActive) beginRoam();
    else if (roamSpring !== null) {
      roamSpring = null;
      probe.roamPhase = 'drag';
      probe.roamTargetIndex = null;
    }
    applyRoamRotation(pixels * sensitivity, false);
    if (reducedMotion) {
      settleRoamImmediately();
      return;
    }
    const elapsedMs = wheelLastAt === 0 ? 32 : Math.min(100, Math.max(4, now - wheelLastAt));
    wheelLastAt = now;
    const width = renderer.domElement.clientWidth || window.innerWidth;
    beginMagneticSettle(wheelColumnVelocity(previousVelocity, pixels, elapsedMs, width), now);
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
    flushPendingDragRotation();
    if (roamSpring !== null) advanceRoamSpring(now);
    advanceReflow(now);
    advanceFocusTransition(now);
    pumpDetailIfQuiet(now);
    maybeRequestHeroForFocus(now);
    if (labelsDirty) updateLabels();
    let coverOpacityChanged = false;
    for (const index of loaded) {
      if (atlas.uvScale[index * 2] === 0) continue;
      const value = atlas.opacity[index];
      if (value < 1) {
        atlas.opacity[index] = Math.min(1, value + deltaMs / 300);
        coverOpacityChanged = true;
      }
    }
    if (coverOpacityChanged) cards.cover.commit();
    let detailOpacityChanged = false;
    for (const index of detailLoaded) {
      if (detailCovers.layer[index] === 0 && detailCovers.slotOf(index) === undefined) continue;
      const value = detailCovers.opacity[index];
      if (value < 1) {
        detailCovers.opacity[index] = Math.min(1, value + deltaMs / 300);
        detailOpacityChanged = true;
      }
    }
    if (detailOpacityChanged) cards.detail.commit();
    if (now - lastAtlasFlushAt >= ATLAS_FLUSH_MS) {
      atlas.flush();
      lastAtlasFlushAt = now;
    }
    if (!roamActive && now - lastDetailFlushAt >= DETAIL_FLUSH_MS) {
      detailCovers.flush();
      lastDetailFlushAt = now;
    }
    renderer.render(scene, camera);
    frameHandle = requestAnimationFrame(frame);
  };
  frameHandle = requestAnimationFrame(frame);
  window.__wallProbe = probe;
  return probe;
}
