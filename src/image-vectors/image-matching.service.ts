import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { UploadedFile } from '../files/entities/file.entity';
import { ImageMatch } from './entities/image-match.entity';
import { ImageVector } from './entities/image-vector.entity';

type Candidate = { fileId: Types.ObjectId; ownerId: Types.ObjectId; generation: string; vector: number[] };

function cosineSimilarity(left: number[], right: number[]) {
  if (left.length !== right.length || !left.length) return null;
  let dot = 0; let leftNorm = 0; let rightNorm = 0;
  for (let index = 0; index < left.length; index++) {
    const a = left[index]; const b = right[index];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    dot += a * b; leftNorm += a * a; rightNorm += b * b;
  }
  const denominator = Math.sqrt(leftNorm * rightNorm);
  return denominator > 0 ? dot / denominator : null;
}

@Injectable()
export class ImageMatchingService {
  constructor(
    @InjectModel(ImageVector.name) private vectors: Model<ImageVector>,
    @InjectModel(UploadedFile.name) private files: Model<UploadedFile>,
    @InjectModel(ImageMatch.name) private matches: Model<ImageMatch>,
  ) {}

  async findAndStore(sourceFileId: Types.ObjectId) {
    const source = await this.vectors.findOne({ fileId: sourceFileId, status: 'ready' }).lean();
    if (!source) return;

    try {
      const topK = Math.max(1, Math.min(Number(process.env.IMAGE_MATCH_TOP_K ?? 10) || 10, 100));
      const candidates = await this.findPublicCandidates(sourceFileId, source.model, source.dimensions);
      const ranked = candidates
        .map(candidate => ({ candidate, score: cosineSimilarity(source.vector, candidate.vector) }))
        .filter((item): item is { candidate: Candidate; score: number } => item.score !== null)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);

      await this.matches.deleteMany({ sourceFileId });
      if (ranked.length) {
        await this.matches.insertMany(ranked.map(({ candidate, score }, index) => ({
          sourceFileId,
          candidateFileId: candidate.fileId,
          sourceOwnerId: source.ownerId,
          candidateOwnerId: candidate.ownerId,
          sourceGeneration: source.sourceGeneration,
          candidateGeneration: candidate.generation,
          model: source.model,
          cosineSimilarity: Math.max(-1, Math.min(1, score)),
          rank: index + 1,
        })), { ordered: true });
      }
      await this.vectors.updateOne({ _id: source._id }, { $set: { matchingStatus: 'complete', matchCount: ranked.length, matchedAt: new Date() }, $unset: { matchingError: 1 } });
      return ranked.map(({ candidate, score }, index) => ({ fileId: candidate.fileId.toString(), score, rank: index + 1 }));
    } catch (error) {
      await this.vectors.updateOne({ _id: source._id }, { $set: { matchingStatus: 'failed', matchingError: (error instanceof Error ? error.message : 'Unknown matching error').slice(0, 1000) } });
      throw error;
    }
  }

  private async findPublicCandidates(sourceFileId: Types.ObjectId, model: string, dimensions: number): Promise<Candidate[]> {
    const candidates = await this.vectors.find({ fileId: { $ne: sourceFileId }, model, dimensions, status: 'ready' })
      .select({ fileId: 1, ownerId: 1, sourceGeneration: 1, vector: 1 }).lean();
    if (!candidates.length) return [];

    const publicFiles = await this.files.find({
      _id: { $in: candidates.map(candidate => candidate.fileId) },
      status: 'uploaded',
      public: true,
    }).select({ _id: 1, generation: 1 }).lean();
    const generationByFile = new Map(publicFiles.map(file => [file._id.toString(), file.generation]));

    return candidates.flatMap(candidate => {
      const generation = generationByFile.get(candidate.fileId.toString());
      if (!generation || generation !== candidate.sourceGeneration) return [];
      return [{ fileId: candidate.fileId, ownerId: candidate.ownerId, generation, vector: candidate.vector }];
    });
  }
}
