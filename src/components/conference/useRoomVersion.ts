import { useEffect, useState } from 'react';
import { RoomEvent, type Room } from 'livekit-client';

/**
 * Loest bei jeder fuer die Anzeige relevanten Raum-Aenderung ein Re-Render aus.
 * Die Komponenten lesen den Zustand dann direkt aus dem Room-Objekt — das ist
 * einfacher und robuster, als jede Aenderung einzeln in React-State zu spiegeln.
 */
const EVENTS: RoomEvent[] = [
  RoomEvent.ParticipantConnected,
  RoomEvent.ParticipantDisconnected,
  RoomEvent.ParticipantNameChanged,
  RoomEvent.ParticipantAttributesChanged,
  RoomEvent.TrackPublished,
  RoomEvent.TrackUnpublished,
  RoomEvent.TrackSubscribed,
  RoomEvent.TrackUnsubscribed,
  RoomEvent.TrackMuted,
  RoomEvent.TrackUnmuted,
  RoomEvent.LocalTrackPublished,
  RoomEvent.LocalTrackUnpublished,
  RoomEvent.ActiveSpeakersChanged,
  RoomEvent.ConnectionStateChanged,
  RoomEvent.AudioPlaybackStatusChanged,
  RoomEvent.ActiveDeviceChanged,
];

export function useRoomVersion(room: Room): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    for (const event of EVENTS) room.on(event, bump);
    return () => {
      for (const event of EVENTS) room.off(event, bump);
    };
  }, [room]);
  return version;
}
