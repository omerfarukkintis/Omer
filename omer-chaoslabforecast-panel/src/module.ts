import { PanelPlugin } from '@grafana/data';
import { ForecastPanel } from './components/ForecastPanel';
import { DEFAULT_FORECAST_OPTIONS, ForecastPanelOptions } from './types';

export const plugin = new PanelPlugin<ForecastPanelOptions>(ForecastPanel).setPanelOptions((builder) => {
  return builder
    .addSliderInput({
      path: 'reservoirSize',
      name: 'Reservoir size (N)',
      description: 'Number of recurrent neurons in the client-side Echo State Network.',
      category: ['Echo State Network'],
      defaultValue: DEFAULT_FORECAST_OPTIONS.reservoirSize,
      settings: { min: 16, max: 64, step: 4 },
    })
    .addNumberInput({
      path: 'spectralRadius',
      name: 'Spectral radius (rho)',
      description: 'Controls reservoir echo memory; values near 0.90–1.05 suit chaotic flows.',
      category: ['Echo State Network'],
      defaultValue: DEFAULT_FORECAST_OPTIONS.spectralRadius,
      settings: { min: 0.4, max: 1.3, step: 0.02 },
    })
    .addNumberInput({
      path: 'leakRate',
      name: 'Leak rate (alpha)',
      description: 'Leaky integrator blending factor for reservoir state updates.',
      category: ['Echo State Network'],
      defaultValue: DEFAULT_FORECAST_OPTIONS.leakRate,
      settings: { min: 0.1, max: 1.0, step: 0.05 },
    })
    .addSliderInput({
      path: 'forecastHorizon',
      name: 'Forecast horizon (steps)',
      description: 'Closed-loop autonomous prediction steps ahead.',
      category: ['Echo State Network'],
      defaultValue: DEFAULT_FORECAST_OPTIONS.forecastHorizon,
      settings: { min: 6, max: 40, step: 2 },
    })
    .addSelect({
      path: 'conformalConfidence',
      name: 'Conformal band level',
      description: 'Target distribution-free coverage for split conformal intervals.',
      category: ['Conformal & Drift'],
      defaultValue: DEFAULT_FORECAST_OPTIONS.conformalConfidence,
      settings: {
        options: [
          { value: 0.8, label: '80%' },
          { value: 0.9, label: '90%' },
          { value: 0.95, label: '95%' },
        ],
      },
    })
    .addNumberInput({
      path: 'driftSensitivity',
      name: 'Drift z-threshold',
      description: 'Page-Hinkley and innovation z-score threshold for flagging shocks or bifurcations.',
      category: ['Conformal & Drift'],
      defaultValue: DEFAULT_FORECAST_OPTIONS.driftSensitivity,
      settings: { min: 2.0, max: 6.0, step: 0.2 },
    })
    .addBooleanSwitch({
      path: 'showArBaseline',
      name: 'Show AR(6) baseline',
      category: ['Display'],
      defaultValue: DEFAULT_FORECAST_OPTIONS.showArBaseline,
    })
    .addBooleanSwitch({
      path: 'showConformalBand',
      name: 'Show conformal band',
      category: ['Display'],
      defaultValue: DEFAULT_FORECAST_OPTIONS.showConformalBand,
    })
    .addSelect({
      path: 'accentTheme',
      name: 'Color palette',
      category: ['Display'],
      defaultValue: DEFAULT_FORECAST_OPTIONS.accentTheme,
      settings: {
        options: [
          { value: 'ocean', label: 'Ocean' },
          { value: 'emerald', label: 'Emerald' },
          { value: 'amber', label: 'Amber' },
          { value: 'violet', label: 'Violet' },
        ],
      },
    })
    .addTextInput({
      path: 'authorCredit',
      name: 'Author credit line',
      description: 'Displayed in the panel footer.',
      category: ['Display'],
      defaultValue: DEFAULT_FORECAST_OPTIONS.authorCredit,
    });
});
