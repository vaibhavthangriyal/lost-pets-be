import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';

@Schema({ timestamps: true, collection: 'image_matches' })
export class ImageMatch {
  @Prop({ type: Types.ObjectId, ref: 'UploadedFile', required: true, index: true }) sourceFileId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'UploadedFile', required: true, index: true }) candidateFileId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'User', required: true }) sourceOwnerId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true }) candidateOwnerId: Types.ObjectId;
  @Prop({ required: true }) sourceGeneration: string;
  @Prop({ required: true }) candidateGeneration: string;
  @Prop({ required: true }) model: string;
  @Prop({ required: true, min: -1, max: 1 }) cosineSimilarity: number;
  @Prop({ required: true, min: 1 }) rank: number;
}

export const ImageMatchSchema = SchemaFactory.createForClass(ImageMatch);
ImageMatchSchema.index({ sourceFileId: 1, candidateFileId: 1 }, { unique: true });
