export type HoldSlot = 0 | 1 | 2 | 3 | 4;
export type CameraMode = 'first' | 'third' | 'front';

export type CharacterGender = 'boy' | 'girl';
export type HairStyle = 'adventure' | 'long' | 'ponytail' | 'spiky' | 'bob';
export type OutfitStyle = 'coat' | 'hoodie' | 'tunic' | 'armor';
export type HeadgearStyle = 'none' | 'hat' | 'crown';
export type EyeStyle = 'normal' | 'bright' | 'determined' | 'cute';
export type MouthStyle = 'neutral' | 'smile' | 'happy' | 'cool';

export interface CharacterAppearance {
  gender: CharacterGender;
  skinTone: string;
  hairStyle: HairStyle;
  hairColor: string;
  outfitStyle: OutfitStyle;
  outfitColor: string;
  eyeColor: string;
  eyeStyle: EyeStyle;
  mouthStyle: MouthStyle;
  blush: boolean;
  backpack: boolean;
  glasses: boolean;
  scarf: boolean;
  headgear: HeadgearStyle;
}

export const DEFAULT_APPEARANCE: CharacterAppearance = {
  gender: 'boy',
  skinTone: '#c48e6a',
  hairStyle: 'adventure',
  hairColor: '#4a2c1a',
  outfitStyle: 'coat',
  outfitColor: '#2e6a8e',
  eyeColor: '#2d94ad',
  eyeStyle: 'normal',
  mouthStyle: 'neutral',
  blush: false,
  backpack: true,
  glasses: false,
  scarf: false,
  headgear: 'none',
};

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
  onPauseOpen: () => void;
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
  first: '1ª Pessoa',
  third: '3ª Costas',
  front: '3ª Frente',
};
