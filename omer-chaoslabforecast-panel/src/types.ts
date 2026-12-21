export type AccentTheme = 'ocean' | 'emerald' | 'amber' | 'violet';

export interface ForecastPanelOptions {
  reservoirSize: number;
  spectralRadius: number;
  leakRate: number;
  ridgeLambda: number;
  forecastHorizon: number;
  conformalConfidence: number;
  driftSensitivity: number;
  showArBaseline: boolean;
  showConformalBand: boolean;
  accentTheme: AccentTheme;
  authorCredit: string;
}

export const DEFAULT_FORECAST_OPTIONS: ForecastPanelOptions = {
  reservoirSize: 32,
  spectralRadius: 0.92,
  leakRate: 0.38,
  ridgeLambda: 0.001,
  forecastHorizon: 20,
  conformalConfidence: 0.9,
  driftSensitivity: 3.2,
  showArBaseline: true,
  showConformalBand: true,
  accentTheme: 'ocean',
  authorCredit: 'Developed by Ömer Faruk Kıntış (2020502186), Fall 2026',
};
