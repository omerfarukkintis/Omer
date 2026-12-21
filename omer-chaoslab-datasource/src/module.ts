import { DataSourcePlugin } from '@grafana/data';
import { DataSource } from './datasource';
import { ConfigEditor } from './components/ConfigEditor';
import { QueryEditor } from './components/QueryEditor';
import { ChaosDataSourceOptions, ChaosQuery } from './types';

export const plugin = new DataSourcePlugin<DataSource, ChaosQuery, ChaosDataSourceOptions>(DataSource)
  .setConfigEditor(ConfigEditor)
  .setQueryEditor(QueryEditor);
