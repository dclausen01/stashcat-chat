import { Track, type Participant, type Room, type TrackPublication } from 'livekit-client';

export function participantName(p: Participant): string {
  return p.name || p.identity || 'Unbekannt';
}

export interface TileItem {
  key: string;
  participant: Participant;
  source: 'camera' | 'screen';
  publication?: TrackPublication;
}

/** Kacheln eines Raums: eine Kamera-Kachel pro Person, dazu jede Bildschirmfreigabe. */
export function collectTiles(room: Room): { cameras: TileItem[]; screens: TileItem[] } {
  const participants: Participant[] = [room.localParticipant, ...room.remoteParticipants.values()];
  const cameras: TileItem[] = [];
  const screens: TileItem[] = [];
  for (const p of participants) {
    cameras.push({
      key: `${p.identity}:camera`,
      participant: p,
      source: 'camera',
      publication: p.getTrackPublication(Track.Source.Camera),
    });
    const screen = p.getTrackPublication(Track.Source.ScreenShare);
    if (screen && !screen.isMuted) {
      screens.push({ key: `${p.identity}:screen`, participant: p, source: 'screen', publication: screen });
    }
  }
  // Fremde Bildschirme zuerst — den eigenen gross zu zeigen hilft selten.
  screens.sort((a, b) => Number(a.participant.isLocal) - Number(b.participant.isLocal));
  return { cameras, screens };
}
