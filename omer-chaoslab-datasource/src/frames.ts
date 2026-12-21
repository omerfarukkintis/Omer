import {
  CircularDataFrame,
  createDataFrame,
  DataFrame,
  FieldType,
  QueryResultMetaNotice,
} from '@grafana/data';
import { BifurcationResponse, OutputFormat, TrajectoryPoint, TrajectoryResponse } from './types';

export interface FrameMetaContext {
  refId: string;
  system: string;
  label: string;
  paramName: string;
  param: number;
  referenceLyapunov: number;
  transport: 'websocket' | 'rest' | 'local';
  httpUrl?: string;
  notice?: QueryResultMetaNotice;
}

export function createStreamingFrame(capacity: number, ctx: FrameMetaContext): CircularDataFrame {
  const frame = new CircularDataFrame({
    append: 'tail',
    capacity: Math.max(40, Math.min(1200, capacity)),
  });
  frame.name = `${ctx.label} (${ctx.paramName}=${ctx.param})`;
  frame.refId = ctx.refId;
  frame.meta = {
    custom: {
      system: ctx.system,
      label: ctx.label,
      paramName: ctx.paramName,
      param: ctx.param,
      referenceLyapunov: ctx.referenceLyapunov,
      transport: ctx.transport,
      httpUrl: ctx.httpUrl,
    },
    notices: ctx.notice ? [ctx.notice] : undefined,
  };

  frame.addField({ name: 'time', type: FieldType.time });
  frame.addField({ name: 'x', type: FieldType.number });
  frame.addField({ name: 'y', type: FieldType.number });
  frame.addField({ name: 'z', type: FieldType.number });
  frame.addField({ name: 'speed', type: FieldType.number });
  frame.addField({ name: 'energy', type: FieldType.number });
  frame.addField({ name: 'shocked', type: FieldType.number });

  return frame;
}

export function appendPointToFrame(frame: CircularDataFrame, pt: TrajectoryPoint): void {
  frame.add({
    time: pt.ts,
    x: pt.x,
    y: pt.y,
    z: pt.z,
    speed: pt.speed,
    energy: pt.energy,
    shocked: pt.shocked ? 1 : 0,
  });
}

export function trajectoryToDataFrame(
  res: TrajectoryResponse,
  format: OutputFormat,
  ctx: Omit<FrameMetaContext, 'system' | 'label' | 'paramName' | 'param' | 'referenceLyapunov'>
): DataFrame {
  const meta = {
    custom: {
      system: res.system,
      label: res.label,
      paramName: res.paramName,
      param: res.param,
      referenceLyapunov: res.referenceLyapunov,
      transport: ctx.transport,
      httpUrl: ctx.httpUrl,
    },
    notices: ctx.notice ? [ctx.notice] : undefined,
  };

  if (format === 'table') {
    return createDataFrame({
      refId: ctx.refId,
      name: `${res.label} Table`,
      meta,
      fields: [
        { name: 'Step', type: FieldType.number, values: res.points.map((p) => p.step) },
        { name: 'Time', type: FieldType.time, values: res.points.map((p) => p.ts) },
        { name: 'System', type: FieldType.string, values: res.points.map((p) => p.system) },
        { name: res.paramName, type: FieldType.number, values: res.points.map((p) => p.param) },
        { name: 'x', type: FieldType.number, values: res.points.map((p) => p.x) },
        { name: 'y', type: FieldType.number, values: res.points.map((p) => p.y) },
        { name: 'z', type: FieldType.number, values: res.points.map((p) => p.z) },
        { name: 'Speed', type: FieldType.number, values: res.points.map((p) => p.speed) },
        { name: 'Energy', type: FieldType.number, values: res.points.map((p) => p.energy) },
        { name: 'Shock', type: FieldType.boolean, values: res.points.map((p) => p.shocked) },
      ],
    });
  }

  return createDataFrame({
    refId: ctx.refId,
    name: `${res.label} (${res.paramName}=${res.param})`,
    meta,
    fields: [
      { name: 'time', type: FieldType.time, values: res.points.map((p) => p.ts) },
      { name: 'x', type: FieldType.number, values: res.points.map((p) => p.x) },
      { name: 'y', type: FieldType.number, values: res.points.map((p) => p.y) },
      { name: 'z', type: FieldType.number, values: res.points.map((p) => p.z) },
      { name: 'speed', type: FieldType.number, values: res.points.map((p) => p.speed) },
      { name: 'energy', type: FieldType.number, values: res.points.map((p) => p.energy) },
      { name: 'shocked', type: FieldType.number, values: res.points.map((p) => (p.shocked ? 1 : 0)) },
    ],
  });
}

export function bifurcationToDataFrame(res: BifurcationResponse, refId: string): DataFrame {
  return createDataFrame({
    refId,
    name: `${res.system} bifurcation (${res.paramName})`,
    meta: {
      custom: {
        system: res.system,
        paramName: res.paramName,
        transport: 'rest',
      },
    },
    fields: [
      { name: res.paramName, type: FieldType.number, values: res.points.map((p) => p.param) },
      { name: 'attractor_value', type: FieldType.number, values: res.points.map((p) => p.value) },
    ],
  });
}
