import React from 'react';
import { render, screen } from '@testing-library/react';
import { createDataFrame, FieldType, LoadingState } from '@grafana/data';
import { ForecastPanel } from './ForecastPanel';
import { DEFAULT_FORECAST_OPTIONS } from '../types';

function makeSineFrame(len = 120) {
  const start = 1700000000000;
  const times: number[] = [];
  const vals: number[] = [];
  for (let i = 0; i < len; i++) {
    times.push(start + i * 200);
    vals.push(Math.sin(i * 0.15) * 10 + Math.cos(i * 0.07) * 3);
  }
  return createDataFrame({
    name: 'Test Sine Signal',
    fields: [
      { name: 'time', type: FieldType.time, values: times },
      { name: 'x', type: FieldType.number, values: vals },
    ],
  });
}

describe('ForecastPanel component', () => {
  it('renders the student name and ESN forecast metrics on a Grafana DataFrame', () => {
    const frame = makeSineFrame(120);
    render(
      <ForecastPanel
        id={1}
        data={{
          state: LoadingState.Done,
          series: [frame],
          timeRange: {} as any,
        }}
        timeRange={{} as any}
        timeZone="browser"
        options={DEFAULT_FORECAST_OPTIONS}
        onOptionsChange={jest.fn()}
        fieldConfig={{ defaults: {}, overrides: [] }}
        onFieldConfigChange={jest.fn()}
        replaceVariables={(v) => v}
        renderCounter={0}
        width={680}
        height={360}
        transparent={false}
        title="Forecast"
        eventBus={{} as any}
        onChangeTimeRange={jest.fn()}
      />
    );

    expect(screen.getByText(/Developed by Ömer Faruk Kıntış/i)).toBeInTheDocument();
    expect(screen.getByText(/ESN RMSE:/i)).toBeInTheDocument();
    expect(screen.getByText(/Test Sine Signal/i)).toBeInTheDocument();
  });
});
