import { Global, Module } from '@nestjs/common';
import { ImageCompressionService } from './image-compression.service';
import { FcmService } from './providers/GCP/fcm.service';
import { PubSubService } from './providers/GCP/pubsub.service';
import { VertexAiService } from './providers/GCP/vertex-ai.service';

@Global()
@Module({ providers: [ImageCompressionService, FcmService, PubSubService, VertexAiService], exports: [ImageCompressionService, FcmService, PubSubService, VertexAiService] })
export class UtilsModule {}
