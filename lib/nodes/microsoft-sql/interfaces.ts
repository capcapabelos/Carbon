// lib/nodes/microsoft-sql/interfaces.ts

import type { IDataObject } from '@/lib/canvas/types/index';

export interface ITables {
  [key: string]: {
    [key: string]: IDataObject[];
  };
}

export type OperationInputData = {
  table: string;
  columnString: string;
  items: IDataObject[];
};
