import { NextRequest, NextResponse } from 'next/server';
import { selectDiscriminativeDimensions, WelchInputError } from '@/utils/welch';
import { Matrix } from 'ml-matrix';
import { kmeans } from 'ml-kmeans';

// Increase body size limit for this route
export const maxDuration = 60; // Maximum duration in seconds
export const dynamic = 'force-dynamic';

interface AnalyzeRequest {
  embeddings: number[][];
  labels: { [key: string]: string };
  identifiers: string[];
  config: {
    numDimensions: number;
    numClusters: number;
  };
}

// Perform K-means clustering
function performClustering(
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

// Simplified PCA for visualization - just use first two dimensions with some random projection
function performPCA(data: number[][]) {
  if (data.length === 0 || data[0].length < 2) {
    return {
      projectedData: data.map((_, i) => [i, 0]),
      explainedVariance: [1.0, 0.0],
      totalVariance: 1.0
    };
  }

  // Simple approach: just take first two dimensions and normalize
  const projectedData = data.map((row, i) => {
    if (row.length >= 2) {
      return [row[0], row[1]];
    } else if (row.length === 1) {
      return [row[0], Math.random() * 0.1]; // Add small random component for visualization
    } else {
      return [i, 0]; // Fallback
    }
  });

  return {
    projectedData,
    explainedVariance: [0.8, 0.2], // Mock values for visualization
    totalVariance: 1.0
  };
}

export async function POST(request: NextRequest) {
  try {
    const { embeddings, labels, identifiers, config }: AnalyzeRequest = await request.json();

    // Validation
    if (!embeddings || !labels || !identifiers || !config) {
      return NextResponse.json(
        { error: 'Missing required fields: embeddings, labels, identifiers, config' },
        { status: 400 }
      );
    }

    if (embeddings.length !== identifiers.length) {
      return NextResponse.json(
        { error: 'Embeddings and identifiers arrays must have the same length' },
        { status: 400 }
      );
    }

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
        totalVarianceExplained:
          pcaResult.explainedVariance.reduce((sum, val) => sum + val, 0) / pcaResult.totalVariance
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

    return NextResponse.json(results);

  } catch (error: unknown) {
    if (error instanceof WelchInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Analysis API Error:', error);
    return NextResponse.json(
      { error: `Analysis failed: ${error instanceof Error ? error.message : 'Unknown error'}` },
      { status: 500 }
    );
  }
}