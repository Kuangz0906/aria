import * as THREE from 'three';
import type { CoverTier } from './load-queue.ts';

export const BASE_ATLAS_TILE = 128;
export const DETAIL_TEXTURE_TILE = 512;
export const DETAIL_TEXTURE_LAYERS = 65;

export interface CoverAtlas {
  texture: THREE.CanvasTexture;
  uvOffset: Float32Array;
  uvScale: Float32Array;
  opacity: Float32Array;
  slotOf: (index: number) => number | undefined;
  assign: (index: number, image: CanvasImageSource) => number | undefined;
  flush: () => void;
  dispose: () => void;
}

export interface DetailCoverArray {
  texture: THREE.DataArrayTexture;
  layer: Float32Array;
  opacity: Float32Array;
  slotOf: (index: number) => number | undefined;
  assign: (index: number, image: CanvasImageSource) => number | undefined;
  flush: () => void;
  dispose: () => void;
}

export function createCoverAtlas(
  poseCount: number,
  columns = 16,
  rows = 16,
  tile = 128,
): CoverAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = columns * tile;
  canvas.height = rows * tile;
  const context = canvas.getContext('2d');
  if (context !== null) {
    context.fillStyle = '#111722';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  const uvOffset = new Float32Array(poseCount * 2);
  const uvScale = new Float32Array(poseCount * 2);
  const opacity = new Float32Array(poseCount);
  const slotCount = columns * rows;

  const slotOfIndex = new Map<number, number>();
  const indexAtSlot = new Map<number, number>();
  const lastUsed = new Map<number, number>();
  let clock = 0;
  let nextSlot = 0;
  let pendingUpload = false;

  function setUv(index: number, slot: number): void {
    const column = slot % columns;
    const row = Math.floor(slot / columns);
    uvOffset[index * 2] = column / columns;
    // CanvasTexture flips Y: v=1 is the canvas top. Subtract the tile height
    // so slot row N reads canvas row N and keeps the artwork upright.
    uvOffset[index * 2 + 1] = 1 - (row + 1) / rows;
    uvScale[index * 2] = 1 / columns;
    uvScale[index * 2 + 1] = 1 / rows;
  }

  function release(index: number): void {
    uvScale[index * 2] = 0;
    uvScale[index * 2 + 1] = 0;
    opacity[index] = 0;
  }

  function assign(index: number, image: CanvasImageSource): number | undefined {
    let slot = slotOfIndex.get(index);
    let evictedIndex: number | undefined;
    if (slot === undefined) {
      if (slotOfIndex.size < slotCount) {
        slot = nextSlot;
        nextSlot += 1;
      } else {
        let oldestSlot = 0;
        let oldestTime = Number.POSITIVE_INFINITY;
        for (const [candidate, time] of lastUsed) {
          if (time < oldestTime) {
            oldestTime = time;
            oldestSlot = candidate;
          }
        }
        slot = oldestSlot;
        evictedIndex = indexAtSlot.get(slot);
        if (evictedIndex !== undefined) {
          slotOfIndex.delete(evictedIndex);
          release(evictedIndex);
        }
      }
      slotOfIndex.set(index, slot);
    }

    indexAtSlot.set(slot, index);
    lastUsed.set(slot, ++clock);

    if (context !== null) {
      const column = slot % columns;
      const row = Math.floor(slot / columns);
      context.drawImage(image, column * tile, row * tile, tile, tile);
    }
    setUv(index, slot);
    opacity[index] = 0;
    pendingUpload = true;
    return evictedIndex;
  }

  return {
    texture,
    uvOffset,
    uvScale,
    opacity,
    slotOf(index: number): number | undefined {
      return slotOfIndex.get(index);
    },
    assign,
    flush(): void {
      if (!pendingUpload) return;
      texture.needsUpdate = true;
      pendingUpload = false;
    },
    dispose(): void {
      texture.dispose();
    },
  };
}

export function createDetailCoverArray(
  poseCount: number,
  layers = DETAIL_TEXTURE_LAYERS,
  tile = DETAIL_TEXTURE_TILE,
): DetailCoverArray {
  const layerCount = Math.max(1, Math.floor(layers));
  const tileSize = Math.max(1, Math.floor(tile));
  const bytesPerLayer = tileSize * tileSize * 4;
  let pixels: Uint8Array | null = null;
  const texture = new THREE.DataArrayTexture(null, tileSize, tileSize, layerCount);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;

  const canvas = document.createElement('canvas');
  canvas.width = tileSize;
  canvas.height = tileSize;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context !== null) {
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
  }

  const layer = new Float32Array(poseCount);
  const opacity = new Float32Array(poseCount);
  const slotOfIndex = new Map<number, number>();
  const indexAtSlot = new Map<number, number>();
  const lastUsed = new Map<number, number>();
  const pendingSlots = new Set<number>();
  let clock = 0;
  let nextSlot = 0;

  function release(index: number): void {
    layer[index] = 0;
    opacity[index] = 0;
  }

  function assign(index: number, image: CanvasImageSource): number | undefined {
    let slot = slotOfIndex.get(index);
    let evictedIndex: number | undefined;
    if (slot === undefined) {
      if (slotOfIndex.size < layerCount) {
        slot = nextSlot;
        nextSlot += 1;
      } else {
        let oldestSlot = 0;
        let oldestTime = Number.POSITIVE_INFINITY;
        for (const [candidate, time] of lastUsed) {
          if (time < oldestTime) {
            oldestTime = time;
            oldestSlot = candidate;
          }
        }
        slot = oldestSlot;
        evictedIndex = indexAtSlot.get(slot);
        if (evictedIndex !== undefined) {
          slotOfIndex.delete(evictedIndex);
          release(evictedIndex);
        }
      }
      slotOfIndex.set(index, slot);
    }
    indexAtSlot.set(slot, index);
    lastUsed.set(slot, ++clock);

    if (context !== null) {
      // Empty walls and broken-cover fixtures should not reserve ~68 MB for
      // layers they never use. The first decoded cover allocates the array;
      // each later flush still uploads only the layers that changed.
      if (pixels === null) pixels = new Uint8Array(bytesPerLayer * layerCount);
      context.clearRect(0, 0, tileSize, tileSize);
      context.drawImage(image, 0, 0, tileSize, tileSize);
      pixels.set(context.getImageData(0, 0, tileSize, tileSize).data, slot * bytesPerLayer);
      texture.image.data = pixels;
    }
    layer[index] = slot;
    opacity[index] = 0;
    pendingSlots.add(slot);
    return evictedIndex;
  }

  return {
    texture,
    layer,
    opacity,
    slotOf(index: number): number | undefined {
      return slotOfIndex.get(index);
    },
    assign,
    flush(): void {
      if (pendingSlots.size === 0) return;
      if (pixels === null) return;
      for (const slot of pendingSlots) texture.addLayerUpdate(slot);
      pendingSlots.clear();
      texture.needsUpdate = true;
    },
    dispose(): void {
      texture.dispose();
    },
  };
}

export function coverSourceUrl(url: string, tier: CoverTier): string {
  if (url.startsWith('data:')) return url;
  const size = tier === 'large' ? 'l' : 's';
  return `/api/cover?url=${encodeURIComponent(url)}&size=${size}`;
}
