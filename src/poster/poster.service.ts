import { BadRequestException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { createHash, randomUUID } from 'crypto';
import { PetPost } from '../pets/entities/pet-post.entity';
import { MetaService } from '../meta/meta.service';
import { CreatePosterDto, UpdatePosterDto } from './dto/create-poster.dto';
import { Poster } from './entities/poster.entity';
import { QrService } from '../qr/qr.service';
import { ShortUrlService } from '../short-url/short-url.service';
import { CLOUD_STORAGE, CloudStorage } from '../files/storage/cloud-storage';
import { FilesService } from '../files/services/files.service';

const DOWNLOAD_LIFETIME_MS = 15 * 60 * 1000;
const POSTER_CONTENT_TYPE = 'image/svg+xml';
function id(value: string) { if (!Types.ObjectId.isValid(value)) throw new BadRequestException('Invalid ID'); return new Types.ObjectId(value); }
function xml(value: unknown) { return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!); }
function wrappedLines(value: string, maxChars: number, maxLines: number) {
  const words = value.trim().split(/\s+/).filter(Boolean); const lines: string[] = []; let line = '';
  for (const word of words) { const next = line ? `${line} ${word}` : word; if (next.length > maxChars && line) { lines.push(line); line = word; } else line = next; }
  if (line) lines.push(line);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, maxChars - 1).trimEnd()}…`; }
  return lines;
}

@Injectable()
export class PosterService {
  constructor(
    @InjectModel(Poster.name) private posters: Model<Poster>,
    @InjectModel(PetPost.name) private posts: Model<PetPost>,
    private metadata: MetaService,
    private shortUrls: ShortUrlService,
    private qr: QrService,
    @Inject(CLOUD_STORAGE) private storage: CloudStorage,
    private files: FilesService,
  ) {}

  eligiblePosts(userId: string) { return this.posts.find({ author: id(userId), type: 'lost' }).sort({ createdAt: -1 }).select('title description species breed photos location occurredAt status'); }

  async create(userId: string, dto: CreatePosterDto) {
    const user = id(userId); const post = await this.posts.findOne({ _id: id(dto.postId), author: user, type: 'lost' });
    if (!post) throw new NotFoundException('Lost-pet post not found');
    if (dto.rewardAmount !== undefined && !dto.currency) throw new BadRequestException('Currency is required when a reward is included');
    if (dto.currency) await this.metadata.validateCurrency(dto.currency);
    const poster = await this.posters.findOneAndUpdate({ user, post: post._id }, { $set: { mobileNumber: dto.mobileNumber.trim(), ...(dto.rewardAmount !== undefined ? { rewardAmount: dto.rewardAmount, currency: dto.currency } : {}) }, $setOnInsert: { user, post: post._id, heading: 'MISSING PET', title: post.title, description: post.description } }, { upsert: true, new: true, runValidators: true });
    return this.output(poster, post);
  }

  async list(userId: string) {
    const posters = await this.posters.find({ user: id(userId) }).sort({ createdAt: -1 });
    const posts = await this.posts.find({ _id: { $in: posters.map(poster => poster.post) } });
    const byId = new Map(posts.map(post => [post._id.toString(), post]));
    return Promise.all(posters.flatMap(poster => { const post = byId.get(poster.post.toString()); return post ? [this.output(poster, post)] : []; }));
  }

  async get(userId: string, posterId: string) {
    const poster = await this.posters.findOne({ _id: id(posterId), user: id(userId) });
    if (!poster) throw new NotFoundException('Poster not found');
    const post = await this.posts.findById(poster.post); if (!post) throw new NotFoundException('Post not found');
    return this.output(poster, post);
  }

  async downloadUrl(userId: string, posterId: string) {
    const poster = await this.posters.findOne({ _id: id(posterId), user: id(userId) });
    if (!poster) throw new NotFoundException('Poster not found');
    const post = await this.posts.findById(poster.post); if (!post) throw new NotFoundException('Post not found');
    const prepared = await this.prepareArtifact(poster, post);
    const expiresAt = new Date(Date.now() + DOWNLOAD_LIFETIME_MS);
    return { url: await this.storage.createDownloadUrl(prepared.key, prepared.generation, expiresAt, `missing-pet-${post._id.toString()}.svg`), expiresAt };
  }

  async update(userId: string, posterId: string, dto: UpdatePosterDto) {
    if (dto.rewardAmount !== undefined && !dto.currency) throw new BadRequestException('Currency is required when a reward is included');
    if (dto.currency) await this.metadata.validateCurrency(dto.currency);
    const update = Object.fromEntries(Object.entries(dto).filter(([, value]) => value !== undefined));
    const poster = await this.posters.findOneAndUpdate({ _id: id(posterId), user: id(userId) }, { $set: update }, { new: true, runValidators: true });
    if (!poster) throw new NotFoundException('Poster not found');
    const post = await this.posts.findById(poster.post); if (!post) throw new NotFoundException('Post not found');
    return this.output(poster, post);
  }

  async remove(userId: string, posterId: string) {
    const poster = await this.posters.findOneAndDelete({ _id: id(posterId), user: id(userId) });
    if (!poster) throw new NotFoundException('Poster not found');
    if (poster.artifact && this.storage.deleteObject) {
      try { await this.storage.deleteObject(poster.artifact.key, poster.artifact.generation); }
      catch (error) { console.error(`Could not delete stored poster ${poster._id.toString()}`, error); }
    }
    return { deleted: true };
  }

  private async output(poster: Poster & { _id: Types.ObjectId }, post: PetPost & { _id: Types.ObjectId }) {
    const short = await this.shortUrls.forPost(post._id);
    const qrCodeDataUrl = await this.qr.toDataUrl(this.shortUrls.postPageUrl(post._id));
    const artifact = await this.prepareArtifact(poster, post, qrCodeDataUrl);
    const expiresAt = new Date(Date.now() + DOWNLOAD_LIFETIME_MS);
    const downloadUrl = await this.storage.createDownloadUrl(artifact.key, artifact.generation, expiresAt, `missing-pet-${post._id.toString()}.svg`);
    return { _id: poster._id, postId: post._id, heading: poster.heading || 'MISSING PET', title: poster.title || post.title, description: poster.description || post.description, mobileNumber: poster.mobileNumber, rewardAmount: poster.rewardAmount, currency: poster.currency, shortUrl: short.url, qrCodeDataUrl, species: post.species, breed: post.breed, photos: post.photos ?? [], photo: post.photos?.[0], location: post.location, occurredAt: post.occurredAt, status: post.status, createdAt: (poster as any).createdAt, downloadUrl, downloadUrlExpiresAt: expiresAt };
  }

  private async prepareArtifact(poster: Poster & { _id: Types.ObjectId }, post: PetPost & { _id: Types.ObjectId }, qrCodeDataUrl?: string) {
    if (!this.storage.uploadObject) throw new ServiceUnavailableException('Configured storage provider cannot save poster files');
    const qr = qrCodeDataUrl ?? await this.qr.toDataUrl(this.shortUrls.postPageUrl(post._id));
    const photos = await Promise.all((post.photos ?? []).slice(0, 10).map(photo => this.photoHref(photo)));
    const svg = this.renderSvg(poster, post, qr, photos.filter((photo): photo is string => !!photo));
    const hash = createHash('sha256').update(svg).digest('hex');
    if (poster.artifact?.hash === hash) return poster.artifact;
    const oldArtifact = poster.artifact;
    const key = `posters/${poster.user.toString()}/${poster._id.toString()}/${randomUUID()}.svg`;
    const stored = await this.storage.uploadObject(key, Buffer.from(svg, 'utf8'), POSTER_CONTENT_TYPE);
    const artifact = { key, generation: stored.generation, contentType: stored.contentType, size: stored.size, hash };
    await this.posters.updateOne({ _id: poster._id, user: poster.user }, { $set: { artifact } });
    poster.artifact = artifact;
    if (oldArtifact && this.storage.deleteObject) {
      try { await this.storage.deleteObject(oldArtifact.key, oldArtifact.generation); }
      catch (error) { console.error(`Could not delete replaced poster artifact for ${poster._id.toString()}`, error); }
    }
    return artifact;
  }

  private renderSvg(poster: Poster, post: PetPost, qrCodeDataUrl: string, photos: string[] = []) {
    const [longitude, latitude] = post.location.coordinates;
    const description = wrappedLines(poster.description || post.description || '', 76, 3).map((line, index) => `<text x="400" y="${730 + index * 27}" text-anchor="middle" class="description">${xml(line)}</text>`).join('');
    const reward = poster.rewardAmount && poster.currency ? `<rect x="230" y="625" width="340" height="56" rx="16" fill="#ffdc64"/><text x="400" y="661" text-anchor="middle" class="reward">REWARD: ${xml(poster.currency)} ${xml(poster.rewardAmount.toLocaleString())}</text>` : '';
    const photoMarkup = photos.length ? photos.map((photo, index) => {
      const count = photos.length; const columns = count === 1 ? 1 : count <= 4 ? 2 : 3; const rows = Math.ceil(count / columns); const gap = 8;
      const width = (620 - gap * (columns - 1)) / columns; const height = (340 - gap * (rows - 1)) / rows;
      const x = 90 + (index % columns) * (width + gap); const y = 142 + Math.floor(index / columns) * (height + gap);
      return `<image href="${xml(photo)}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>`;
    }).join('') : `<text x="400" y="340" text-anchor="middle" class="placeholder">PET PHOTO</text>`;
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="210mm" height="297mm" viewBox="0 0 800 1131">
<rect width="800" height="1131" fill="#f6f3ff"/><rect x="20" y="20" width="760" height="1091" rx="24" fill="#fff" stroke="#5b2bf5" stroke-width="12"/>
<path d="M26 45 Q26 26 48 26 H752 Q774 26 774 48 V124 H26Z" fill="#5b2bf5"/><text x="400" y="65" text-anchor="middle" class="eyebrow">PLEASE HELP US FIND</text><text x="400" y="108" text-anchor="middle" class="heading">${xml(poster.heading || 'MISSING PET')}</text>
<rect x="82" y="134" width="636" height="356" rx="18" fill="#eee9ff"/>${photoMarkup}
<text x="400" y="535" text-anchor="middle" class="title">${xml(poster.title || post.title)}</text>
<text x="400" y="575" text-anchor="middle" class="facts">${xml((post.species || 'Pet').replaceAll('_', ' '))}${post.breed ? ` · ${xml(post.breed.replaceAll('_', ' '))}` : ''} · ${xml(new Date(post.occurredAt).toLocaleDateString('en-US'))}</text>
${reward}${description}
<rect x="74" y="835" width="652" height="62" rx="14" fill="#f0ecff"/><text x="400" y="860" text-anchor="middle" class="label">LAST SEEN NEAR</text><text x="400" y="883" text-anchor="middle" class="location">${xml(latitude.toFixed(5))}, ${xml(longitude.toFixed(5))}</text>
<image href="${xml(qrCodeDataUrl)}" x="355" y="912" width="90" height="90"/>
<rect x="26" y="1045" width="748" height="58" rx="0" fill="#5b2bf5"/><text x="400" y="1081" text-anchor="middle" class="phone">${poster.mobileNumber ? `HAVE YOU SEEN THIS PET?  CALL ${xml(poster.mobileNumber)}` : 'HAVE YOU SEEN THIS PET?'}</text>
<style>.eyebrow{font:700 15px Arial,sans-serif;letter-spacing:4px;fill:#ddd4ff}.heading{font:900 36px Arial,sans-serif;letter-spacing:1px;fill:#fff}.title{font:900 36px Arial,sans-serif;fill:#211947}.facts{font:700 18px Arial,sans-serif;fill:#5b2bf5}.reward{font:900 24px Arial,sans-serif;fill:#211947}.description{font:18px Arial,sans-serif;fill:#38334d}.placeholder{font:700 24px Arial,sans-serif;fill:#9287b8}.label{font:700 12px Arial,sans-serif;letter-spacing:2px;fill:#766b98}.location{font:700 18px Arial,sans-serif;fill:#211947}.phone{font:700 17px Arial,sans-serif;fill:#fff}</style></svg>`;
  }

  private async photoHref(photo?: string): Promise<string | undefined> {
    if (!photo) return undefined;
    const fileId = /\/api\/files\/([a-f\d]{24})\/content(?:\?|$)/i.exec(photo)?.[1];
    if (fileId) {
      try {
        const image = await this.files.publicImageBuffer(fileId);
        return `data:${image.mimeType};base64,${image.buffer.toString('base64')}`;
      } catch (error) { console.error(`Could not embed source photo ${fileId} in poster`, error); }
    }
    if (photo.startsWith('/api/')) {
      const apiBase = process.env.PUBLIC_API_URL?.trim().replace(/\/$/, '');
      return apiBase ? `${apiBase}${photo.slice(4)}` : undefined;
    }
    try { const url = new URL(photo); return url.protocol === 'https:' ? url.toString() : undefined; } catch { return undefined; }
  }
}
