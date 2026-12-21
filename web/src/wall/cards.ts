import * as THREE from 'three';
import type { WallLayout, WallPose } from './layout.ts';
import type { CoverAtlas } from './texture.ts';

const CARD_DEPTH = 0.06;
const COVER_DEPTH = CARD_DEPTH / 2 + 0.007;
const NOTE_SIZE = 0.26;
const TITLE_WIDTH = 512;
const TITLE_ROW_HEIGHT = 64;

function hashId(id: string): number {
  let value = 0;
  for (let index = 0; index < id.length; index += 1) {
    value = (value * 31 + id.charCodeAt(index)) | 0;
  }
  return Math.abs(value);
}

function poseColor(pose: WallPose): THREE.Color {
  if (pose.fill || pose.track === null) return new THREE.Color(0x1b202b);
  const hash = hashId(pose.track.id);
  const hueBase = pose.track.platform === 'qq' ? 0.44 : 0.99;
  const hue = (hueBase + ((hash % 17) - 8) * 0.006 + 1) % 1;
  const lightness = 0.17 + ((hash >> 4) % 10) / 100;
  return new THREE.Color().setHSL(hue, 0.34, lightness);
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

function detailTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context !== null) {
    context.strokeStyle = 'rgb(255 255 255 / 0.34)';
    context.lineWidth = 3;
    context.beginPath();
    context.roundRect(5, 5, 118, 118, 12);
    context.stroke();
    context.fillStyle = 'rgb(255 255 255 / 0.55)';
    context.fillRect(96, 14, 18, 5);
    const gradient = context.createLinearGradient(0, 64, 0, 123);
    gradient.addColorStop(0, 'rgb(0 0 0 / 0)');
    gradient.addColorStop(1, 'rgb(0 0 0 / 0.38)');
    context.fillStyle = gradient;
    context.fillRect(5, 64, 118, 59);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function titleAtlas(titles: readonly string[]): { texture: THREE.CanvasTexture; rowOf: Map<string, number> } {
  const canvas = document.createElement('canvas');
  canvas.width = TITLE_WIDTH;
  canvas.height = TITLE_ROW_HEIGHT * titles.length;
  const context = canvas.getContext('2d');
  const rowOf = new Map<string, number>();
  if (context !== null) {
    context.font = 'bold 28px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (let row = 0; row < titles.length; row += 1) {
      rowOf.set(titles[row], row);
      if (titles[row] === '') continue;
      context.fillStyle = 'rgb(0 0 0 / 0.55)';
      context.fillRect(0, row * TITLE_ROW_HEIGHT, TITLE_WIDTH, TITLE_ROW_HEIGHT);
      context.fillStyle = '#f8fafc';
      context.fillText(titles[row], TITLE_WIDTH / 2, row * TITLE_ROW_HEIGHT + TITLE_ROW_HEIGHT / 2);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return { texture, rowOf };
}

function instanceMatrix(pose: WallPose, distance: number, heightOffset = 0): THREE.Matrix4 {
  const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, pose.rotationY, 0));
  const position = new THREE.Vector3(
    pose.x - Math.sin(pose.angle) * distance,
    pose.y + heightOffset,
    pose.z + Math.cos(pose.angle) * distance,
  );
  return new THREE.Matrix4().compose(position, quaternion, new THREE.Vector3(1, 1, 1));
}

export interface RippleUniforms {
  center: THREE.Vector3;
  time: { value: number };
}

export interface WallCards {
  group: THREE.Group;
  mesh: THREE.InstancedMesh;
  ripple: RippleUniforms;
  cover: {
    uvOffset: Float32Array;
    uvScale: Float32Array;
    opacity: Float32Array;
    commit: () => void;
  };
  dispose: () => void;
}

export function createCards(layout: WallLayout, coverAtlas: CoverAtlas): WallCards {
  const ripple: RippleUniforms = {
    center: new THREE.Vector3(1e6, 1e6, 1e6),
    time: { value: 100 },
  };
  const geometry = new THREE.BoxGeometry(layout.cardWidth, layout.cardHeight, CARD_DEPTH);
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRippleCenter = { value: ripple.center };
    shader.uniforms.uRippleTime = ripple.time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRippleCenter;\nuniform float uRippleTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 rippleWorld = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
         float rippleDistance = distance(rippleWorld.xz, uRippleCenter.xz);
         float rippleWave = sin(rippleDistance * 6.0 - uRippleTime * 10.0) * exp(-rippleDistance * 0.6) * exp(-uRippleTime * 1.4);
         transformed += vec3(0.0, 0.0, rippleWave * 0.12);`,
      );
  };
  const cards = new THREE.InstancedMesh(geometry, material, layout.poses.length);

  const detailMap = detailTexture();
  const detailGeometry = new THREE.PlaneGeometry(layout.cardWidth * 0.98, layout.cardHeight * 0.98);
  const detailMaterial = new THREE.MeshBasicMaterial({
    map: detailMap,
    transparent: true,
    depthWrite: false,
    color: 0xffffff,
  });
  const details = new THREE.InstancedMesh(detailGeometry, detailMaterial, layout.poses.length);

  const coverGeometry = new THREE.PlaneGeometry(layout.cardWidth * 0.98, layout.cardHeight * 0.98);
  const coverMaterial = new THREE.ShaderMaterial({
    uniforms: { map: { value: coverAtlas.texture } },
    vertexShader: `
      attribute vec2 uvOffset;
      attribute vec2 uvScale;
      attribute float instanceOpacity;
      varying vec2 vUv;
      varying float vOpacity;
      void main() {
        vUv = uvOffset + uv * uvScale;
        vOpacity = instanceOpacity;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D map;
      varying vec2 vUv;
      varying float vOpacity;
      void main() {
        vec4 texel = texture2D(map, vUv);
        float alpha = texel.a * vOpacity;
        if (alpha < 0.02) discard;
        gl_FragColor = vec4(texel.rgb, alpha);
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

  const titles = [
    '',
    ...new Set(layout.poses.map((pose) => pose.track?.title ?? '').filter((title) => title !== '')),
  ];
  const atlas = titleAtlas(titles);
  const titleGeometry = new THREE.PlaneGeometry(layout.cardWidth * 0.9, 0.2);
  const offsets = new Float32Array(layout.poses.length * 2);
  const scales = new Float32Array(layout.poses.length * 2);
  const titleMaterial = new THREE.ShaderMaterial({
    uniforms: { map: { value: atlas.texture } },
    vertexShader: `
      attribute vec2 uvOffset;
      attribute vec2 uvScale;
      varying vec2 vUv;
      void main() {
        vUv = uvOffset + uv * uvScale;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D map;
      varying vec2 vUv;
      void main() {
        vec4 texel = texture2D(map, vUv);
        if (texel.a < 0.02) discard;
        gl_FragColor = texel;
      }
    `,
    transparent: true,
    depthWrite: false,
  });
  const titlePlanes = new THREE.InstancedMesh(titleGeometry, titleMaterial, layout.poses.length);
  const rowCount = Math.max(1, titles.length);

  for (let index = 0; index < layout.poses.length; index += 1) {
    const pose = layout.poses[index];
    cards.setMatrixAt(index, instanceMatrix(pose, 0));
    cards.setColorAt(index, poseColor(pose));
    details.setMatrixAt(index, instanceMatrix(pose, CARD_DEPTH / 2 + 0.005));
    details.setColorAt(index, new THREE.Color(0xd7e2e8));
    covers.setMatrixAt(index, instanceMatrix(pose, COVER_DEPTH));
    notes.setMatrixAt(index, instanceMatrix(pose, CARD_DEPTH / 2 + 0.01));
    notes.setColorAt(index, pose.fill ? new THREE.Color(0x3b4354) : new THREE.Color(0xf3f4f6));
    titlePlanes.setMatrixAt(index, instanceMatrix(pose, CARD_DEPTH / 2 + 0.015, -layout.cardHeight * 0.32));
    const row = atlas.rowOf.get(pose.track?.title ?? '') ?? 0;
    offsets[index * 2] = 0;
    offsets[index * 2 + 1] = row / rowCount;
    scales[index * 2] = 1;
    scales[index * 2 + 1] = 1 / rowCount;
  }
  cards.instanceMatrix.needsUpdate = true;
  details.instanceMatrix.needsUpdate = true;
  covers.instanceMatrix.needsUpdate = true;
  notes.instanceMatrix.needsUpdate = true;
  titlePlanes.instanceMatrix.needsUpdate = true;
  if (cards.instanceColor !== null) cards.instanceColor.needsUpdate = true;
  if (details.instanceColor !== null) details.instanceColor.needsUpdate = true;
  if (notes.instanceColor !== null) notes.instanceColor.needsUpdate = true;
  titleGeometry.setAttribute('uvOffset', new THREE.InstancedBufferAttribute(offsets, 2));
  titleGeometry.setAttribute('uvScale', new THREE.InstancedBufferAttribute(scales, 2));

  const group = new THREE.Group();
  group.add(cards);
  group.add(details);
  group.add(covers);
  group.add(notes);
  group.add(titlePlanes);
  return {
    group,
    mesh: cards,
    ripple,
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
    dispose() {
      geometry.dispose();
      material.dispose();
      detailGeometry.dispose();
      detailMaterial.dispose();
      detailMap.dispose();
      coverGeometry.dispose();
      coverMaterial.dispose();
      noteGeometry.dispose();
      noteMaterial.dispose();
      texture.dispose();
      titleGeometry.dispose();
      titleMaterial.dispose();
      atlas.texture.dispose();
    },
  };
}
