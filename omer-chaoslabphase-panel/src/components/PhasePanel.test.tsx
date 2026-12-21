import React from 'react';
import { render, screen } from '@testing-library/react';
import { createDataFrame, FieldType, LoadingState } from '@grafana/data';
import { PhasePanel } from './PhasePanel';
import { DEFAULT_PHASE_OPTIONS } from '../types';

describe('PhasePanel component', () => {
  it('renders phase portrait metadata and student attribution', () => {
    const vals = Array.from({ length: 80 }, (_, i) => Math.sin(i * 0.2));
    const frame = createDataFrame({
      name: 'Oscillator',
      fields: [
        { name: 'time', type: FieldType.time, values: vals.map((_, i) => 1700000000000 + i * 100) },
        { name: 'x', type: FieldType.number, values: vals },
        { name: 'y', type: FieldType.number, values: vals.map((_, i) => Math.cos(i * 0.2)) },
        { name: 'z', type: FieldType.number, values: vals.map((_, i) => Math.sin(i * 0.1)) },
      ],
    });

    render(
      <PhasePanel
        id={2}
        data={{ state: LoadingState.Done, series: [frame], timeRange: {} as any }}
        timeRange={{} as any}
        timeZone="browser"
        options={{ ...DEFAULT_PHASE_OPTIONS, autoRotate: false }}
        onOptionsChange={jest.fn()}
        fieldConfig={{ defaults: {}, overrides: [] }}
        onFieldConfigChange={jest.fn()}
        replaceVariables={(v) => v}
        renderCounter={0}
        width={520}
        height={340}
        transparent={false}
        title="Phase"
        eventBus={{} as any}
        onChangeTimeRange={jest.fn()}
      />
    );

    expect(screen.getByText(/Developed by Ömer Faruk Kıntış/i)).toBeInTheDocument();
    expect(screen.getByText(/3D PHASE/i)).toBeInTheDocument();
    expect(screen.getByText(/Oscillator/i)).toBeInTheDocument();
  });
});
