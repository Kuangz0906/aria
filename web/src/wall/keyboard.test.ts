import { describe, expect, it } from 'vitest';
import { wallNavigationStep } from './keyboard.ts';
import type { WallNavigationKeyInput } from './keyboard.ts';

const PLAIN_RIGHT: WallNavigationKeyInput = {
  key: 'ArrowRight',
  defaultPrevented: false,
  isComposing: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  modalOpen: false,
  editableTarget: false,
};

describe('wall navigation key ownership', () => {
  it('maps plain left and right arrows to wall steps', () => {
    expect(wallNavigationStep(PLAIN_RIGHT)).toBe(1);
    expect(wallNavigationStep({ ...PLAIN_RIGHT, key: 'ArrowLeft' })).toBe(-1);
  });

  it('ignores unrelated keys', () => {
    for (const key of ['ArrowUp', 'ArrowDown', 'Enter', ' ', 'a']) {
      expect(wallNavigationStep({ ...PLAIN_RIGHT, key })).toBe(0);
    }
  });

  it.each([
    ['defaultPrevented', { defaultPrevented: true }],
    ['isComposing', { isComposing: true }],
    ['altKey', { altKey: true }],
    ['ctrlKey', { ctrlKey: true }],
    ['metaKey', { metaKey: true }],
    ['shiftKey', { shiftKey: true }],
    ['modalOpen', { modalOpen: true }],
    ['editableTarget', { editableTarget: true }],
  ] as const)('yields the arrow key when %s is set', (_name, patch) => {
    expect(wallNavigationStep({ ...PLAIN_RIGHT, ...patch })).toBe(0);
    expect(wallNavigationStep({ ...PLAIN_RIGHT, ...patch, key: 'ArrowLeft' })).toBe(0);
  });
});
