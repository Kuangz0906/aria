import * as THREE from 'three';
import type { WallLayout, WallPose } from './layout.ts';

const CARD_DEPTH = 0.06;
const NOTE_SIZE = 0.28;

function hashId(id: string): number {
  let value = 0;
  for (let index = 0; index < id.length; index += 1) {
    value = (value * 31 + id.charCodeAt(index)) | 0;
  }
  return Math.abs(value);
}

function poseColor(pose: WallPose): THREE.Color {
  if (pose.fill || pose.track === null) return new THREE.Color(0x1b202b);
  const base = pose.track.platform === 'qq' ? 0x2f9e78 : 0x9e3f45;
  const color = new THREE.Color(base);
  const lightness = 0.28 + (hashId(pose.track.id) % 14) / 100;
  color.offsetHSL(0, 0, lightness - 0.3);
  return color;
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

function instanceMatrix(pose: WallPose, distance: number): THREE.Matrix4 {
  const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, pose.rotationY, 0));
  const position = new THREE.Vector3(
    pose.x - Math.sin(pose.angle) * distance,
    pose.y,
    pose.z + Math.cos(pose.angle) * distance,
  );
  return new THREE.Matrix4().compose(position, quaternion, new THREE.Vector3(1, 1, 1));
}

export interface WallCards {
  group: THREE.Group;
  dispose: () => void;
}

export function createCards(layout: WallLayout): WallCards {
  const geometry = new THREE.BoxGeometry(layout.cardWidth, layout.cardHeight, CARD_DEPTH);
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const cards = new THREE.InstancedMesh(geometry, material, layout.poses.length);
  const texture = noteTexture();
  const noteGeometry = new THREE.PlaneGeometry(NOTE_SIZE, NOTE_SIZE);
  const noteMaterial = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    color: 0xffffff,
  });
  const notes = new THREE.InstancedMesh(noteGeometry, noteMaterial, layout.poses.length);

  for (let index = 0; index < layout.poses.length; index += 1) {
    const pose = layout.poses[index];
    cards.setMatrixAt(index, instanceMatrix(pose, 0));
    cards.setColorAt(index, poseColor(pose));
    notes.setMatrixAt(index, instanceMatrix(pose, CARD_DEPTH / 2 + 0.01));
    notes.setColorAt(index, pose.fill ? new THREE.Color(0x3b4354) : new THREE.Color(0xf3f4f6));
  }
  cards.instanceMatrix.needsUpdate = true;
  notes.instanceMatrix.needsUpdate = true;
  if (cards.instanceColor !== null) cards.instanceColor.needsUpdate = true;
  if (notes.instanceColor !== null) notes.instanceColor.needsUpdate = true;

  const group = new THREE.Group();
  group.add(cards);
  group.add(notes);
  return {
    group,
    dispose() {
      geometry.dispose();
      material.dispose();
      noteGeometry.dispose();
      noteMaterial.dispose();
      texture.dispose();
    },
  };
}
