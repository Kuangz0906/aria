import * as THREE from 'three';
import type { WallLayout, WallPose } from './layout.ts';
import type { CoverAtlas, DetailCoverArray } from './texture.ts';
import {
  focusAdvanceAt,
  focusHeightOffsetAt,
  focusScaleAt,
} from './transition.ts';
import type { FocusWeights } from './transition.ts';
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

function writePoseColor(pose: WallPose, target: THREE.Color): THREE.Color {
  if (pose.fill || pose.track === null) return target.setHex(0x1b202b);
  if (!pose.track.playable) return target.setHex(UNPLAYABLE_BASE);
  const hash = hashId(pose.track.id);
  const hueBase = pose.track.platform === 'qq' ? 0.44 : 0.99;
  const hue = (hueBase + ((hash % 17) - 8) * 0.006 + 1) % 1;
  const lightness = 0.17 + ((hash >> 4) % 10) / 100;
  return target.setHSL(hue, 0.34, lightness);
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

export function writeInstanceMatrix(
  target: Float32Array | number[],
  offset: number,
  pose: WallPose,
  distance: number,
  heightOffset = 0,
  scale = 1,
): void {
  writeResolvedMatrix(
    target,
    offset,
    pose.x - Math.sin(pose.angle) * distance,
    pose.y + heightOffset,
    pose.z + Math.cos(pose.angle) * distance,
    Math.cos(pose.rotationY),
    Math.sin(pose.rotationY),
    scale,
  );
}

function writeResolvedMatrix(
  target: Float32Array | number[],
  offset: number,
  x: number,
  y: number,
  z: number,
  cos: number,
  sin: number,
  scale: number,
): void {
  target[offset] = cos * scale;
  target[offset + 1] = 0;
  target[offset + 2] = -sin * scale;
  target[offset + 3] = 0;
  target[offset + 4] = 0;
  target[offset + 5] = scale;
  target[offset + 6] = 0;
  target[offset + 7] = 0;
  target[offset + 8] = sin * scale;
  target[offset + 9] = 0;
  target[offset + 10] = cos * scale;
  target[offset + 11] = 0;
  target[offset + 12] = x;
  target[offset + 13] = y;
  target[offset + 14] = z;
  target[offset + 15] = 1;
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
  detail: {
    layer: Float32Array;
    opacity: Float32Array;
    commit: () => void;
  };
  hero: {
    setImage: (index: number, image: CanvasImageSource, grey: number) => void;
  };
  setRenderPoses: (
    poses: readonly WallPose[],
    scales?: ArrayLike<number> | null,
  ) => void;
  setFocusWeights: (weights: FocusWeights, focusAngle: number) => void;
  outlineVisible: () => boolean;
  dispose: () => void;
}

export function createCards(
  layout: WallLayout,
  coverAtlas: CoverAtlas,
  detailCovers: DetailCoverArray,
): WallCards {
  const brightness = createBrightnessUniforms({ fadeDistance: layout.angularStep * 6 });
  const geometry = new THREE.BoxGeometry(layout.cardWidth, layout.cardHeight, CARD_DEPTH);
  geometry.setAttribute('aAngle', createAngleAttribute(layout.poses));
  const cardAngleAttribute = geometry.getAttribute('aAngle') as THREE.InstancedBufferAttribute;
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  material.onBeforeCompile = (shader) => {
    injectCardBrightness(shader, brightness);
  };
  const cards = new THREE.InstancedMesh(geometry, material, layout.poses.length);

  const coverGeometry = new THREE.PlaneGeometry(layout.cardWidth, layout.cardHeight);
  coverGeometry.setAttribute('aAngle', createAngleAttribute(layout.poses));
  const coverAngleAttribute = coverGeometry.getAttribute('aAngle') as THREE.InstancedBufferAttribute;
  coverGeometry.setAttribute('aGrey', createGreyAttribute(layout.poses));
  const coverMaterial = new THREE.ShaderMaterial({
    uniforms: {
      map: { value: coverAtlas.texture },
      detailMap: { value: detailCovers.texture },
      ...brightness,
    },
    vertexShader: `
      attribute vec2 uvOffset;
      attribute vec2 uvScale;
      attribute float instanceOpacity;
      attribute float detailLayer;
      attribute float detailOpacity;
      attribute float aAngle;
      attribute float aGrey;
      ${BRIGHTNESS_UNIFORM_DECL}
      varying vec2 vUv;
      varying vec2 vDetailUv;
      varying float vDetailLayer;
      varying float vOpacity;
      varying float vDetailOpacity;
      varying float vBrightness;
      varying float vGrey;
      ${BRIGHTNESS_GLSL}
      void main() {
        vUv = uvOffset + uv * uvScale;
        // DataArrayTexture rows are uploaded top-to-bottom with flipY disabled.
        vDetailUv = vec2(uv.x, 1.0 - uv.y);
        vDetailLayer = detailLayer;
        vOpacity = instanceOpacity;
        vDetailOpacity = detailOpacity;
        vGrey = aGrey;
        vBrightness = focusBrightness(aAngle, uFocusAngle, uFadeDistance, uMinBrightness);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D map;
      uniform sampler2DArray detailMap;
      varying vec2 vUv;
      varying vec2 vDetailUv;
      varying float vDetailLayer;
      varying float vOpacity;
      varying float vDetailOpacity;
      varying float vBrightness;
      varying float vGrey;
      void main() {
        vec4 base = texture2D(map, vUv);
        vec4 detail = vec4(0.0);
        if (vDetailOpacity > 0.001) {
          detail = texture(detailMap, vec3(vDetailUv, vDetailLayer));
        }
        float detailMix = clamp(vDetailOpacity * detail.a, 0.0, 1.0);
        vec4 texel = mix(base, detail, detailMix);
        float alpha = max(base.a * vOpacity, detailMix);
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
  const detailLayerAttribute = new THREE.InstancedBufferAttribute(detailCovers.layer, 1);
  const detailOpacityAttribute = new THREE.InstancedBufferAttribute(detailCovers.opacity, 1);
  coverGeometry.setAttribute('uvOffset', coverUvOffsetAttribute);
  coverGeometry.setAttribute('uvScale', coverUvScaleAttribute);
  coverGeometry.setAttribute('instanceOpacity', coverOpacityAttribute);
  coverGeometry.setAttribute('detailLayer', detailLayerAttribute);
  coverGeometry.setAttribute('detailOpacity', detailOpacityAttribute);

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

  const heroTexture = new THREE.Texture();
  heroTexture.colorSpace = THREE.SRGBColorSpace;
  heroTexture.generateMipmaps = true;
  heroTexture.minFilter = THREE.LinearMipmapLinearFilter;
  heroTexture.magFilter = THREE.LinearFilter;
  const heroGeometry = new THREE.PlaneGeometry(layout.cardWidth, layout.cardHeight);
  const heroMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: heroTexture },
      uOpacity: { value: 0 },
      uGrey: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uOpacity;
      uniform float uGrey;
      varying vec2 vUv;
      void main() {
        vec4 texel = texture2D(uMap, vUv);
        float alpha = texel.a * uOpacity;
        if (alpha < 0.02) discard;
        float luma = dot(texel.rgb, vec3(0.299, 0.587, 0.114));
        vec3 color = mix(texel.rgb, vec3(luma), uGrey) * mix(1.0, ${UNPLAYABLE_DIM.toFixed(2)}, uGrey);
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
  });
  const hero = new THREE.Mesh(heroGeometry, heroMaterial);
  hero.visible = false;
  hero.renderOrder = 3;
  hero.matrixAutoUpdate = false;
  let heroReady = false;
  let heroIndex: number | null = null;

  const cardMatrixData = cards.instanceMatrix.array as Float32Array;
  const coverMatrixData = covers.instanceMatrix.array as Float32Array;
  const noteMatrixData = notes.instanceMatrix.array as Float32Array;
  const color = new THREE.Color();
  let weights = new Map<number, number>();
  let renderPoses: readonly WallPose[] = layout.poses;
  let renderScales: ArrayLike<number> | null = null;
  let focusAngle = 0;

  function writePoseMatrices(index: number, pose: WallPose, weight: number): void {
    const scale = focusScaleAt(weight) * renderScaleAt(index);
    const advance = focusAdvanceAt(weight);
    const y = pose.y + focusHeightOffsetAt(pose.y, weight);
    const cos = Math.cos(pose.rotationY);
    const sin = Math.sin(pose.rotationY);
    const sinAngle = Math.sin(pose.angle);
    const cosAngle = Math.cos(pose.angle);
    const cardDistance = advance;
    const coverDistance = advance + COVER_DEPTH * scale;
    const noteDistance = advance + NOTE_DEPTH * scale;
    writeResolvedMatrix(
      cardMatrixData,
      index * 16,
      pose.x - sinAngle * cardDistance,
      y,
      pose.z + cosAngle * cardDistance,
      cos,
      sin,
      scale,
    );
    writeResolvedMatrix(
      coverMatrixData,
      index * 16,
      pose.x - sinAngle * coverDistance,
      y,
      pose.z + cosAngle * coverDistance,
      cos,
      sin,
      scale,
    );
    writeResolvedMatrix(
      noteMatrixData,
      index * 16,
      pose.x - sinAngle * noteDistance,
      y,
      pose.z + cosAngle * noteDistance,
      cos,
      sin,
      scale,
    );
  }

  for (let index = 0; index < layout.poses.length; index += 1) {
    const pose = layout.poses[index];
    writePoseMatrices(index, pose, 0);
    cards.setColorAt(index, writePoseColor(pose, color));
    notes.setColorAt(index, color.setHex(pose.fill ? 0x3b4354 : 0xf3f4f6));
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
  group.add(hero);
  group.add(outline.mesh);

  function renderScaleAt(index: number): number {
    return renderScales?.[index] ?? 1;
  }

  function setWeightAt(index: number, weight: number): void {
    const pose = renderPoses[index];
    if (pose === undefined) return;
    writePoseMatrices(index, pose, weight);
  }

  function syncFocusPresentation(): void {
    let entry: [number, number] | undefined;
    for (const candidate of weights) {
      if (entry === undefined || candidate[1] > entry[1]) entry = candidate;
    }
    const pose = entry === undefined ? undefined : renderPoses[entry[0]];
    if (entry === undefined || pose === undefined) {
      outline.setVisible(false);
      hero.visible = false;
    } else {
      const weight = entry[1];
      const scale = focusScaleAt(weight) * renderScaleAt(entry[0]);
      const advance = focusAdvanceAt(weight);
      const heightOffset = focusHeightOffsetAt(pose.y, weight);
      outline.setFocusPose(pose, scale, advance, heightOffset);
      outline.setOpacity(weight);
      outline.setVisible(true);
      hero.visible = heroReady && heroIndex === entry[0] && weight > 0.0001;
      if (hero.visible) {
        writeInstanceMatrix(
          hero.matrix.elements,
          0,
          pose,
          advance + (COVER_DEPTH + 0.003) * scale,
          heightOffset,
          scale,
        );
        hero.matrixWorldNeedsUpdate = true;
        heroMaterial.uniforms.uOpacity.value = weight;
      }
    }
  }

  function setRenderPoses(
    nextPoses: readonly WallPose[],
    nextScales: ArrayLike<number> | null = null,
  ): void {
    renderPoses = nextPoses;
    renderScales = nextScales;
    const cardAngles = cardAngleAttribute.array as Float32Array;
    const coverAngles = coverAngleAttribute.array as Float32Array;
    for (let index = 0; index < layout.poses.length; index += 1) {
      const pose = renderPoses[index];
      if (pose === undefined) continue;
      setWeightAt(index, weights.get(index) ?? 0);
      cardAngles[index] = pose.angle;
      coverAngles[index] = pose.angle;
    }
    cards.instanceMatrix.needsUpdate = true;
    covers.instanceMatrix.needsUpdate = true;
    notes.instanceMatrix.needsUpdate = true;
    cardAngleAttribute.needsUpdate = true;
    coverAngleAttribute.needsUpdate = true;
    syncFocusPresentation();
  }

  function setFocusWeights(nextWeights: FocusWeights, nextFocusAngle: number): void {
    focusAngle = nextFocusAngle;
    if (weights.size === 0 && nextWeights.size === 0) {
      brightness.uFocusAngle.value = focusAngle;
      syncFocusPresentation();
      return;
    }
    const changed = new Set<number>([...weights.keys(), ...nextWeights.keys()]);
    let geometryChanged = false;
    for (const index of changed) {
      const next = nextWeights.get(index) ?? 0;
      if ((weights.get(index) ?? 0) !== next) {
        setWeightAt(index, next);
        geometryChanged = true;
      }
    }
    weights = new Map([...nextWeights].filter(([, value]) => value >= 0.0001));
    syncFocusPresentation();
    brightness.uFocusAngle.value = focusAngle;
    if (geometryChanged) {
      cards.instanceMatrix.needsUpdate = true;
      covers.instanceMatrix.needsUpdate = true;
      notes.instanceMatrix.needsUpdate = true;
    }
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
    detail: {
      layer: detailCovers.layer,
      opacity: detailCovers.opacity,
      commit(): void {
        detailLayerAttribute.needsUpdate = true;
        detailOpacityAttribute.needsUpdate = true;
      },
    },
    hero: {
      setImage(index: number, image: CanvasImageSource, grey: number): void {
        heroTexture.image = image;
        heroTexture.needsUpdate = true;
        heroMaterial.uniforms.uGrey.value = grey;
        heroReady = true;
        heroIndex = index;
      },
    },
    setRenderPoses,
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
      heroGeometry.dispose();
      heroMaterial.dispose();
      heroTexture.dispose();
      outline.dispose();
    },
  };
}
