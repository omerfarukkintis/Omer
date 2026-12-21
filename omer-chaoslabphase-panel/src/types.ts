export type EmbeddingMode = 'auto' | 'direct3d' | 'takens';
export type ColorByMode = 'speed' | 'time' | 'divergence';

export interface PhasePanelOptions {
  embeddingMode: EmbeddingMode;
  manualLag: number;
  colorBy: ColorByMode;
  trailPoints: number;
  autoRotate: boolean;
  showDivergenceCurve: boolean;
  authorCredit: string;
}

export const DEFAULT_PHASE_OPTIONS: PhasePanelOptions = {
  embeddingMode: 'auto',
  manualLag: 0,
  colorBy: 'speed',
  trailPoints: 260,
  autoRotate: true,
  showDivergenceCurve: true,
  authorCredit: 'Developed by Omer Kintis, Fall 2026',
};
