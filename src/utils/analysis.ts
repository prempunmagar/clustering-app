import { selectDiscriminativeDimensions } from './welch';
import { Matrix, SingularValueDecomposition } from 'ml-matrix';
import { kmeans } from 'ml-kmeans';

export { selectDiscriminativeDimensions };

// Perform K-means clustering
export function performClustering(
  embeddings: number[][],
  selectedDimensions: number[],
  numClusters: number
) {
  // Extract selected dimensions
  const reducedEmbeddings = embeddings.map(embedding =>
    selectedDimensions.map(dim => embedding[dim])
  );

  // Standardize the data
  const matrix = new Matrix(reducedEmbeddings);
  const means = matrix.mean('column') as number[];

  // Calculate standard deviations manually
  const stds: number[] = [];
  for (let col = 0; col < matrix.columns; col++) {
    let sum = 0;
    const mean = means[col];
    for (let row = 0; row < matrix.rows; row++) {
      const diff = matrix.get(row, col) - mean;
      sum += diff * diff;
    }
    stds.push(Math.sqrt(sum / (matrix.rows - 1)));
  }

  const standardizedMatrix = matrix.clone();
  for (let col = 0; col < matrix.columns; col++) {
    if (stds[col] > 0) {
      for (let row = 0; row < matrix.rows; row++) {
        const standardized = (matrix.get(row, col) - means[col]) / stds[col];
        standardizedMatrix.set(row, col, standardized);
      }
    }
  }

  // Perform K-means clustering
  const kmeansResult = kmeans(standardizedMatrix.to2DArray(), numClusters, {
    initialization: 'random',
    maxIterations: 100
  });

  return {
    clusters: kmeansResult.clusters,
    centroids: kmeansResult.centroids,
    standardizedData: standardizedMatrix.to2DArray(),
    means: means,
    stds: stds
  };
}

// Real PCA for visualization using SVD
export function performPCA(data: number[][]) {
  if (data.length === 0 || data[0].length === 0) {
    return {
      projectedData: data.map((_, i) => [i, 0]),
      explainedVariance: [1.0, 0.0],
      totalVariance: 1.0
    };
  }

  const matrix = new Matrix(data);

  // Handle edge case where we have fewer dimensions than needed
  if (matrix.columns < 2) {
    return {
      projectedData: data.map((row, i) => [row[0] || 0, i * 0.1]),
      explainedVariance: [1.0, 0.0],
      totalVariance: 1.0
    };
  }

  // Center the data (subtract mean from each column)
  const means = matrix.mean('column') as number[];
  const centeredMatrix = matrix.clone();
  for (let col = 0; col < matrix.columns; col++) {
    for (let row = 0; row < matrix.rows; row++) {
      centeredMatrix.set(row, col, matrix.get(row, col) - means[col]);
    }
  }

  // Perform SVD (Singular Value Decomposition)
  const svd = new SingularValueDecomposition(centeredMatrix, {
    computeLeftSingularVectors: true,
    computeRightSingularVectors: false
  });

  // Get the first 2 principal components
  const pc1 = svd.leftSingularVectors.getColumn(0);
  const pc2 = svd.leftSingularVectors.getColumn(1);

  // Project data onto first 2 principal components
  const projectedData = pc1.map((val, idx) => [val, pc2[idx]]);

  // Calculate explained variance
  const singularValues = svd.diagonal;
  const eigenvalues = singularValues.map(sv => sv * sv / (matrix.rows - 1));
  const totalVariance = eigenvalues.reduce((sum, val) => sum + val, 0);

  const explainedVariance = [
    eigenvalues[0] / totalVariance,
    eigenvalues[1] / totalVariance
  ];

  console.log('PCA Debug:', {
    numDimensions: matrix.columns,
    numSamples: matrix.rows,
    numComponents: eigenvalues.length,
    pc1Variance: (explainedVariance[0] * 100).toFixed(2) + '%',
    pc2Variance: (explainedVariance[1] * 100).toFixed(2) + '%',
    totalExplained: ((explainedVariance[0] + explainedVariance[1]) * 100).toFixed(2) + '%'
  });

  return {
    projectedData,
    explainedVariance,
    totalVariance: explainedVariance[0] + explainedVariance[1]
  };
}

export function performAnalysis(
  embeddings: number[][],
  labels: { [key: string]: string },
  identifiers: string[],
  config: {
    numDimensions: number;
    numClusters: number;
  }
) {
  // Step 1: Select discriminative dimensions using t-tests
  const { selectedDimensions, dimensionStats } = selectDiscriminativeDimensions(
    embeddings,
    labels,
    identifiers,
    config.numDimensions
  );

  // Step 2: Perform clustering using selected dimensions
  const clusteringResult = performClustering(
    embeddings,
    selectedDimensions,
    config.numClusters
  );

  // Step 3: Perform PCA for visualization
  const pcaResult = performPCA(clusteringResult.standardizedData);

  // Step 4: Prepare results
  const results = {
    clusterAssignments: clusteringResult.clusters,
    visualization: {
      points: pcaResult.projectedData.map((point, index) => ({
        x: point[0],
        y: point[1],
        identifier: identifiers[index],
        cluster: clusteringResult.clusters[index],
        label: labels[identifiers[index]] || null
      })),
      explainedVariance: pcaResult.explainedVariance,
      totalVarianceExplained: pcaResult.totalVariance
    },
    statistics: {
      selectedDimensions,
      dimensionStats,
      selectionMethod: 'Welch t-test (two-sided, minimum unadjusted p-value per dimension)',
      numClusters: config.numClusters,
      numDimensions: config.numDimensions,
      totalSamples: embeddings.length,
      labeledSamples: Object.keys(labels).length
    },
    clusters: Array.from({ length: config.numClusters }, (_, clusterIndex) => {
      const clusterItems = identifiers
        .map((id, index) => ({ id, index }))
        .filter(item => clusteringResult.clusters[item.index] === clusterIndex)
        .map(item => ({
          identifier: item.id,
          label: labels[item.id] || null
        }));

      return {
        id: clusterIndex,
        items: clusterItems,
        size: clusterItems.length
      };
    })
  };

  return results;
}
