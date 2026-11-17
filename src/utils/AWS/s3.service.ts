import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { CloudStorage, StoredObject } from '../../files/storage/cloud-storage';

@Injectable()
export class S3StorageService implements CloudStorage {
  private readonly client = new S3Client({ region: process.env.AWS_REGION });
  private bucketName(): string {
    const name = process.env.AWS_BUCKET;
    if (!name) throw new ServiceUnavailableException('AWS_BUCKET is not configured');
    return name;
  }
  private expiresIn(expiresAt: Date): number {
    const seconds = (expiresAt.getTime() - Date.now()) / 1000;
    return seconds > 0 ? seconds : 1;
  }
  async createUploadUrl(key: string, contentType: string, expiresAt: Date): Promise<string> {
    const url = await getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.bucketName(), Key: key, ContentType: contentType }), { expiresIn: this.expiresIn(expiresAt) });
    return url;
  }
  async getObject(key: string): Promise<StoredObject | null> {
    try {
      const metadata = await this.client.send(new HeadObjectCommand({ Bucket: this.bucketName(), Key: key }));
      if (!metadata.ContentLength || !metadata.ContentType) throw new Error('Incomplete S3 object metadata');
      return { size: Number(metadata.ContentLength), contentType: metadata.ContentType, generation: String(metadata.ETag ?? '') };
    } catch (error) {
      const err = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) return null;
      throw error;
    }
  }
  async createDownloadUrl(key: string, generation: string, expiresAt: Date): Promise<string> {
    const url = await getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucketName(), Key: key }), { expiresIn: this.expiresIn(expiresAt) });
    return url;
  }
}
