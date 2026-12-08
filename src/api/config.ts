import { get } from './core';

export interface PublicConfig {
  nextcloudUrl: string;
  /** true, wenn auf dem Server LIVEKIT_URL gesetzt ist (neue Videokonferenz). */
  livekitEnabled?: boolean;
}

export function getPublicConfig(): Promise<PublicConfig> {
  return get<PublicConfig>('/config');
}
