export interface WallNavigationKeyInput {
  key: string;
  defaultPrevented: boolean;
  isComposing: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  modalOpen: boolean;
  editableTarget: boolean;
}

export function wallNavigationStep(input: WallNavigationKeyInput): -1 | 0 | 1 {
  if (input.key !== 'ArrowLeft' && input.key !== 'ArrowRight') return 0;
  if (
    input.defaultPrevented ||
    input.isComposing ||
    input.altKey ||
    input.ctrlKey ||
    input.metaKey ||
    input.shiftKey ||
    input.modalOpen ||
    input.editableTarget
  ) {
    return 0;
  }
  return input.key === 'ArrowRight' ? 1 : -1;
}
