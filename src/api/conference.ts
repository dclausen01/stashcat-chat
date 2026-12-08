/**
 * Neue schul.cloud-Videokonferenz (LiveKit, Marktplatz-Modul "rooms").
 * Server-Seite: server/routes/conference.ts
 */

import { get, post } from './core';

export type ConferenceChatType = 'channel' | 'conversation';

export interface ConferenceRoomInfo {
  id: string;
  encrypted: boolean;
  createdAt: number | null;
}

export interface ConferenceParticipantInfo {
  userId: string;
  name: string;
  image: string | null;
}

export interface ConferenceStatus {
  room: ConferenceRoomInfo | null;
  participants: ConferenceParticipantInfo[];
}

export interface ConferenceJoinInfo {
  /** LiveKit-Server (wss://…) */
  url: string;
  /** false: Die CSP erlaubt diese Adresse nicht (LIVEKIT_URL auf dem Server). */
  urlAllowed: boolean;
  token: string;
  /** Raumschluessel fuer Ende-zu-Ende-Verschluesselung, null bei offenem Raum. */
  e2eeKey: string | null;
  expiresAt: number | null;
  room: ConferenceRoomInfo;
}

export function getConferenceStatus(chatType: ConferenceChatType, chatId: string): Promise<ConferenceStatus> {
  return get<ConferenceStatus>(`/conference/${chatType}/${encodeURIComponent(chatId)}`);
}

export function joinConference(chatType: ConferenceChatType, chatId: string): Promise<ConferenceJoinInfo> {
  return post<ConferenceJoinInfo>(`/conference/${chatType}/${encodeURIComponent(chatId)}/join`);
}

export function inviteToConference(roomId: string, userIds: string[]): Promise<{ inviteUrl: string | null }> {
  return post<{ inviteUrl: string | null }>(`/conference/rooms/${encodeURIComponent(roomId)}/invite`, { userIds });
}

export function getConferenceInviteLink(roomId: string): Promise<{ inviteUrl: string }> {
  return post<{ inviteUrl: string }>(`/conference/rooms/${encodeURIComponent(roomId)}/link`);
}
