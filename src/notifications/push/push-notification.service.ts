export const PUSH_NOTIFICATION_SERVICE = Symbol('PUSH_NOTIFICATION_SERVICE');
export type PushMessage = { title: string; body: string; data: { type: string; postId: string; notificationId: string; deepLink: string; matchedPostId?: string; latitude?: string; longitude?: string; matchedLatitude?: string; matchedLongitude?: string; matchScore?: string } };
export interface PushNotificationService { send(tokens: string[], message: PushMessage): Promise<{ invalidTokens: string[] }>; }
