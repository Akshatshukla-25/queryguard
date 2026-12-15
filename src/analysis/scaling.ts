export interface ScalingSample {
  inputSize: number;
  queryCount: number;
}

export interface ScalingAnalysis {
  classification: 'constant_O1' | 'linear_ON' | 'sublinear_or_mixed' | 'insufficient_data';
  suspectedNPlusOne: boolean;
  growthFactor: number;
  queriesPerItemSlope: number;
  summary: string;
}

/**
 * Evaluates how query counts scale across increasing dataset sizes (e.g., 10, 100, 1000 rows).
 * Used to prove O(N) N+1 behavior vs O(1) relation loading / batched queries.
 */
export function analyzeScalingBehavior(samples: ScalingSample[]): ScalingAnalysis {
  const sorted = [...samples]
    .filter((s) => s.inputSize > 0 && s.queryCount >= 0)
    .sort((a, b) => a.inputSize - b.inputSize);

  if (sorted.length < 2) {
    return {
      classification: 'insufficient_data',
      suspectedNPlusOne: false,
      growthFactor: 1,
      queriesPerItemSlope: 0,
      summary: 'At least two workload sizes are required to measure query scaling.',
    };
  }

  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const inputSpan = last.inputSize - first.inputSize;
  const querySpan = last.queryCount - first.queryCount;
  const slope = inputSpan > 0 ? querySpan / inputSpan : 0;
  const growthFactor =
    first.queryCount === 0
      ? last.queryCount > 0
        ? last.queryCount
        : 1
      : last.queryCount / first.queryCount;

  // Constant or near-constant (e.g. 1 or 2 queries across 10 -> 1000 rows)
  if (Math.abs(querySpan) <= 2 && slope < 0.05) {
    return {
      classification: 'constant_O1',
      suspectedNPlusOne: false,
      growthFactor: Number(growthFactor.toFixed(2)),
      queriesPerItemSlope: Number(slope.toFixed(4)),
      summary: `Constant query count (${first.queryCount} -> ${last.queryCount} across ${first.inputSize} -> ${last.inputSize} items).`,
    };
  }

  // Strong linear growth with input size (e.g., ~1 extra query per item or batched multiple)
  if (slope >= 0.5 && growthFactor >= 5) {
    return {
      classification: 'linear_ON',
      suspectedNPlusOne: true,
      growthFactor: Number(growthFactor.toFixed(2)),
      queriesPerItemSlope: Number(slope.toFixed(4)),
      summary: `Linear O(N) query growth detected: ${first.queryCount} -> ${last.queryCount} queries across ${first.inputSize} -> ${last.inputSize} items (~${slope.toFixed(2)} queries/item).`,
    };
  }

  return {
    classification: 'sublinear_or_mixed',
    suspectedNPlusOne: querySpan >= 10 && slope >= 0.1,
    growthFactor: Number(growthFactor.toFixed(2)),
    queriesPerItemSlope: Number(slope.toFixed(4)),
    summary: `Non-constant growth (${first.queryCount} -> ${last.queryCount} queries across ${first.inputSize} -> ${last.inputSize} items).`,
  };
}
