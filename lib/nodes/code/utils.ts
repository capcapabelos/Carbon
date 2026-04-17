import type { INodeExecutionData, IDataObject } from '@/lib/canvas/types/index';

/**
 * Check if value is a plain object
 */
export function isObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !(value instanceof RegExp)
  );
}

/**
 * Standardize the output JSON by ensuring it's a plain object
 */
export function standardizeOutput(json: unknown): IDataObject {
  if (isObject(json)) {
    return json as IDataObject;
  }
  // Se usa 'any' para permitir que cualquier valor sea envuelto en el objeto
  return { value: json as any };
}

/**
 * Add post execution warning if items were filtered
 */
export function addPostExecutionWarning(
  _context: { addOutputData?: (type: string, data: unknown) => void },
  items: INodeExecutionData[],
  inputItemsLength?: number
): void {
  if (inputItemsLength !== undefined && items.length < inputItemsLength) {
    // Lógica de advertencia opcional
  }
}

/**
 * Normalize items to ensure they have the correct structure
 */
export function normalizeItems(
  items: INodeExecutionData | INodeExecutionData[]
): INodeExecutionData[] {
  const itemsArray = Array.isArray(items) ? items : [items];

  return itemsArray.map((item, index) => {
    if (item.json === undefined) {
      // Si el item no tiene propiedad json, lo normalizamos
      const normalizedJson = isObject(item) 
        ? (item as unknown as IDataObject) 
        : { value: item as any };

      return {
        json: normalizedJson,
        pairedItem: { item: index },
      } as INodeExecutionData;
    }
    
    return {
      ...item,
      pairedItem: item.pairedItem ?? { item: index },
    } as INodeExecutionData;
  });
}
