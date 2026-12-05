import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ImageVector } from './entities/image-vector.entity';

@Injectable()
export class ImageVectorsRepository {
  constructor(@InjectModel(ImageVector.name) private vectors: Model<ImageVector>) {}

  findReady(fileId: Types.ObjectId, generation: string, model: string) {
    return this.vectors.findOne({ fileId, sourceGeneration: generation, model, status: 'ready' });
  }

  markProcessing(fileId: Types.ObjectId, ownerId: Types.ObjectId, generation: string, model: string, dimensions: number) {
    return this.vectors.findOneAndUpdate(
      { fileId },
      { $set: { ownerId, sourceGeneration: generation, model, dimensions, vector: [], status: 'processing', matchingStatus: 'pending', matchCount: 0 }, $unset: { errorMessage: 1, generatedAt: 1, matchedAt: 1, matchingError: 1 }, $inc: { attempts: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }

  markReady(fileId: Types.ObjectId, generation: string, model: string, vector: number[]) {
    return this.vectors.updateOne({ fileId, sourceGeneration: generation, model }, { $set: { vector, dimensions: vector.length, status: 'ready', generatedAt: new Date() }, $unset: { errorMessage: 1 } });
  }

  markFailed(fileId: Types.ObjectId, generation: string, model: string, message: string) {
    return this.vectors.updateOne({ fileId, sourceGeneration: generation, model }, { $set: { status: 'failed', errorMessage: message.slice(0, 1000) } });
  }
}
