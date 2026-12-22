export type HoldSlot = 0 | 1 | 2 | 3 | 4;
export type CameraMode = 'third' | 'front' | 'first';

export interface GameOptions {
  q: number; // 0 = Auto, 1..4 = Baixa..Ultra
  fov: number;
  sens: number;
  fps: boolean;
}

export interface QualityTier {
  sh: number;
  ed: number;
  gr: number;
  cl: number;
  cs: number;
  pr: number;
  gR: number;
}

export interface EngineCallbacks {
  onPanoReady: () => void;
  onActiveChange: (active: boolean) => void;
  onMenuOpen: () => void;
  onHoldChange: (hold: HoldSlot) => void;
  onCameraModeChange: (mode: CameraMode) => void;
  onFpsChange: (text: string) => void;
  onUnderwaterChange: (underwater: boolean) => void;
  onContextLost: (lost: boolean) => void;
}

export const BLOCK_NAMES: Record<HoldSlot, string> = {
  0: 'Mão',
  1: 'Grama',
  2: 'Terra',
  3: 'Pedra',
  4: 'Madeira',
};

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  third: '3ª Costas',
  front: '3ª Frente',
  first: '1ª Pessoa',
};
