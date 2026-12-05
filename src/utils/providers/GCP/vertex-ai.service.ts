import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { GoogleAuth } from 'google-auth-library';

type VertexEmbedContentResponse = { embeddings?: Array<{ values?: number[] }> };

@Injectable()
export class VertexAiService {
  private readonly auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
  readonly model = process.env.VERTEX_AI_EMBEDDING_MODEL ?? 'gemini-embedding-2';
  readonly dimensions = Number(process.env.VERTEX_AI_EMBEDDING_DIMENSIONS ?? 1408);

  private async projectId(): Promise<string> {
    const configured = process.env.VERTEX_AI_PROJECT_ID ?? process.env.GCP_PROJECT_ID ?? process.env.GOOGLE_CLOUD_PROJECT;
    if (configured) return configured;
    try { return await this.auth.getProjectId(); }
    catch (error) { throw new ServiceUnavailableException('Vertex AI project is not configured', { cause: error }); }
  }

  private async accessToken(): Promise<string> {
    try {
      const token = await this.auth.getAccessToken();
      if (!token) throw new Error('Google credentials did not return an access token');
      return token;
    } catch (error) { throw new ServiceUnavailableException('Vertex AI credentials are not configured', { cause: error }); }
  }

  async createImageEmbedding(image: Buffer, mimeType: string): Promise<number[]> {
    const [projectId, accessToken] = await Promise.all([this.projectId(), this.accessToken()]);
    const location = process.env.VERTEX_AI_LOCATION ?? 'global';
    const endpoint = `https://aiplatform.${encodeURIComponent(location)}.rep.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(this.model)}:embedContent`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: { parts: [{ inlineData: { mimeType, data: image.toString('base64') } }] },
        outputDimensionality: this.dimensions,
      }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as { error?: { message?: string } };
      throw new Error(`Vertex AI embedding request failed with HTTP ${response.status}: ${error.error?.message ?? 'Unknown error'}`);
    }
    const result = await response.json() as VertexEmbedContentResponse;
    const vector = result.embeddings?.[0]?.values;
    if (!vector?.length || vector.some(value => !Number.isFinite(value))) throw new Error('Vertex AI returned an invalid image embedding');
    return vector;
  }
}
