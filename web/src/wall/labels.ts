import * as THREE from 'three';
import { brightnessForDistance } from './focus.ts';
import type { WallLayout, WallPose, WallTrack } from './layout.ts';
import { viewAngleFromRotation, wrapAngle } from './load-queue.ts';
import { COVER_DEPTH } from './cards.ts';
import {
  alignFocusPose,
  focusAdvanceAt,
  focusHeightOffsetAt,
  focusScaleAt,
} from './transition.ts';
import type { FocusAlignments, FocusWeights } from './transition.ts';

const MAX_LABELS = 80;
const LABEL_SIZE = 256;
const MIN_PROJECTED_EDGE_PX = 24;
const CENTER_MARGIN = 0.15;
const BEHIND_MARGIN = 0.25;
const LOCAL_CORNERS: readonly [number, number][] = [
  [-0.5, 0.5],
  [0.5, 0.5],
  [0.5, -0.5],
  [-0.5, -0.5],
];

export interface WallLabelFrame {
  layout: WallLayout;
  camera: THREE.PerspectiveCamera;
  rotationY: number;
  focusIndex: number;
  focusWeights?: FocusWeights;
  focusAngle?: number;
  focusAlignments?: FocusAlignments;
}

export interface WallLabels {
  element: HTMLDivElement;
  update: (frame: WallLabelFrame) => number;
  dispose: () => void;
}

interface LabelElements {
  root: HTMLDivElement;
  title: HTMLDivElement;
  artist: HTMLDivElement;
}

interface Point {
  x: number;
  y: number;
}

interface Candidate {
  pose: WallPose;
  track: WallTrack;
  points: [Point, Point, Point, Point];
  viewDistance: number;
  opacity: number;
  focused: boolean;
  weight: number;
}

function createLabelElement(): LabelElements {
  const root = document.createElement('div');
  root.className = 'wall-card-label';
  root.setAttribute('aria-hidden', 'true');
  root.style.display = 'none';

  const meta = document.createElement('div');
  meta.className = 'wall-card-label__meta';
  const title = document.createElement('div');
  title.className = 'wall-card-label__title';
  const artist = document.createElement('div');
  artist.className = 'wall-card-label__artist';
  meta.append(title, artist);
  root.append(meta);
  return { root, title, artist };
}

function matrix3dForQuad(points: [Point, Point, Point, Point]): string {
  const [tl, tr, br, bl] = points;
  const dx1 = tr.x - br.x;
  const dx2 = bl.x - br.x;
  const sx = tl.x - tr.x + br.x - bl.x;
  const dy1 = tr.y - br.y;
  const dy2 = bl.y - br.y;
  const sy = tl.y - tr.y + br.y - bl.y;
  let a: number;
  let b: number;
  let c: number;
  let d: number;
  let e: number;
  let f: number;
  let g: number;
  let h: number;
  if (sx === 0 && sy === 0) {
    a = tr.x - tl.x;
    b = bl.x - tl.x;
    c = tl.x;
    d = tr.y - tl.y;
    e = bl.y - tl.y;
    f = tl.y;
    g = 0;
    h = 0;
  } else {
    const det = dx1 * dy2 - dx2 * dy1;
    if (det === 0) return 'none';
    g = (sx * dy2 - dx2 * sy) / det;
    h = (dx1 * sy - sx * dy1) / det;
    a = tr.x - tl.x + g * tr.x;
    b = bl.x - tl.x + h * bl.x;
    c = tl.x;
    d = tr.y - tl.y + g * tr.y;
    e = bl.y - tl.y + h * bl.y;
    f = tl.y;
  }
  const A = a / LABEL_SIZE;
  const B = b / LABEL_SIZE;
  const D = d / LABEL_SIZE;
  const E = e / LABEL_SIZE;
  const G = g / LABEL_SIZE;
  const H = h / LABEL_SIZE;
  return `matrix3d(${A}, ${D}, 0, ${G}, ${B}, ${E}, 0, ${H}, 0, 0, 1, 0, ${c}, ${f}, 0, 1)`;
}

function edgeLength(from: Point, to: Point): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

function quadsOverlap(a: readonly Point[], b: readonly Point[]): boolean {
  for (const quad of [a, b]) {
    for (let index = 0; index < quad.length; index += 1) {
      const from = quad[index];
      const to = quad[(index + 1) % quad.length];
      const normalX = -(to.y - from.y);
      const normalY = to.x - from.x;
      let minA = Number.POSITIVE_INFINITY;
      let maxA = Number.NEGATIVE_INFINITY;
      let minB = Number.POSITIVE_INFINITY;
      let maxB = Number.NEGATIVE_INFINITY;
      for (const point of a) {
        const projection = point.x * normalX + point.y * normalY;
        if (projection < minA) minA = projection;
        if (projection > maxA) maxA = projection;
      }
      for (const point of b) {
        const projection = point.x * normalX + point.y * normalY;
        if (projection < minB) minB = projection;
        if (projection > maxB) maxB = projection;
      }
      if (maxA <= minB || maxB <= minA) return false;
    }
  }
  return true;
}

export function createWallLabels(container: HTMLElement): WallLabels {
  const element = document.createElement('div');
  element.className = 'wall-labels';
  element.setAttribute('aria-hidden', 'true');
  container.appendChild(element);

  const pool: LabelElements[] = [];
  let disposed = false;

  const groupMatrix = new THREE.Matrix4();
  const localMatrix = new THREE.Matrix4();
  const worldMatrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const corner = new THREE.Vector3();
  const cameraSpace = new THREE.Vector3();
  const ndc = new THREE.Vector3();
  const center = new THREE.Vector3();

  function ensureElement(index: number): LabelElements {
    let item = pool[index];
    if (item === undefined) {
      item = createLabelElement();
      pool.push(item);
      element.appendChild(item.root);
    }
    return item;
  }

  function update(frame: WallLabelFrame): number {
    if (disposed) return 0;
    const {
      layout,
      camera,
      rotationY,
      focusIndex,
      focusWeights,
      focusAngle: requestedFocusAngle,
      focusAlignments,
    } = frame;
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    if (width <= 0 || height <= 0) return 0;

    camera.updateMatrixWorld();
    groupMatrix.makeRotationY(rotationY);
    const cosRotation = Math.cos(rotationY);
    const sinRotation = Math.sin(rotationY);
    const viewAngle = viewAngleFromRotation(rotationY);
    const weightFor = (index: number): number =>
      focusWeights === undefined
        ? index === focusIndex
          ? 1
          : 0
        : Math.max(0, focusWeights.get(index) ?? 0);
    const alignedPoseFor = (pose: WallPose): WallPose =>
      alignFocusPose(
        pose,
        layout.radius,
        rotationY,
        focusAlignments?.get(pose.index) ?? 0,
      );
    let anchorIndex: number | null = null;
    let anchorWeight = 0;
    if (focusWeights === undefined) {
      anchorIndex = focusIndex;
      anchorWeight = 1;
    } else {
      for (const [index, weight] of focusWeights) {
        if (weight > anchorWeight) {
          anchorIndex = index;
          anchorWeight = weight;
        }
      }
      if (anchorIndex === null) {
        anchorIndex = focusIndex;
        anchorWeight = weightFor(focusIndex);
      }
    }
    const focusSource = anchorIndex === null ? undefined : layout.poses[anchorIndex];
    const focusPose = focusSource === undefined ? undefined : alignedPoseFor(focusSource);
    const anchorAlignment = anchorIndex === null ? 0 : focusAlignments?.get(anchorIndex) ?? 0;
    const focusAngle = requestedFocusAngle ?? focusPose?.angle ?? 0;
    const fadeDistance = layout.angularStep * 6;
    const candidates: Candidate[] = [];

    function quadFor(
      pose: WallPose,
      weight: number,
      alignment: number,
    ): [Point, Point, Point, Point] | null {
      const poseScale = focusScaleAt(weight);
      const poseDistance = focusAdvanceAt(weight);
      const frontDist = poseDistance + COVER_DEPTH * poseScale;
      const poseSin = Math.sin(pose.angle);
      const poseCos = Math.cos(pose.angle);
      const localX = pose.x - poseSin * frontDist;
      const localZ = pose.z + poseCos * frontDist;
      position.set(
        localX,
        pose.y + focusHeightOffsetAt(pose.y, Math.max(weight, alignment)),
        localZ,
      );
      euler.set(0, pose.rotationY, 0);
      quaternion.setFromEuler(euler);
      scale.set(poseScale, poseScale, poseScale);
      localMatrix.compose(position, quaternion, scale);
      worldMatrix.multiplyMatrices(groupMatrix, localMatrix);
      const corners: [Point, Point, Point, Point] = [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ];
      for (let index = 0; index < 4; index += 1) {
        const [unitX, unitY] = LOCAL_CORNERS[index];
        corner.set(unitX * layout.cardWidth, unitY * layout.cardHeight, 0).applyMatrix4(worldMatrix);
        cameraSpace.copy(corner).applyMatrix4(camera.matrixWorldInverse);
        if (cameraSpace.z >= 0) return null;
        ndc.copy(cameraSpace).applyMatrix4(camera.projectionMatrix);
        if (ndc.z < -1 || ndc.z > 1) return null;
        corners[index].x = (ndc.x * 0.5 + 0.5) * width;
        corners[index].y = (0.5 - ndc.y * 0.5) * height;
      }
      return corners;
    }

    const focusQuad =
      focusPose !== undefined &&
      !focusPose.fill &&
      focusPose.track !== null &&
      anchorWeight > 0.0001
        ? quadFor(focusPose, anchorWeight, anchorAlignment)
        : null;

    for (const pose of layout.poses) {
      if (pose.fill || pose.track === null) continue;
      const alignedPose = alignedPoseFor(pose);
      const viewDistance = Math.abs(wrapAngle(alignedPose.angle - viewAngle));
      if (viewDistance > Math.PI / 2 + 0.05) continue;
      const weight = weightFor(pose.index);
      const alignment = focusAlignments?.get(pose.index) ?? 0;
      const focused = weight > 0.0001;
      const poseScale = focusScaleAt(weight);
      const poseDistance = focusAdvanceAt(weight);
      const frontDist = poseDistance + COVER_DEPTH * poseScale;
      const poseSin = Math.sin(alignedPose.angle);
      const poseCos = Math.cos(alignedPose.angle);
      const localX = alignedPose.x - poseSin * frontDist;
      const localZ = alignedPose.z + poseCos * frontDist;
      const centerZ = -sinRotation * localX + cosRotation * localZ;
      if (centerZ > camera.position.z + BEHIND_MARGIN) continue;
      center.set(
        cosRotation * localX + sinRotation * localZ,
        pose.y + focusHeightOffsetAt(pose.y, Math.max(weight, alignment)),
        centerZ,
      );
      cameraSpace.copy(center).applyMatrix4(camera.matrixWorldInverse);
      if (cameraSpace.z >= 0) continue;
      ndc.copy(cameraSpace).applyMatrix4(camera.projectionMatrix);
      if (ndc.z < -1 || ndc.z > 1) continue;
      const centerX = (ndc.x * 0.5 + 0.5) * width;
      const centerY = (0.5 - ndc.y * 0.5) * height;
      if (
        centerX < -CENTER_MARGIN * width ||
        centerX > (1 + CENTER_MARGIN) * width ||
        centerY < -CENTER_MARGIN * height ||
        centerY > (1 + CENTER_MARGIN) * height
      ) {
        continue;
      }

      const corners = quadFor(alignedPose, weight, alignment);
      if (corners === null) continue;
      if (pose.index !== anchorIndex && focusQuad !== null && quadsOverlap(corners, focusQuad)) continue;

      const averageEdge =
        (edgeLength(corners[0], corners[1]) +
          edgeLength(corners[1], corners[2]) +
          edgeLength(corners[2], corners[3]) +
          edgeLength(corners[3], corners[0])) /
        4;
      if (averageEdge < MIN_PROJECTED_EDGE_PX) continue;

      const focusDistance = Math.abs(wrapAngle(pose.angle - focusAngle));
      candidates.push({
        pose,
        track: pose.track,
        points: corners,
        viewDistance,
        opacity: brightnessForDistance(focusDistance, { fadeDistance }),
        focused,
        weight,
      });
    }

    candidates.sort((a, b) => a.viewDistance - b.viewDistance || a.pose.index - b.pose.index);
    const visibleCount = Math.min(candidates.length, MAX_LABELS);

    for (let index = 0; index < visibleCount; index += 1) {
      const candidate = candidates[index];
      const { pose, track, points } = candidate;
      const item = ensureElement(index);
      const indexText = String(pose.index);
      if (item.root.dataset.index !== indexText) item.root.dataset.index = indexText;
      if (item.title.textContent !== track.title) item.title.textContent = track.title;
      if (item.artist.textContent !== track.artist) item.artist.textContent = track.artist;
      item.root.style.transform = matrix3dForQuad(points);
      item.root.style.opacity = String(candidate.opacity);
      item.root.style.zIndex = candidate.weight >= 0.5 ? '2' : '1';
      item.root.style.display = 'block';
    }
    for (let index = visibleCount; index < pool.length; index += 1) {
      if (pool[index].root.style.display !== 'none') pool[index].root.style.display = 'none';
    }
    return visibleCount;
  }

  return {
    element,
    update,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      element.remove();
      pool.length = 0;
    },
  };
}
