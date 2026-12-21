import { DataSourceJsonData } from '@grafana/data';
import { DataQuery } from '@grafana/schema';

export type SystemId = 'lorenz' | 'rossler' | 'duffing' | 'logistic';
export type QueryMode = 'websocket' | 'rest' | 'bifurcation' | 'local';
export type OutputFormat = 'timeseries' | 'table';

export interface ChaosQuery extends DataQuery {
  mode: QueryMode;
  system: string;
  param: string;
  noise: number;
  points: number;
  intervalMs: number;
  format: OutputFormat;
  autoShift: boolean;
}

export const DEFAULT_QUERY: Partial<ChaosQuery> = {
  mode: 'websocket',
  system: 'lorenz',
  param: '28',
  noise: 0.05,
  points: 240,
  intervalMs: 180,
  format: 'timeseries',
  autoShift: false,
};

export interface ChaosDataSourceOptions extends DataSourceJsonData {
  httpUrl?: string;
  wsUrl?: string;
  allowLocalFallback?: boolean;
}

export interface TrajectoryPoint {
  ts: number;
  step: number;
  system: string;
  param: number;
  x: number;
  y: number;
  z: number;
  speed: number;
  energy: number;
  shocked: boolean;
}

export interface TrajectoryResponse {
  system: string;
  label: string;
  paramName: string;
  param: number;
  dt: number;
  noise: number;
  referenceLyapunov: number;
  points: TrajectoryPoint[];
}

export interface BifurcationResponse {
  system: string;
  paramName: string;
  points: Array<{ param: number; value: number }>;
}
