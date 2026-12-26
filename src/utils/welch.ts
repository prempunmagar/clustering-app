import studentTCdf from '@stdlib/stats-base-dists-t-cdf';

export class WelchInputError extends Error {}

type Summary = { n: number; mean: number; varianceOfMean: number };
type DimensionStat = { dimension: number; pValue: number; statistic: number };

function summarize(values: number[]): Summary {
  // Canonical order keeps floating-point rounding independent of the CSV order.
  values.sort((a, b) => a - b);
  let mean = 0;
  let sumSquares = 0;
  for (let i = 0; i < values.length; i++) {
    const delta = values[i] - mean;
    mean += delta / (i + 1);
    sumSquares += delta * (values[i] - mean);
  }
  const n = values.length;
  return { n, mean, varianceOfMean: sumSquares / (n - 1) / n };
}

function welch(a: Summary, b: Summary) {
  const x = a.varianceOfMean;
  const y = b.varianceOfMean;
  const variance = x + y;
  if (variance === 0) return null; // Both groups are constant, so t is undefined.

  const statistic = Math.abs(a.mean - b.mean) / Math.sqrt(variance);
  // Welch–Satterthwaite degrees of freedom, kept fractional.
  const df = 1 / ((x / variance) ** 2 / (a.n - 1) + (y / variance) ** 2 / (b.n - 1));
  // Evaluate the smaller tail directly to retain precision for large |t|.
  const pValue = 2 * studentTCdf(-statistic, df);
  if (!Number.isFinite(statistic) || !Number.isFinite(pValue)) {
    throw new WelchInputError('Cannot compute Welch’s test for these values. Check the embeddings.');
  }
  return { statistic, pValue };
}

export function selectDiscriminativeDimensions(
  embeddings: number[][],
  labels: Record<string, string>,
  identifiers: string[],
  numDimensions: number
) {
  const width = embeddings[0]?.length;
  if (!width || !Array.isArray(embeddings) || !Array.isArray(identifiers) ||
      embeddings.length !== identifiers.length ||
      embeddings.some(row => !Array.isArray(row) || row.length !== width || !row.every(Number.isFinite))) {
    throw new WelchInputError('Provide one finite embedding of equal length per row.');
  }
  if (!Number.isInteger(numDimensions) || numDimensions < 1 || numDimensions > width) {
    throw new WelchInputError(`Choose between 1 and ${width} dimensions.`);
  }
  if (identifiers.some(id => typeof id !== 'string' || !id.trim()) ||
      new Set(identifiers).size !== identifiers.length) {
    throw new WelchInputError('Each row must have a unique, nonempty identifier.');
  }

  const groups = new Map<string, number[]>();
  identifiers.forEach((id, index) => {
    if (!Object.prototype.hasOwnProperty.call(labels, id)) return;
    const label = labels[id];
    if (!label) return;
    const rows = groups.get(label);
    if (rows) rows.push(index);
    else groups.set(label, [index]);
  });
  const samples = Array.from(groups.values());
  if (samples.length < 2 || samples.some(rows => rows.length < 2)) {
    throw new WelchInputError('Label at least 2 groups with at least 2 examples in each group.');
  }

  const ranked: DimensionStat[] = [];
  for (let dimension = 0; dimension < width; dimension++) {
    const summaries = samples.map(rows => summarize(rows.map(row => embeddings[row][dimension])));
    let best: DimensionStat | undefined;
    for (let i = 0; i < summaries.length; i++) {
      for (let j = i + 1; j < summaries.length; j++) {
        const result = welch(summaries[i], summaries[j]);
        if (result && (!best || result.pValue < best.pValue ||
            (result.pValue === best.pValue && result.statistic > best.statistic))) {
          best = { dimension, ...result };
        }
      }
    }
    if (best) ranked.push(best);
  }

  if (ranked.length < numDimensions) {
    throw new WelchInputError(
      `Only ${ranked.length} dimensions have within-group variation. Select fewer dimensions or add varied examples.`
    );
  }
  // The minimum two-sided p-value ranks coordinates, with index as a stable tie-break.
  ranked.sort((a, b) => a.pValue - b.pValue || a.dimension - b.dimension);
  const dimensionStats = ranked.slice(0, numDimensions);
  return {
    selectedDimensions: dimensionStats.map(stat => stat.dimension),
    dimensionStats
  };
}
