import * as THREE from 'three';
import type { WallPose } from './layout.ts';
import { FOCUS_ADVANCE, DEFAULT_FADE_DISTANCE, MIN_BRIGHTNESS, type FocusConfig } from './focus.ts';

export interface BrightnessUniforms {
  uFocusAngle: { value: number };
  uFadeDistance: { value: number };
  uMinBrightness: { value: number };
}

export function createBrightnessUniforms(config: FocusConfig = {}): BrightnessUniforms {
  return {
    uFocusAngle: { value: 0 },
    uFadeDistance: { value: config.fadeDistance ?? DEFAULT_FADE_DISTANCE },
    uMinBrightness: { value: config.minBrightness ?? MIN_BRIGHTNESS },
  };
}

export const BRIGHTNESS_GLSL = `
float focusBrightness(float angle, float focusAngle, float fadeDistance, float minBrightness) {
  float delta = mod(angle - focusAngle + 3.141592653589793, 6.283185307179586) - 3.141592653589793;
  float dist = abs(delta);
  return clamp(1.0 - (dist / fadeDistance) * (1.0 - minBrightness), minBrightness, 1.0);
}
`;

export const BRIGHTNESS_UNIFORM_DECL = `
uniform float uFocusAngle;
uniform float uFadeDistance;
uniform float uMinBrightness;
`;

export function createAngleAttribute(poses: readonly WallPose[]): THREE.InstancedBufferAttribute {
  const angles = new Float32Array(poses.length);
  for (let index = 0; index < poses.length; index += 1) angles[index] = poses[index].angle;
  return new THREE.InstancedBufferAttribute(angles, 1);
}

export function injectCardBrightness(
  shader: THREE.WebGLProgramParametersWithUniforms,
  uniforms: BrightnessUniforms,
): void {
  shader.uniforms.uFocusAngle = uniforms.uFocusAngle;
  shader.uniforms.uFadeDistance = uniforms.uFadeDistance;
  shader.uniforms.uMinBrightness = uniforms.uMinBrightness;
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
${BRIGHTNESS_UNIFORM_DECL}
attribute float aAngle;
varying float vBrightness;
${BRIGHTNESS_GLSL}`,
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
vBrightness = focusBrightness(aAngle, uFocusAngle, uFadeDistance, uMinBrightness);`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vBrightness;')
    .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vBrightness;');
}

export interface FocusOutline {
  mesh: THREE.Mesh;
  setFocusPose: (pose: WallPose, scale: number, advance?: number, heightOffset?: number) => void;
  setOpacity: (opacity: number) => void;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

const OUTLINE_FRONT = 0.09;

export function createFocusOutline(cardWidth: number, cardHeight: number): FocusOutline {
  const geometry = new THREE.PlaneGeometry(cardWidth * 1.04, cardHeight * 1.04);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 1 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        vec2 edge = min(vUv, 1.0 - vUv);
        float d = min(edge.x, edge.y);
        float line = 1.0 - smoothstep(0.0, 0.018, d);
        float glow = (1.0 - smoothstep(0.0, 0.06, d)) * 0.22;
        float alpha = min(1.0, line * 0.85 + glow) * uOpacity;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(vec3(0.70, 0.82, 1.0), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.visible = false;
  mesh.renderOrder = 3;
  mesh.matrixAutoUpdate = false;

  return {
    mesh,
    setFocusPose(
      pose: WallPose,
      scale: number,
      advance = FOCUS_ADVANCE,
      heightOffset = 0,
    ): void {
      const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, pose.rotationY, 0));
      const depth = advance + OUTLINE_FRONT;
      const position = new THREE.Vector3(
        pose.x - Math.sin(pose.angle) * depth,
        pose.y + heightOffset,
        pose.z + Math.cos(pose.angle) * depth,
      );
      mesh.matrix.compose(position, quaternion, new THREE.Vector3(scale, scale, scale));
      mesh.matrixWorldNeedsUpdate = true;
    },
    setOpacity(opacity: number): void {
      material.uniforms.uOpacity.value = Math.min(1, Math.max(0, opacity));
    },
    setVisible(visible: boolean): void {
      mesh.visible = visible;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
