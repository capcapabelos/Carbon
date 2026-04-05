// lib/training/preprocessing.ts
/**
 * Preprocessing Pipeline — Scalers, encoders, imputers.
 *
 * Each transformer has fit/transform/toJSON/fromJSON for persistence.
 * The Pipeline class chains them and serializes the full config
 * so the predict endpoint can reproduce the exact same transforms.
 */

// ============================================================================
// TYPES
// ============================================================================

export interface TransformerJSON {
  type: string;
  params: Record<string, any>;
}

interface Transformer {
  fit(data: number[][]): void;
  transform(data: number[][]): number[][];
  toJSON(): TransformerJSON;
}

// ============================================================================
// STANDARD SCALER (z-score: mean=0, std=1)
// ============================================================================

export class StandardScaler implements Transformer {
  private means: number[] = [];
  private stds: number[] = [];
  private fitted = false;

  fit(data: number[][]): void {
    if (data.length === 0) return;
    const nCols = data[0].length;
    this.means = new Array(nCols);
    this.stds = new Array(nCols);

    for (let j = 0; j < nCols; j++) {
      const col = data.map(row => row[j]);
      const m = col.reduce((s, v) => s + v, 0) / col.length;
      const variance = col.reduce((s, v) => s + (v - m) ** 2, 0) / col.length;
      this.means[j] = m;
      this.stds[j] = Math.sqrt(variance) || 1; // avoid div by zero
    }
    this.fitted = true;
  }

  transform(data: number[][]): number[][] {
    if (!this.fitted) return data;
    return data.map(row =>
      row.map((v, j) => (v - this.means[j]) / this.stds[j])
    );
  }

  toJSON(): TransformerJSON {
    return { type: 'StandardScaler', params: { means: this.means, stds: this.stds } };
  }

  static fromJSON(json: TransformerJSON): StandardScaler {
    const s = new StandardScaler();
    s.means = json.params.means;
    s.stds = json.params.stds;
    s.fitted = true;
    return s;
  }
}

// ============================================================================
// MIN-MAX SCALER (0 to 1)
// ============================================================================

export class MinMaxScaler implements Transformer {
  private mins: number[] = [];
  private ranges: number[] = [];
  private fitted = false;

  fit(data: number[][]): void {
    if (data.length === 0) return;
    const nCols = data[0].length;
    this.mins = new Array(nCols);
    this.ranges = new Array(nCols);

    for (let j = 0; j < nCols; j++) {
      const col = data.map(row => row[j]);
      const lo = Math.min(...col);
      const hi = Math.max(...col);
      this.mins[j] = lo;
      this.ranges[j] = (hi - lo) || 1;
    }
    this.fitted = true;
  }

  transform(data: number[][]): number[][] {
    if (!this.fitted) return data;
    return data.map(row =>
      row.map((v, j) => (v - this.mins[j]) / this.ranges[j])
    );
  }

  toJSON(): TransformerJSON {
    return { type: 'MinMaxScaler', params: { mins: this.mins, ranges: this.ranges } };
  }

  static fromJSON(json: TransformerJSON): MinMaxScaler {
    const s = new MinMaxScaler();
    s.mins = json.params.mins;
    s.ranges = json.params.ranges;
    s.fitted = true;
    return s;
  }
}

// ============================================================================
// ONE-HOT ENCODER
// ============================================================================

export class OneHotEncoder {
  private mappings: Map<number, Map<string, number>> = new Map();
  private colIndices: number[] = [];
  private outputNames: string[] = [];
  private fitted = false;

  /**
   * @param colIndices — which columns in the input are categorical
   * @param maxCardinality — columns with more unique values than this use integer encoding
   */
  fitFromRaw(
    data: any[][],
    colIndices: number[],
    colNames: string[],
    maxCardinality: number = 15,
  ): { featureNames: string[]; numericColIndices: number[]; categoricalColIndices: number[] } {
    this.colIndices = [];
    this.mappings = new Map();
    const numericIdxs: number[] = [];
    const catIdxs: number[] = [];

    for (let j = 0; j < colNames.length; j++) {
      if (!colIndices.includes(j)) {
        numericIdxs.push(j);
        continue;
      }
      const uniqueVals = [...new Set(data.map(row => String(row[j] ?? 'NULL')))];
      if (uniqueVals.length <= maxCardinality) {
        const map = new Map<string, number>();
        uniqueVals.forEach((v, i) => map.set(v, i));
        this.mappings.set(j, map);
        this.colIndices.push(j);
        catIdxs.push(j);
      } else {
        // Integer encoding fallback
        numericIdxs.push(j);
      }
    }

    // Build output feature names
    const names: string[] = [];
    for (const j of numericIdxs) {
      names.push(colNames[j]);
    }
    for (const j of catIdxs) {
      const map = this.mappings.get(j)!;
      for (const val of map.keys()) {
        names.push(`${colNames[j]}_${val}`);
      }
    }
    this.outputNames = names;
    this.fitted = true;

    return { featureNames: names, numericColIndices: numericIdxs, categoricalColIndices: catIdxs };
  }

  transform(data: any[][], numericIdxs: number[], catIdxs: number[]): number[][] {
    return data.map(row => {
      const out: number[] = [];
      // Numeric columns pass through
      for (const j of numericIdxs) {
        const v = Number(row[j]);
        out.push(isNaN(v) ? 0 : v);
      }
      // One-hot columns
      for (const j of catIdxs) {
        const map = this.mappings.get(j);
        if (!map) continue;
        const val = String(row[j] ?? 'NULL');
        for (const key of map.keys()) {
          out.push(val === key ? 1 : 0);
        }
      }
      return out;
    });
  }

  get featureNames(): string[] { return this.outputNames; }

  toJSON(): TransformerJSON {
    const mappingsObj: Record<string, Record<string, number>> = {};
    this.mappings.forEach((map, idx) => {
      mappingsObj[String(idx)] = Object.fromEntries(map);
    });
    return {
      type: 'OneHotEncoder',
      params: {
        colIndices: this.colIndices,
        mappings: mappingsObj,
        outputNames: this.outputNames,
      },
    };
  }

  static fromJSON(json: TransformerJSON): OneHotEncoder {
    const e = new OneHotEncoder();
    e.colIndices = json.params.colIndices;
    e.outputNames = json.params.outputNames;
    e.mappings = new Map();
    for (const [idx, map] of Object.entries(json.params.mappings)) {
      e.mappings.set(Number(idx), new Map(Object.entries(map as Record<string, number>)));
    }
    e.fitted = true;
    return e;
  }
}

// ============================================================================
// NULL IMPUTER
// ============================================================================

export class NullImputer {
  private medians: Map<number, number> = new Map();
  private modes: Map<number, string> = new Map();

  fit(data: any[][], numericIdxs: number[], catIdxs: number[]): void {
    for (const j of numericIdxs) {
      const vals = data.map(r => Number(r[j])).filter(v => !isNaN(v));
      vals.sort((a, b) => a - b);
      this.medians.set(j, vals.length > 0 ? vals[Math.floor(vals.length / 2)] : 0);
    }
    for (const j of catIdxs) {
      const freq = new Map<string, number>();
      data.forEach(r => {
        const v = String(r[j] ?? 'NULL');
        freq.set(v, (freq.get(v) || 0) + 1);
      });
      let best = 'NULL', bestC = 0;
      freq.forEach((c, v) => { if (c > bestC) { bestC = c; best = v; } });
      this.modes.set(j, best);
    }
  }

  transform(data: any[][], numericIdxs: number[], catIdxs: number[]): any[][] {
    return data.map(row => {
      const out = [...row];
      for (const j of numericIdxs) {
        if (out[j] === null || out[j] === undefined || out[j] === '' || isNaN(Number(out[j]))) {
          out[j] = this.medians.get(j) || 0;
        }
      }
      for (const j of catIdxs) {
        if (out[j] === null || out[j] === undefined || out[j] === '') {
          out[j] = this.modes.get(j) || 'NULL';
        }
      }
      return out;
    });
  }

  toJSON(): TransformerJSON {
    return {
      type: 'NullImputer',
      params: {
        medians: Object.fromEntries(this.medians),
        modes: Object.fromEntries(this.modes),
      },
    };
  }

  static fromJSON(json: TransformerJSON): NullImputer {
    const imp = new NullImputer();
    imp.medians = new Map(Object.entries(json.params.medians).map(([k, v]) => [Number(k), v as number]));
    imp.modes = new Map(Object.entries(json.params.modes).map(([k, v]) => [Number(k), v as string]));
    return imp;
  }
}

// ============================================================================
// PREPROCESSING PIPELINE
// ============================================================================

export interface PipelineConfig {
  imputer: TransformerJSON;
  encoder: TransformerJSON;
  scaler: TransformerJSON | null;
  featureNames: string[];
  numericColIndices: number[];
  categoricalColIndices: number[];
  targetIsNumeric: boolean;
  classLabels?: string[];
}

export class PreprocessingPipeline {
  private imputer: NullImputer;
  private encoder: OneHotEncoder;
  private scaler: StandardScaler | MinMaxScaler | null;
  private numericIdxs: number[] = [];
  private catIdxs: number[] = [];
  private _featureNames: string[] = [];
  private _targetIsNumeric = true;
  private _classLabels?: string[];

  constructor() {
    this.imputer = new NullImputer();
    this.encoder = new OneHotEncoder();
    this.scaler = null;
  }

  /**
   * Fit the full pipeline on raw data rows.
   * @param rows — raw JSONB rows from Supabase
   * @param targetColumn — the column to predict
   * @param algorithm — determines if scaling is needed (tree models skip it)
   */
  fit(
    rows: Record<string, any>[],
    targetColumn: string,
    algorithm: string,
  ): { X: number[][]; y: number[]; featureNames: string[] } {
    const allCols = Object.keys(rows[0]);
    const featureCols = allCols.filter(c => c !== targetColumn);

    // Detect column types
    const isNum = (col: string) => {
      const sample = rows.slice(0, 50).map(r => r[col]).filter(v => v !== null && v !== undefined && v !== '');
      return sample.length > 0 && sample.every(v => !isNaN(Number(v)));
    };

    const numericCols: number[] = [];
    const catCols: number[] = [];
    featureCols.forEach((col, i) => {
      if (isNum(col)) numericCols.push(i);
      else catCols.push(i);
    });

    // Build raw feature matrix
    const rawMatrix = rows.map(row => featureCols.map(col => row[col]));

    // 1. Impute nulls
    this.imputer.fit(rawMatrix, numericCols, catCols);
    const imputed = this.imputer.transform(rawMatrix, numericCols, catCols);

    // 2. Encode categoricals (one-hot for low cardinality)
    const { featureNames, numericColIndices, categoricalColIndices } =
      this.encoder.fitFromRaw(imputed, catCols, featureCols);
    this.numericIdxs = numericColIndices;
    this.catIdxs = categoricalColIndices;
    this._featureNames = featureNames;

    let X = this.encoder.transform(imputed, numericColIndices, categoricalColIndices);

    // 3. Scale (only for linear models — tree models don't need it)
    const needsScaling = algorithm === 'linear' || algorithm === 'logistic';
    if (needsScaling && X.length > 0 && X[0].length > 0) {
      this.scaler = new StandardScaler();
      this.scaler.fit(X);
      X = this.scaler.transform(X);
    }

    // 4. Build target vector
    const targetIsNumeric = isNum(targetColumn);
    this._targetIsNumeric = targetIsNumeric;
    let y: number[];

    if (targetIsNumeric) {
      y = rows.map(r => {
        const v = Number(r[targetColumn]);
        return isNaN(v) ? 0 : v;
      });
    } else {
      const uniqueLabels = [...new Set(rows.map(r => String(r[targetColumn] ?? 'NULL')))];
      this._classLabels = uniqueLabels;
      const labelMap = new Map<string, number>();
      uniqueLabels.forEach((l, i) => labelMap.set(l, i));
      y = rows.map(r => labelMap.get(String(r[targetColumn] ?? 'NULL')) ?? 0);
    }

    return { X, y, featureNames };
  }

  /**
   * Transform a single row for prediction (using fitted params).
   */
  transformRow(row: Record<string, any>, featureCols: string[]): number[] {
    const rawRow = featureCols.map(col => row[col]);
    const imputed = this.imputer.transform([rawRow], this.numericIdxs, this.catIdxs);
    let encoded = this.encoder.transform(imputed, this.numericIdxs, this.catIdxs);
    if (this.scaler) {
      encoded = this.scaler.transform(encoded);
    }
    return encoded[0];
  }

  get featureNames(): string[] { return this._featureNames; }
  get classLabels(): string[] | undefined { return this._classLabels; }
  get targetIsNumeric(): boolean { return this._targetIsNumeric; }

  toJSON(): PipelineConfig {
    return {
      imputer: this.imputer.toJSON(),
      encoder: this.encoder.toJSON(),
      scaler: this.scaler?.toJSON() || null,
      featureNames: this._featureNames,
      numericColIndices: this.numericIdxs,
      categoricalColIndices: this.catIdxs,
      targetIsNumeric: this._targetIsNumeric,
      classLabels: this._classLabels,
    };
  }

  static fromJSON(json: PipelineConfig): PreprocessingPipeline {
    const p = new PreprocessingPipeline();
    p.imputer = NullImputer.fromJSON(json.imputer);
    p.encoder = OneHotEncoder.fromJSON(json.encoder);
    p.scaler = json.scaler
      ? (json.scaler.type === 'StandardScaler'
        ? StandardScaler.fromJSON(json.scaler)
        : MinMaxScaler.fromJSON(json.scaler))
      : null;
    p._featureNames = json.featureNames;
    p.numericIdxs = json.numericColIndices;
    p.catIdxs = json.categoricalColIndices;
    p._targetIsNumeric = json.targetIsNumeric;
    p._classLabels = json.classLabels;
    return p;
  }
}
