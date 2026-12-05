import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';

@Schema({ timestamps: true, collection: 'image_vectors' })
export class ImageVector {
  @Prop({ type: Types.ObjectId, ref: 'UploadedFile', required: true, unique: true }) fileId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true }) ownerId: Types.ObjectId;
  @Prop({ required: true }) sourceGeneration: string;
  @Prop({ required: true }) model: string;
  @Prop({ required: true }) dimensions: number;
  @Prop({ type: [Number], required: true, default: [] }) vector: number[];
  @Prop({ enum: ['processing', 'ready', 'failed'], required: true, default: 'processing', index: true }) status: string;
  @Prop({ enum: ['pending', 'complete', 'failed'], required: true, default: 'pending', index: true }) matchingStatus: string;
  @Prop({ required: true, default: 0 }) matchCount: number;
  @Prop() matchedAt?: Date;
  @Prop() matchingError?: string;
  @Prop({ required: true, default: 0 }) attempts: number;
  @Prop() errorMessage?: string;
  @Prop() generatedAt?: Date;
}

export const ImageVectorSchema = SchemaFactory.createForClass(ImageVector);
