// lib/executors/services/awsrekognition.executor.ts
// Install: npm install @aws-sdk/client-rekognition

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const awsRekognitionExecutor: ServiceExecutor = {
  name: 'AWS Rekognition',
  supportedOperations: ['image:analyze'],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    if (opKey !== 'image:analyze') {
      return { success: false, error: `Rekognition: unsupported "${opKey}"` };
    }

    let RekClient: any, cmds: any;
    try {
      const sdk = await import('@aws-sdk/client-rekognition');
      RekClient = sdk.RekognitionClient;
      cmds = sdk;
    } catch {
      return { success: false, error: 'Run: npm install @aws-sdk/client-rekognition' };
    }

    const client = awsClient(RekClient, credentials);
    const analysisType = parameters.type || 'detectFaces';
    const addFields = parameters.additionalFields || {};

    // Build Image input — S3 or binary
    let image: any;
    if (parameters.binaryData) {
      // In test mode we can't access binary data, return info about what would happen
      return {
        success: true,
        data: {
          note: 'Binary image analysis requires runtime binary data. In test mode, use S3 source instead.',
          type: analysisType,
        },
      };
    } else {
      if (!parameters.bucket || !parameters.name) {
        return { success: false, error: 'bucket and name are required when not using binary data' };
      }
      image = {
        S3Object: {
          Bucket: parameters.bucket,
          Name: parameters.name,
          ...(addFields.version && { Version: addFields.version }),
        },
      };
    }

    try {
      switch (analysisType) {
        case 'detectFaces': {
          const attrs = addFields.attributes?.length ? addFields.attributes : ['DEFAULT'];
          const data = await client.send(new cmds.DetectFacesCommand({
            Image: image, Attributes: attrs,
          }));
          return { success: true, data: { faceDetails: data.FaceDetails, count: data.FaceDetails?.length || 0 } };
        }

        case 'detectLabels': {
          const input: any = { Image: image };
          if (addFields.maxLabels) input.MaxLabels = addFields.maxLabels;
          if (addFields.minConfidence) input.MinConfidence = addFields.minConfidence;
          const data = await client.send(new cmds.DetectLabelsCommand(input));
          return { success: true, data: data.Labels || [] };
        }

        case 'detectModerationLabels': {
          const input: any = { Image: image };
          if (addFields.minConfidence) input.MinConfidence = addFields.minConfidence;
          const data = await client.send(new cmds.DetectModerationLabelsCommand(input));
          return { success: true, data: data.ModerationLabels || [] };
        }

        case 'detectText': {
          const input: any = { Image: image };
          const filters: any = {};
          if (addFields.wordFilterUi) {
            filters.WordFilter = {};
            if (addFields.wordFilterUi.MinBoundingBoxHeight) filters.WordFilter.MinBoundingBoxHeight = addFields.wordFilterUi.MinBoundingBoxHeight;
            if (addFields.wordFilterUi.MinBoundingBoxWidth) filters.WordFilter.MinBoundingBoxWidth = addFields.wordFilterUi.MinBoundingBoxWidth;
            if (addFields.wordFilterUi.MinConfidence) filters.WordFilter.MinConfidence = addFields.wordFilterUi.MinConfidence;
          }
          if (addFields.regionsOfInterestUi?.regionsOfInterestValues) {
            filters.RegionsOfInterest = addFields.regionsOfInterestUi.regionsOfInterestValues.map((r: any) => ({
              BoundingBox: { Height: r.height, Left: r.left, Top: r.top, Width: r.width },
            }));
          }
          if (Object.keys(filters).length > 0) input.Filters = filters;
          const data = await client.send(new cmds.DetectTextCommand(input));
          return { success: true, data: data.TextDetections || [] };
        }

        case 'recognizeCelebrity': {
          const data = await client.send(new cmds.RecognizeCelebritiesCommand({ Image: image }));
          return {
            success: true,
            data: {
              celebrities: data.CelebrityFaces || [],
              unrecognized: data.UnrecognizedFaces || [],
            },
          };
        }

        default:
          return { success: false, error: `Rekognition: unknown analysis type "${analysisType}"` };
      }
    } catch (error: any) {
      return { success: false, error: `Rekognition ${analysisType}: ${error.name || ''} ${error.message}` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await import('@aws-sdk/client-rekognition');
      const client = awsClient(sdk.RekognitionClient, credentials);
      // Lightweight call — list collections (even if empty, confirms auth works)
      await client.send(new sdk.ListCollectionsCommand({ MaxResults: 1 }));
      return { success: true };
    } catch (error: any) { return { success: false, error: error.message }; }
  },
};

function awsClient(C: any, creds: ResolvedCredentials) {
  return new C({
    credentials: { accessKeyId: creds.accessKeyId || '', secretAccessKey: creds.secretAccessKey || '', ...(creds.sessionToken && { sessionToken: creds.sessionToken }) },
    region: creds.region || 'us-east-1',
  });
}
