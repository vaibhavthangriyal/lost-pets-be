import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User } from '../entities/user.entity';
import { OtpChallenge } from '../entities/otp-challenge.entity';

@Injectable()
export class AuthRepository {
  constructor(@InjectModel(User.name) private users: Model<User>, @InjectModel(OtpChallenge.name) private otps: Model<OtpChallenge>) {}
  saveChallenge(identifier: string, channel: 'email' | 'sms', digest: string, expiresAt: Date) {
    return this.otps.findOneAndUpdate({ identifier }, { identifier, channel, digest, expiresAt, attempts: 0 }, { upsert: true });
  }
  attemptChallenge(identifier: string) {
    return this.otps.findOneAndUpdate({ identifier, expiresAt: { $gt: new Date() }, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } }, { new: true });
  }
  consumeChallenge(id: unknown, digest: string) { return this.otps.deleteOne({ _id: id, digest }); }
  findUserByIdentity(identity: { email?: string; phoneNumber?: string }) {
    const clauses = [identity.email ? { email: identity.email } : null, identity.phoneNumber ? { phoneNumber: identity.phoneNumber } : null].filter(Boolean);
    return clauses.length ? this.users.findOne({ $or: clauses as { email?: string; phoneNumber?: string }[] }) : null;
  }
  async findOrCreateUser(identity: { email?: string; phoneNumber?: string }, displayName?: string) {
    const existing = await this.findUserByIdentity(identity);
    if (existing) {
      const updates: { email?: string; phoneNumber?: string } = {};
      if (!existing.email && identity.email) updates.email = identity.email;
      if (!existing.phoneNumber && identity.phoneNumber) updates.phoneNumber = identity.phoneNumber;
      if (!existing.displayName && displayName) Object.assign(updates, { displayName });
      return Object.keys(updates).length ? this.users.findByIdAndUpdate(existing._id, { $set: updates }, { new: true, runValidators: true }) : existing;
    }
    if (!displayName?.trim()) return null;
    return this.users.create({ ...identity, displayName });
  }
  async findOrCreateGoogleUser(identity: { googleId: string; email?: string; displayName: string }) {
    const existing = await this.users.findOne({ $or: [{ googleId: identity.googleId }, ...(identity.email ? [{ email: identity.email }] : [])] });
    if (existing) {
      const updates: { googleId?: string; email?: string; displayName?: string } = {};
      if (!existing.googleId) updates.googleId = identity.googleId;
      if (!existing.email && identity.email) updates.email = identity.email;
      if (!existing.displayName && identity.displayName) updates.displayName = identity.displayName;
      return Object.keys(updates).length ? this.users.findByIdAndUpdate(existing._id, { $set: updates }, { new: true, runValidators: true }) : existing;
    }
    return this.users.create(identity);
  }
  async findOrCreateAppleUser(identity: { appleId: string; email?: string; displayName: string }) {
    const existing = await this.users.findOne({ $or: [{ appleId: identity.appleId }, ...(identity.email ? [{ email: identity.email }] : [])] });
    if (existing) {
      const updates: { appleId?: string; email?: string; displayName?: string } = {};
      if (!existing.appleId) updates.appleId = identity.appleId;
      if (!existing.email && identity.email) updates.email = identity.email;
      if (!existing.displayName && identity.displayName) updates.displayName = identity.displayName;
      return Object.keys(updates).length ? this.users.findByIdAndUpdate(existing._id, { $set: updates }, { new: true, runValidators: true }) : existing;
    }
    return this.users.create(identity);
  }
  findUser(id: Types.ObjectId) { return this.users.findById(id); }
  updateDisplayName(id: Types.ObjectId, displayName: string) { return this.users.findByIdAndUpdate(id, { $set: { displayName } }, { new: true, runValidators: true }); }
}
