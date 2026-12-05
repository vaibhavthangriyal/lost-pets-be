import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { VertexAiService } from '../utils/providers/GCP/vertex-ai.service';
import { ImageVectorsRepository } from './image-vectors.repository';
import { ImageMatchingService } from './image-matching.service';

@Injectable()
export class ImageVectorsService {
  constructor(private repository: ImageVectorsRepository, private vertex: VertexAiService, private matching: ImageMatchingService) {}

  async hasCurrentEmbedding(fileId: Types.ObjectId, generation: string) {
    return !!(await this.repository.findReady(fileId, generation, this.vertex.model));
  }

  async generate(fileId: Types.ObjectId, ownerId: Types.ObjectId, generation: string, image: Buffer, mimeType: string) {
    if (await this.hasCurrentEmbedding(fileId, generation)) { await this.match(fileId); return; }
    await this.repository.markProcessing(fileId, ownerId, generation, this.vertex.model, this.vertex.dimensions);
    try {
      const vector = await this.vertex.createImageEmbedding(image, mimeType);
      await this.repository.markReady(fileId, generation, this.vertex.model, vector);
      await this.match(fileId);
    } catch (error) {
      await this.repository.markFailed(fileId, generation, this.vertex.model, error instanceof Error ? error.message : 'Unknown Vertex AI error');
      throw error;
    }
  }

  async match(fileId: Types.ObjectId) {
    try { await this.matching.findAndStore(fileId); }
    catch (error) { console.error(`Image matching failed for uploaded file ${fileId.toString()}`, error); }
  }
}
