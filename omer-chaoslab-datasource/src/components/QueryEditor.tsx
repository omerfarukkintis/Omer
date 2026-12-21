import React, { ChangeEvent } from 'react';
import { QueryEditorProps, SelectableValue } from '@grafana/data';
import { InlineField, InlineFieldRow, InlineSwitch, Input, Select } from '@grafana/ui';
import { DataSource } from '../datasource';
import { SYSTEM_META, normalizeSystemId } from '../math/localSimulator';
import { ChaosDataSourceOptions, ChaosQuery, DEFAULT_QUERY, OutputFormat, QueryMode } from '../types';

type Props = QueryEditorProps<DataSource, ChaosQuery, ChaosDataSourceOptions>;

const MODE_OPTIONS: Array<SelectableValue<QueryMode>> = [
  { label: 'WebSocket Live Stream', value: 'websocket', description: 'Real-time ticks pushed over WebSocket' },
  { label: 'REST Batch Trajectory', value: 'rest', description: 'Single HTTP fetch of a computed trajectory' },
  { label: 'Bifurcation Sweep (REST)', value: 'bifurcation', description: 'Parameter sweep across attractors' },
  { label: 'Local RK4 (Offline)', value: 'local', description: 'Computed directly in the browser' },
];

const SYSTEM_OPTIONS: Array<SelectableValue<string>> = [
  { label: 'Lorenz Attractor (rho)', value: 'lorenz' },
  { label: 'Rossler Attractor (c)', value: 'rossler' },
  { label: 'Driven Duffing Oscillator (gamma)', value: 'duffing' },
  { label: 'Logistic Map (r)', value: 'logistic' },
  { label: 'Dashboard Variable ($system)', value: '$system' },
];

const FORMAT_OPTIONS: Array<SelectableValue<OutputFormat>> = [
  { label: 'Time Series', value: 'timeseries' },
  { label: 'Table', value: 'table' },
];

export function QueryEditor({ query, onChange, onRunQuery }: Props) {
  const q: ChaosQuery = { ...DEFAULT_QUERY, ...query } as ChaosQuery;
  const meta = SYSTEM_META[normalizeSystemId(q.system)];

  const patch = (next: Partial<ChaosQuery>, run = true) => {
    onChange({ ...q, ...next });
    if (run) {
      onRunQuery();
    }
  };

  return (
    <div>
      <InlineFieldRow>
        <InlineField label="Mode" labelWidth={14}>
          <Select
            width={28}
            options={MODE_OPTIONS}
            value={q.mode}
            onChange={(opt) => opt.value && patch({ mode: opt.value })}
          />
        </InlineField>

        <InlineField label="System" labelWidth={12}>
          <Select
            width={28}
            allowCustomValue
            options={SYSTEM_OPTIONS}
            value={q.system}
            onChange={(opt) => {
              if (!opt.value) {
                return;
              }
              const val = String(opt.value);
              const nextParam = val.startsWith('$') ? '$param' : String(SYSTEM_META[normalizeSystemId(val)].defaultParam);
              patch({ system: val, param: nextParam });
            }}
          />
        </InlineField>
      </InlineFieldRow>

      <InlineFieldRow>
        <InlineField
          label={`Param (${meta.paramName})`}
          labelWidth={14}
          tooltip="Numeric control parameter or dashboard variable such as $param."
        >
          <Input
            width={16}
            value={q.param}
            placeholder={String(meta.defaultParam)}
            onChange={(e: ChangeEvent<HTMLInputElement>) => patch({ param: e.target.value }, false)}
            onBlur={() => onRunQuery()}
          />
        </InlineField>

        <InlineField label="Noise (sigma)" labelWidth={14}>
          <Input
            width={12}
            type="number"
            step="0.02"
            min="0"
            max="3"
            value={q.noise}
            onChange={(e: ChangeEvent<HTMLInputElement>) =>
              patch({ noise: Math.max(0, Number(e.target.value) || 0) }, false)
            }
            onBlur={() => onRunQuery()}
          />
        </InlineField>

        <InlineField label="Points" labelWidth={10}>
          <Input
            width={12}
            type="number"
            min="40"
            max="1000"
            value={q.points}
            onChange={(e: ChangeEvent<HTMLInputElement>) =>
              patch({ points: Math.max(40, Math.min(1000, Number(e.target.value) || 240)) }, false)
            }
            onBlur={() => onRunQuery()}
          />
        </InlineField>
      </InlineFieldRow>

      <InlineFieldRow>
        <InlineField label="Tick (ms)" labelWidth={14}>
          <Input
            width={14}
            type="number"
            min="80"
            max="2000"
            step="20"
            value={q.intervalMs}
            onChange={(e: ChangeEvent<HTMLInputElement>) =>
              patch({ intervalMs: Math.max(80, Math.min(2000, Number(e.target.value) || 180)) }, false)
            }
            onBlur={() => onRunQuery()}
          />
        </InlineField>

        {q.mode !== 'websocket' && q.mode !== 'bifurcation' && (
          <InlineField label="Format" labelWidth={10}>
            <Select
              width={18}
              options={FORMAT_OPTIONS}
              value={q.format}
              onChange={(opt) => opt.value && patch({ format: opt.value })}
            />
          </InlineField>
        )}

        <InlineField
          label="Auto Shock"
          labelWidth={14}
          tooltip="Periodically perturbs the state so drift detection triggers automatically."
        >
          <InlineSwitch
            value={Boolean(q.autoShift)}
            onChange={(e: ChangeEvent<HTMLInputElement>) => patch({ autoShift: e.currentTarget.checked })}
          />
        </InlineField>
      </InlineFieldRow>
    </div>
  );
}
