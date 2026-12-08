/** Phone/social contracts. Native Nakama relationships, groups and channels remain the records of truth. */
export interface SocialPreferences { messages: 'everyone' | 'friends'; friendRequests: 'everyone' | 'nobody' }
export const DEFAULT_SOCIAL_PREFERENCES: SocialPreferences = { messages: 'friends', friendRequests: 'everyone' };
export const SOCIAL_MESSAGE_LIMIT = 500;
export const SOCIAL_GROUP_LIMIT = 8;
export interface SocialLocation { zone: string; matchId: string }
export interface SocialPerson { id: string; username: string; name: string; state?: number; location?: SocialLocation }
export interface SocialConversation {
  channelId: string; type: 2 | 3; target: string; title: string; lastAt: number; preview: string;
  unread: boolean; members: SocialPerson[]; role?: number; unavailable?: string;
}
export interface SocialMessage { id: string; senderId: string; name: string; text: string; createdAt: number }
export interface SocialState { preferences: SocialPreferences; people: SocialPerson[]; conversations: SocialConversation[] }
