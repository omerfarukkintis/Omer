import { PanelPlugin } from '@grafana/data';
import { PhasePanel } from './components/PhasePanel';
import { DEFAULT_PHASE_OPTIONS, PhasePanelOptions } from './types';

export const plugin = new PanelPlugin<PhasePanelOptions>(PhasePanel).setPanelOptions((builder) => {
  return builder
    .addSelect({
      path: 'embeddingMode',
      name: 'Coordinate mode',
      description: 'Uses (x, y, z) directly when available or reconstructs 3D state via Takens delay embedding.',
      category: ['Phase Space'],
      defaultValue: DEFAULT_PHASE_OPTIONS.embeddingMode,
      settings: {
        options: [
          { value: 'auto', label: 'Auto (3D if available, else Takens)' },
          { value: 'direct3d', label: 'Direct 3D (x, y, z)' },
          { value: 'takens', label: 'Takens Delay Embedding' },
        ],
      },
    })
    .addNumberInput({
      path: 'manualLag',
      name: 'Takens delay lag (tau)',
      description: 'Set 0 to choose tau automatically from the autocorrelation function.',
      category: ['Phase Space'],
      defaultValue: DEFAULT_PHASE_OPTIONS.manualLag,
      settings: { min: 0, max: 25, step: 1 },
    })
    .addSliderInput({
      path: 'trailPoints',
      name: 'Trail length (points)',
      category: ['Phase Space'],
      defaultValue: DEFAULT_PHASE_OPTIONS.trailPoints,
      settings: { min: 80, max: 500, step: 20 },
    })
    .addSelect({
      path: 'colorBy',
      name: 'Color mapping',
      category: ['Display'],
      defaultValue: DEFAULT_PHASE_OPTIONS.colorBy,
      settings: {
        options: [
          { value: 'speed', label: 'Phase velocity' },
          { value: 'time', label: 'Time gradient' },
          { value: 'divergence', label: 'Local divergence' },
        ],
      },
    })
    .addBooleanSwitch({
      path: 'autoRotate',
      name: 'Auto-orbit camera',
      category: ['Display'],
      defaultValue: DEFAULT_PHASE_OPTIONS.autoRotate,
    })
    .addBooleanSwitch({
      path: 'showDivergenceCurve',
      name: 'Show Rosenstein divergence plot',
      category: ['Display'],
      defaultValue: DEFAULT_PHASE_OPTIONS.showDivergenceCurve,
    })
    .addTextInput({
      path: 'authorCredit',
      name: 'Author credit line',
      category: ['Display'],
      defaultValue: DEFAULT_PHASE_OPTIONS.authorCredit,
    });
});
