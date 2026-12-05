import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UtilsModule } from '../utils/utils.module';
import { UploadedFile, UploadedFileSchema } from '../files/entities/file.entity';
import { ImageMatch, ImageMatchSchema } from './entities/image-match.entity';
import { ImageVector, ImageVectorSchema } from './entities/image-vector.entity';
import { ImageVectorsRepository } from './image-vectors.repository';
import { ImageVectorsService } from './image-vectors.service';
import { ImageMatchingService } from './image-matching.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: ImageVector.name, schema: ImageVectorSchema }, { name: UploadedFile.name, schema: UploadedFileSchema }, { name: ImageMatch.name, schema: ImageMatchSchema }]), UtilsModule],
  providers: [ImageVectorsRepository, ImageVectorsService, ImageMatchingService],
  exports: [ImageVectorsService],
})
export class ImageVectorsModule {}
