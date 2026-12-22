import * as THREE from 'three';
import type { WallLayout, WallPose } from './layout.ts';
import type { CoverAtlas } from './texture.ts';
import {
  alignFocusPose,
  focusAdvanceAt,
  focusHeightOffsetAt,
  focusScaleAt,
} from './transition.ts';
import type { FocusAlignments, FocusWeights } from './transition.ts';
import {
  BRIGHTNESS_GLSL,
  BRIGHTNESS_UNIFORM_DECL,
  createAngleAttribute,
  createBrightnessUniforms,
  createFocusOutline,
  injectCardBrightness,
} from './material.ts';

const CARD_DEPTH = 0.06;
export const COVER_DEPTH = CARD_DEPTH / 2 + 0.007;
const NOTE_DEPTH = CARD_DEPTH / 2 + 0.003;
const NOTE_SIZE = 0.26;

function hashId(id: string): number {
  let value = 0;
  for (let index = 0; index < id.length; index += 1) {
    value = (value * 31 + id.charCodeAt(index)) | 0;
  }
  return Math.abs(value);
}

const UNPLAYABLE_BASE = 0x333333;
const UNPLAYABLE_DIM = 0.55;

function poseColor(pose: WallPose): THREE.Color {
  if (pose.fill || pose.track === null) return new THREE.Color(0x1b202b);
  if (!pose.track.playable) return new THREE.Color(UNPLAYABLE_BASE);
  const hash = hashId(pose.track.id);
  const hueBase = pose.track.platform === 'qq' ? 0.44 : 0.99;
  const hue = (hueBase + ((hash % 17) - 8) * 0.006 + 1) % 1;
  const lightness = 0.17 + ((hash >> 4) % 10) / 100;
  return new THREE.Color().setHSL(hue, 0.34, lightness);
}

function createGreyAttribute(poses: readonly WallPose[]): THREE.InstancedBufferAttribute {
  const grey = new Float32Array(poses.length);
  for (let index = 0; index < poses.length; index += 1) {
    const track = poses[index].track;
    grey[index] = track !== null && !track.playable ? 1 : 0;
  }
  return new THREE.InstancedBufferAttribute(grey, 1);
}

function noteTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (context !== null) {
    context.fillStyle = '#e5e7eb';
    context.font = '44px sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText('♪', 32, 34);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

export function instanceMatrix(pose: WallPose, distance: number, heightOffset = 0, scale = 1): THREE.Matrix4 {
  const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, pose.rotationY, 0));
  const position = new THREE.Vector3(
    pose.x - Math.sin(pose.angle) * distance,
    pose.y + heightOffset,
    pose.z + Math.cos(pose.angle) * distance,
  );
  return new THREE.Matrix4().compose(position, quaternion, new THREE.Vector3(scale, scale, scale));
}

export interface WallCards {
  group: THREE.Group;
  mesh: THREE.InstancedMesh;
  cover: {
    uvOffset: Float32Array;
    uvScale: Float32Array;
    opacity: Float32Array;
    commit: () => void;
  };
  setFocusWeights: (
    weights: FocusWeights,
    focusAngle: number,
    rotationY: number,
    alignments: FocusAlignments,
  ) => void;
  outlineVisible: () => boolean;
  dispose: () => void;
}

export function createCards(layout: WallLayout, coverAtlas: CoverAtlas): WallCards {
  const brightness = createBrightnessUniforms({ fadeDistance: layout.angularStep * 6 });
  const geometry = new THREE.BoxGeometry(layout.cardWidth, layout.cardHeight, CARD_DEPTH);
  geometry.setAttribute('aAngle', createAngleAttribute(layout.poses));
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  material.onBeforeCompile = (shader) => {
    injectCardBrightness(shader, brightness);
  };
  const cards = new THREE.InstancedMesh(geometry, material, layout.poses.length);

  const coverGeometry = new THREE.PlaneGeometry(layout.cardWidth, layout.cardHeight);
  coverGeometry.setAttribute('aAngle', createAngleAttribute(layout.poses));
  coverGeometry.setAttribute('aGrey', createGreyAttribute(layout.poses));
  const coverMaterial = new THREE.ShaderMaterial({
    uniforms: { map: { value: coverAtlas.texture }, ...brightness },
    vertexShader: `
      attribute vec2 uvOffset;
      attribute vec2 uvScale;
      attribute float instanceOpacity;
      attribute float aAngle;
      attribute float aGrey;
      ${BRIGHTNESS_UNIFORM_DECL}
      varying vec2 vUv;
      varying float vOpacity;
      varying float vBrightness;
      varying float vGrey;
      ${BRIGHTNESS_GLSL}
      void main() {
        vUv = uvOffset + uv * uvScale;
        vOpacity = instanceOpacity;
        vGrey = aGrey;
        vBrightness = focusBrightness(aAngle, uFocusAngle, uFadeDistance, uMinBrightness);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D map;
      varying vec2 vUv;
      varying float vOpacity;
      varying float vBrightness;
      varying float vGrey;
      void main() {
        vec4 texel = texture2D(map, vUv);
        float alpha = texel.a * vOpacity;
        if (alpha < 0.02) discard;
        float luma = dot(texel.rgb, vec3(0.299, 0.587, 0.114));
        vec3 color = mix(texel.rgb, vec3(luma), vGrey) * mix(1.0, ${UNPLAYABLE_DIM.toFixed(2)}, vGrey);
        gl_FragColor = vec4(color * vBrightness, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
  });
  const covers = new THREE.InstancedMesh(coverGeometry, coverMaterial, layout.poses.length);
  const coverUvOffsetAttribute = new THREE.InstancedBufferAttribute(coverAtlas.uvOffset, 2);
  const coverUvScaleAttribute = new THREE.InstancedBufferAttribute(coverAtlas.uvScale, 2);
  const coverOpacityAttribute = new THREE.InstancedBufferAttribute(coverAtlas.opacity, 1);
  coverGeometry.setAttribute('uvOffset', coverUvOffsetAttribute);
  coverGeometry.setAttribute('uvScale', coverUvScaleAttribute);
  coverGeometry.setAttribute('instanceOpacity', coverOpacityAttribute);

  const texture = noteTexture();
  const noteGeometry = new THREE.PlaneGeometry(NOTE_SIZE, NOTE_SIZE);
  const noteMaterial = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    color: 0xffffff,
  });
  const notes = new THREE.InstancedMesh(noteGeometry, noteMaterial, layout.poses.length);
  notes.renderOrder = 1;
  covers.renderOrder = 2;

  for (let index = 0; index < layout.poses.length; index += 1) {
    const pose = layout.poses[index];
    cards.setMatrixAt(index, instanceMatrix(pose, 0));
    cards.setColorAt(index, poseColor(pose));
    covers.setMatrixAt(index, instanceMatrix(pose, COVER_DEPTH));
    notes.setMatrixAt(index, instanceMatrix(pose, NOTE_DEPTH));
    notes.setColorAt(index, pose.fill ? new THREE.Color(0x3b4354) : new THREE.Color(0xf3f4f6));
  }
  cards.instanceMatrix.needsUpdate = true;
  covers.instanceMatrix.needsUpdate = true;
  notes.instanceMatrix.needsUpdate = true;
  if (cards.instanceColor !== null) cards.instanceColor.needsUpdate = true;
  if (notes.instanceColor !== null) notes.instanceColor.needsUpdate = true;

  const outline = createFocusOutline(layout.cardWidth, layout.cardHeight);
  const group = new THREE.Group();
  group.add(cards);
  group.add(covers);
  group.add(notes);
  group.add(outline.mesh);

  let weights = new Map<number, number>();
  let alignments = new Map<number, number>();
  function setWeightAt(index: number, weight: number, rotationY: number, alignment: number): void {
    const source = layout.poses[index];
    if (source === undefined) return;
    const pose = alignFocusPose(source, layout.radius, rotationY, alignment);
    const scale = focusScaleAt(weight);
    const advance = focusAdvanceAt(weight);
    const heightOffset = focusHeightOffsetAt(pose.y, Math.max(weight, alignment));
    cards.setMatrixAt(index, instanceMatrix(pose, advance, heightOffset, scale));
    covers.setMatrixAt(
      index,
      instanceMatrix(pose, advance + COVER_DEPTH * scale, heightOffset, scale),
    );
    notes.setMatrixAt(
      index,
      instanceMatrix(pose, advance + NOTE_DEPTH * scale, heightOffset, scale),
    );
  }

  function setFocusWeights(
    nextWeights: FocusWeights,
    focusAngle: number,
    rotationY: number,
    nextAlignments: FocusAlignments,
  ): void {
    const changed = new Set<number>([
      ...weights.keys(),
      ...nextWeights.keys(),
      ...alignments.keys(),
      ...nextAlignments.keys(),
    ]);
    for (const index of changed) {
      const next = nextWeights.get(index) ?? 0;
      const alignment = nextAlignments.get(index) ?? 0;
      if (
        alignment > 0 ||
        (weights.get(index) ?? 0) !== next ||
        (alignments.get(index) ?? 0) !== alignment
      ) {
        setWeightAt(index, next, rotationY, alignment);
      }
    }
    weights = new Map([...nextWeights].filter(([, value]) => value >= 0.0001));
    alignments = new Map([...nextAlignments].filter(([, value]) => value >= 0.0001));
    const entry = [...weights].sort((a, b) => b[1] - a[1])[0];
    const source = entry === undefined ? undefined : layout.poses[entry[0]];
    if (entry === undefined || source === undefined) {
      outline.setVisible(false);
    } else {
      const weight = entry[1];
      const pose = alignFocusPose(
        source,
        layout.radius,
        rotationY,
        nextAlignments.get(entry[0]) ?? 0,
      );
      outline.setFocusPose(
        pose,
        focusScaleAt(weight),
        focusAdvanceAt(weight),
        focusHeightOffsetAt(pose.y, Math.max(weight, nextAlignments.get(entry[0]) ?? 0)),
      );
      outline.setOpacity(weight);
      outline.setVisible(true);
    }
    brightness.uFocusAngle.value = focusAngle;
    cards.instanceMatrix.needsUpdate = true;
    covers.instanceMatrix.needsUpdate = true;
    notes.instanceMatrix.needsUpdate = true;
  }
  return {
    group,
    mesh: cards,
    cover: {
      uvOffset: coverAtlas.uvOffset,
      uvScale: coverAtlas.uvScale,
      opacity: coverAtlas.opacity,
      commit(): void {
        coverUvOffsetAttribute.needsUpdate = true;
        coverUvScaleAttribute.needsUpdate = true;
        coverOpacityAttribute.needsUpdate = true;
      },
    },
    setFocusWeights,
    outlineVisible: () => outline.mesh.visible,
    dispose() {
      geometry.dispose();
      material.dispose();
      coverGeometry.dispose();
      coverMaterial.dispose();
      noteGeometry.dispose();
      noteMaterial.dispose();
      texture.dispose();
      outline.dispose();
    },
  };
}
