import React, { ChangeEvent } from 'react';
import { DataSourcePluginOptionsEditorProps } from '@grafana/data';
import { InlineField, InlineSwitch, Input } from '@grafana/ui';
import { ChaosDataSourceOptions } from '../types';

type Props = DataSourcePluginOptionsEditorProps<ChaosDataSourceOptions>;

export function ConfigEditor({ options, onOptionsChange }: Props) {
  const { jsonData } = options;

  const updateJsonData = (patch: Partial<ChaosDataSourceOptions>) => {
    onOptionsChange({
      ...options,
      jsonData: {
        ...jsonData,
        ...patch,
      },
    });
  };

  return (
    <div>
      <InlineField
        label="REST API URL"
        labelWidth={22}
        tooltip="Base HTTP address of the local ChaosLab dynamical systems server."
      >
        <Input
          width={42}
          value={jsonData.httpUrl ?? 'http://127.0.0.1:4100'}
          placeholder="http://127.0.0.1:4100"
          onChange={(e: ChangeEvent<HTMLInputElement>) => updateJsonData({ httpUrl: e.target.value })}
        />
      </InlineField>

      <InlineField
        label="WebSocket URL"
        labelWidth={22}
        tooltip="WebSocket endpoint for real-time RK4 trajectory streaming."
      >
        <Input
          width={42}
          value={jsonData.wsUrl ?? 'ws://127.0.0.1:4100/ws'}
          placeholder="ws://127.0.0.1:4100/ws"
          onChange={(e: ChangeEvent<HTMLInputElement>) => updateJsonData({ wsUrl: e.target.value })}
        />
      </InlineField>

      <InlineField
        label="Allow Local Fallback"
        labelWidth={22}
        tooltip="When enabled, falls back to an in-browser RK4 integrator if the local server is offline."
      >
        <InlineSwitch
          value={jsonData.allowLocalFallback ?? true}
          onChange={(e: ChangeEvent<HTMLInputElement>) =>
            updateJsonData({ allowLocalFallback: e.currentTarget.checked })
          }
        />
      </InlineField>

      <div style={{ marginTop: 12, fontSize: 12, opacity: 0.72 }}>
        ChaosLab Math Stream Data Source — Developed by Ömer Faruk Kıntış (2020502186), Fall 2026
      </div>
    </div>
  );
}
