import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { PetPost } from '../pets/entities/pet-post.entity';
import { ImageMatch } from '../image-vectors/entities/image-match.entity';
import { LocationSettingsDto, PushDeviceDto } from './dto/notifications.dto';
import { AppNotification } from './entities/app-notification.entity';
import { NotificationLocation } from './entities/notification-location.entity';
import { PushDevice } from './entities/push-device.entity';
import { PUSH_NOTIFICATION_SERVICE, PushNotificationService } from './push/push-notification.service';
import { SocketNotificationService } from './socket/socket-notification.service';

type Point = { type: string; coordinates: number[] };
type PostNotificationInput = { _id: Types.ObjectId; title: string; type: string; species?: string; photos?: string[]; author?: Types.ObjectId | { _id: Types.ObjectId }; location: Point };
type AlertAreaMatch = { _id: Types.ObjectId; user: Types.ObjectId; name: string; radiusKm: number; location: Point; distanceMeters: number };
type LostPostMatch = { post: { _id: Types.ObjectId; author: Types.ObjectId; title: string; species?: string; location: Point }; score: number };

function id(value: string) { if (!Types.ObjectId.isValid(value)) throw new BadRequestException('Invalid ID'); return new Types.ObjectId(value); }
function point(location: { latitude: number; longitude: number }) { return { type: 'Point' as const, coordinates: [location.longitude, location.latitude] as [number, number] }; }
function imageFileId(photo: string) { return /\/files\/([a-f\d]{24})\/content(?:\?|$)/i.exec(photo)?.[1]?.toLowerCase(); }
function titlePetName(title: string) { return title.replace(/^(?:(?:missing|lost|found|sighting)(?:\s+pet)?\s*[:\-–]?\s*)/i, '').trim() || title; }
function distanceMeters(first: Point, second: Point) {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const [firstLongitude, firstLatitude] = first.coordinates; const [secondLongitude, secondLatitude] = second.coordinates;
  const latitudeDelta = radians(secondLatitude - firstLatitude); const longitudeDelta = radians(secondLongitude - firstLongitude);
  const a = Math.sin(latitudeDelta / 2) ** 2 + Math.cos(radians(firstLatitude)) * Math.cos(radians(secondLatitude)) * Math.sin(longitudeDelta / 2) ** 2;
  const normalizedA = Math.min(1, Math.max(0, a));
  return 6371000 * 2 * Math.atan2(Math.sqrt(normalizedA), Math.sqrt(1 - normalizedA));
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectModel(NotificationLocation.name) private locations: Model<NotificationLocation>,
    @InjectModel(AppNotification.name) private notifications: Model<AppNotification>,
    @InjectModel(PushDevice.name) private devices: Model<PushDevice>,
    @Inject(PUSH_NOTIFICATION_SERVICE) private push: PushNotificationService,
    private socket: SocketNotificationService,
    @InjectModel(ImageMatch.name) private imageMatches?: Model<ImageMatch>,
    @InjectModel(PetPost.name) private posts?: Model<PetPost>,
  ) {}

  listLocations(userId: string) { return this.locations.find({ user: id(userId) }).sort({ createdAt: -1 }); }
  async createLocation(userId: string, dto: LocationSettingsDto) {
    if (await this.locations.countDocuments({ user: id(userId) }) >= 10) throw new BadRequestException('You can save up to 10 locations');
    return this.locations.create({ user: id(userId), name: dto.name.trim(), location: point(dto.location), radiusKm: dto.radiusKm, types: dto.types, active: dto.active ?? true });
  }
  async saveAutomaticLocation(userId: string, location: { latitude: number; longitude: number }, source: 'account' | 'post' = 'account') {
    const user = id(userId); const geoPoint = point(location);
    const nearby = await this.locations.findOne({ user, location: { $near: { $geometry: geoPoint, $maxDistance: 100 } } });
    if (nearby) return nearby;
    if (await this.locations.countDocuments({ user }) >= 10) return null;
    return this.locations.create({ user, name: source === 'post' ? 'Post location' : 'Current location', location: geoPoint, radiusKm: 5, types: ['lost', 'sighting', 'rescue'], active: true });
  }
  async updateLocation(userId: string, locationId: string, dto: LocationSettingsDto) {
    const location = await this.locations.findOneAndUpdate({ _id: id(locationId), user: id(userId) }, { $set: { name: dto.name.trim(), location: point(dto.location), radiusKm: dto.radiusKm, types: dto.types, active: dto.active ?? true } }, { new: true, runValidators: true });
    if (!location) throw new NotFoundException('Location not found'); return location;
  }
  async deleteLocation(userId: string, locationId: string) { const result = await this.locations.deleteOne({ _id: id(locationId), user: id(userId) }); if (!result.deletedCount) throw new NotFoundException('Location not found'); return { deleted: true }; }
  registerDevice(userId: string, dto: PushDeviceDto) { const user = id(userId); return this.devices.findOneAndUpdate({ $or: [{ user, deviceId: dto.deviceId }, { pushToken: dto.pushToken }] }, { $set: { user, deviceId: dto.deviceId, platform: dto.platform, pushToken: dto.pushToken, enabled: true, failureCount: 0, lastSeenAt: new Date() } }, { upsert: true, new: true, runValidators: true }); }
  async removeDevice(userId: string, deviceId: string) { await this.devices.updateOne({ user: id(userId), deviceId }, { $set: { enabled: false } }); return { disabled: true }; }
  list(userId: string, skip = 0, limit = 30) { return this.notifications.find({ user: id(userId) }).sort({ createdAt: -1 }).skip(skip).limit(Math.min(limit, 100)); }
  async unreadCount(userId: string) { return { count: await this.notifications.countDocuments({ user: id(userId), readAt: { $exists: false } }) }; }
  async open(userId: string, notificationId: string) { const notification = await this.notifications.findOneAndUpdate({ _id: id(notificationId), user: id(userId) }, { $set: { readAt: new Date(), openedAt: new Date() } }, { new: true }); if (!notification) throw new NotFoundException('Notification not found'); return notification; }
  async readAll(userId: string) { await this.notifications.updateMany({ user: id(userId), readAt: { $exists: false } }, { $set: { readAt: new Date() } }); return { read: true }; }

  async postCreated(post: PostNotificationInput, authorId: string) {
    const areas = await this.locations.aggregate<AlertAreaMatch>([
      { $geoNear: { near: { type: 'Point' as const, coordinates: [post.location.coordinates[0], post.location.coordinates[1]] as [number, number] }, distanceField: 'distanceMeters', spherical: true, maxDistance: 100000, query: { active: true, types: post.type, user: { $ne: id(authorId) } } } },
      { $match: { $expr: { $lte: ['$distanceMeters', { $multiply: ['$radiusKm', 1000] }] } } },
      { $sort: { distanceMeters: 1 } },
    ]);
    const closest = new Map<string, AlertAreaMatch>();
    for (const area of areas) if (!closest.has(area.user.toString())) closest.set(area.user.toString(), area);

    const lostMatches = await this.matchingLostPosts(post);
    for (const area of closest.values()) {
      const matchesInArea = lostMatches
        .filter(match => distanceMeters(area.location, match.post.location) <= area.radiusKm * 1000)
        .sort((a, b) => b.score - a.score);
      const bestLostMatch = matchesInArea[0];
      const nearbyLostPost = matchesInArea.find(match => match.post.author.toString() === area.user.toString());
      if (nearbyLostPost) {
        const petType = nearbyLostPost.post.species?.trim() || 'pet';
        const petName = titlePetName(nearbyLostPost.post.title);
        await this.deliver({
          user: area.user, post, type: 'image_match', title: `Possible match for ${petName}`,
          body: `Hey, someone might have seen a ${petType} like ${petName}. The report is within your ${area.name} alert area.`,
          matchedLocation: area._id, matchedPost: nearbyLostPost.post._id, matchedPostLocation: nearbyLostPost.post.location, matchScore: nearbyLostPost.score,
        });
        continue;
      }

      const body = post.type === 'lost'
        ? `A ${post.species?.trim() || 'pet'} went missing from your ${area.name} area.`
        : bestLostMatch
          ? `A ${bestLostMatch.post.species?.trim() || 'pet'} from a lost-pet report may have been seen in your ${area.name} area.`
        : `${post.title} was reported within your ${area.name} alert area.`;
      await this.deliver({
        user: area.user, post, type: post.type === 'lost' ? 'nearby_post' : bestLostMatch ? 'image_match_nearby' : 'nearby_post',
        title: post.type === 'lost' ? 'Lost pet in your area' : bestLostMatch ? 'Possible pet match near you' : 'New pet post near you', body,
        matchedLocation: area._id, ...(bestLostMatch ? { matchedPost: bestLostMatch.post._id, matchedPostLocation: bestLostMatch.post.location, matchScore: bestLostMatch.score } : {}),
      });
    }
  }

  async commentCreated(ownerId: string, postId: string, postTitle: string, commenter: string, commentId: string) {
    const user = id(ownerId); const post = id(postId);
    const title = 'New comment on your post'; const body = `${commenter} commented: ${postTitle}`;
    const notification = await this.notifications.create({ user, post, type: `comment_${commentId}`, title, body });
    const createdAt = new Date((notification as any).createdAt ?? Date.now()).toISOString();
    this.socket.sendToUser(ownerId, { _id: notification._id.toString(), post: postId, type: 'comment', title, body, createdAt });
    const devices = await this.devices.find({ user, enabled: true });
    if (devices.length) void this.push.send(devices.map(device => device.pushToken), { title, body, data: { type: 'comment', postId, notificationId: notification._id.toString(), deepLink: `pawprint://posts/${postId}` } }).then(({ invalidTokens }) => invalidTokens.length ? this.devices.updateMany({ pushToken: { $in: invalidTokens } }, { $set: { enabled: false } }) : undefined).catch(() => undefined);
  }

  private async matchingLostPosts(post: PostNotificationInput): Promise<LostPostMatch[]> {
    const result: LostPostMatch[] = [];
    const imageMatches = this.imageMatches; const posts = this.posts;
    if (!imageMatches || !posts || !['sighting', 'rescue'].includes(post.type)) return result;
    const sourceFileIds = [...new Set((post.photos ?? []).map(imageFileId).filter((value): value is string => !!value))].map(value => new Types.ObjectId(value));
    if (!sourceFileIds.length) return result;

    const maxRank = Math.max(1, Number(process.env.IMAGE_MATCH_NOTIFICATION_MAX_RANK ?? 3) || 3);
    const parsedThreshold = Number(process.env.IMAGE_MATCH_NOTIFICATION_MIN_COSINE ?? 0.78);
    const minScore = Number.isFinite(parsedThreshold) ? Math.max(-1, Math.min(1, parsedThreshold)) : 0.78;
    const matches = await imageMatches.find({ sourceFileId: { $in: sourceFileIds }, rank: { $lte: maxRank }, cosineSimilarity: { $gte: minScore } })
      .sort({ cosineSimilarity: -1, rank: 1 }).limit(100).lean();
    if (!matches.length) return result;

    const candidateIds = [...new Map(matches.map(match => [match.candidateFileId.toString(), match.candidateFileId])).values()];
    const photoPatterns = candidateIds.map(fileId => new RegExp(`/files/${fileId.toString()}/content(?:\\?|$)`, 'i'));
    const lostPosts = await posts.find({ type: 'lost', status: 'active', photos: { $in: photoPatterns } })
      .select({ _id: 1, author: 1, title: 1, species: 1, location: 1, photos: 1 }).lean();
    const postAuthor = post.author as any;
    const postAuthorId = postAuthor?._id?.toString?.() ?? postAuthor?.toString?.();
    for (const lostPost of lostPosts) {
      const lostFileIds = new Set(lostPost.photos.map(imageFileId).filter((value): value is string => !!value));
      const best = matches.find(match => lostFileIds.has(match.candidateFileId.toString()));
      if (!best || lostPost.author.toString() === postAuthorId) continue;
      result.push({ post: lostPost as unknown as LostPostMatch['post'], score: best.cosineSimilarity });
    }
    return result;
  }

  private async deliver(input: { user: Types.ObjectId; post: PostNotificationInput; type: string; title: string; body: string; matchedLocation?: Types.ObjectId; matchedPost?: Types.ObjectId; matchedPostLocation?: Point; matchScore?: number }) {
    const filter = { user: input.user, post: input.post._id, type: input.type };
    const result = await this.notifications.findOneAndUpdate(filter, { $setOnInsert: {
      ...filter,
      title: input.title,
      body: input.body,
      location: input.post.location,
      ...(input.matchedLocation ? { matchedLocation: input.matchedLocation } : {}),
      ...(input.matchedPost ? { matchedPost: input.matchedPost } : {}),
      ...(input.matchedPostLocation ? { matchedPostLocation: input.matchedPostLocation } : {}),
      ...(input.matchScore !== undefined ? { matchScore: input.matchScore } : {}),
    } }, { upsert: true, new: true, includeResultMetadata: true }) as any;
    const notification = result && 'value' in result ? result.value : result;
    if (!notification) return;
    if (result?.lastErrorObject && !result.lastErrorObject.upserted) return;
    const createdAt = new Date((notification as any).createdAt ?? Date.now()).toISOString();
    this.socket.sendToUser(input.user.toString(), {
      _id: notification._id.toString(), post: input.post._id.toString(), type: input.type, title: input.title, body: input.body, createdAt,
      location: { type: 'Point', coordinates: [input.post.location.coordinates[0], input.post.location.coordinates[1]] },
      ...(input.matchedPost ? { matchedPost: input.matchedPost.toString() } : {}),
      ...(input.matchedPostLocation ? { matchedPostLocation: { type: 'Point', coordinates: [input.matchedPostLocation.coordinates[0], input.matchedPostLocation.coordinates[1]] } } : {}),
      ...(input.matchScore !== undefined ? { matchScore: input.matchScore } : {}),
    });
    const devices = await this.devices.find({ user: input.user, enabled: true });
    if (!devices.length) return;
    const [longitude, latitude] = input.post.location.coordinates;
    void this.push.send(devices.map(device => device.pushToken), { title: input.title, body: input.body, data: {
      type: input.type, postId: input.post._id.toString(), notificationId: notification._id.toString(), deepLink: `pawprint://posts/${input.post._id}`,
      latitude: String(latitude), longitude: String(longitude),
      ...(input.matchedPost ? { matchedPostId: input.matchedPost.toString() } : {}), ...(input.matchScore !== undefined ? { matchScore: String(input.matchScore) } : {}),
      ...(input.matchedPostLocation ? { matchedLatitude: String(input.matchedPostLocation.coordinates[1]), matchedLongitude: String(input.matchedPostLocation.coordinates[0]) } : {}),
    } }).then(({ invalidTokens }) => invalidTokens.length ? this.devices.updateMany({ pushToken: { $in: invalidTokens } }, { $set: { enabled: false } }) : undefined).catch(() => undefined);
  }
}
