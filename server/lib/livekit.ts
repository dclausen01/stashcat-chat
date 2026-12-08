import crypto from 'node:crypto';

/**
 * LiveKit-Konferenzserver (neue schul.cloud-Videokonferenz, Marktplatz-Modul "rooms").
 *
 * Die Adresse des Konferenzservers liefert die Stashcat-API erst beim Beitreten
 * (`room_url`). Der Browser darf sich aber nur zu Origins verbinden, die in der
 * CSP unter `connect-src` stehen, und die CSP steht schon beim Laden der Seite
 * fest. Deshalb wird die Adresse per Umgebungsvariable vorgegeben:
 *
 *   LIVEKIT_URL=wss://poa.meet.stashcat.com[,wss://weitere.example.com]
 *
 * (poa.meet.stashcat.com ist der Server, den schul.cloud derzeit vergibt.)
 *
 * Pro Eintrag werden `wss://` und `https://` freigegeben (LiveKit nutzt neben
 * dem WebSocket auch HTTP-Aufrufe zur Verbindungspruefung). Host-Wildcards wie
 * `wss://*.example.com` sind erlaubt, wie in CSP ueblich.
 */

/** Liefert die CSP-Quellen fuer `connect-src`. Leer, wenn LIVEKIT_URL fehlt. */
export const livekitCspSources: string[] = (() => {
  const sources = new Set<string>();
  for (const entry of (process.env.LIVEKIT_URL || '').split(',')) {
    const value = entry.trim();
    if (!value) continue;
    const match = /^(wss|https|ws|http):\/\/([^/\s]+)\/?.*$/i.exec(value);
    if (!match) {
      console.warn(`[CSP] Ungueltige LIVEKIT_URL ignoriert: ${value}`);
      continue;
    }
    const host = match[2].toLowerCase();
    const secure = /^(wss|https)$/i.test(match[1]);
    sources.add(`${secure ? 'wss' : 'ws'}://${host}`);
    sources.add(`${secure ? 'https' : 'http'}://${host}`);
  }
  return [...sources];
})();

if (livekitCspSources.length > 0) {
  console.log(`[CSP] Konferenzserver freigegeben: ${livekitCspSources.join(', ')}`);
}

/** Prueft, ob die CSP eine Verbindung zu dieser room_url erlaubt. */
export function isLivekitUrlAllowed(roomUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(roomUrl);
  } catch {
    return false;
  }
  const scheme = url.protocol.replace(':', '');
  const host = url.host.toLowerCase();
  return livekitCspSources.some((source) => {
    const [srcScheme, srcHost] = source.split('://');
    if (srcScheme !== scheme) return false;
    if (srcHost.startsWith('*.')) {
      const suffix = srcHost.slice(1); // ".example.com"
      return host.endsWith(suffix) && host.length > suffix.length;
    }
    return srcHost === host;
  });
}

/**
 * AES-CBC-Variante passend zur Laenge des Chat-Schluessels. Stashcat-Chat-Schluessel
 * sind 32 Byte (AES-256); WebCrypto im offiziellen Client akzeptiert aber jede
 * gueltige AES-Laenge, also hier ebenso.
 */
function cbcAlgorithm(chatKey: Buffer): string {
  switch (chatKey.length) {
    case 16: return 'aes-128-cbc';
    case 24: return 'aes-192-cbc';
    case 32: return 'aes-256-cbc';
    default: throw new Error(`Ungueltige Laenge des Chat-Schluessels: ${chatKey.length} Byte`);
  }
}

/** Laenge des LiveKit-Raumschluessels wie im offiziellen Client (LIVE_KIT_ACCESS_KEY_LENGTH_BY). */
const LIVEKIT_KEY_BYTES = 32;

/**
 * Erzeugt einen neuen Raumschluessel und verschluesselt ihn mit dem Chat-Schluessel.
 *
 * Nachgebaut nach `EncryptionService.createLiveKitEncryption` im schul.cloud-Webclient:
 * 32 Zufallsbytes, AES-256-CBC mit dem Chat-Schluessel und zufaelligem 16-Byte-IV
 * (PKCS#7-Padding wie WebCrypto; bei kuerzeren Chat-Schluesseln
 * die passende AES-Variante). Der Schluessel, den LiveKit bekommt, ist die
 * Base64-Darstellung der Rohbytes — LiveKits `ExternalE2EEKeyProvider.setKey()`
 * leitet daraus per PBKDF2 den eigentlichen Medienschluessel ab. Nur wenn das
 * exakt so passiert, koennen BBZ-Chat- und schul.cloud-Nutzer im selben Raum
 * gegenseitig entschluesseln.
 */
export function createLivekitKey(chatKey: Buffer): { key: string; encryptedKey: string; iv: string } {
  const raw = crypto.randomBytes(LIVEKIT_KEY_BYTES);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(cbcAlgorithm(chatKey), chatKey, iv);
  const encrypted = Buffer.concat([cipher.update(raw), cipher.final()]);
  return {
    key: raw.toString('base64'),
    encryptedKey: encrypted.toString('base64'),
    iv: iv.toString('base64'),
  };
}

/** Gegenstueck zu `EncryptionService.decryptLiveKitKey`: liefert den Base64-Raumschluessel. */
export function decryptLivekitKey(chatKey: Buffer, encryptedKeyB64: string, ivB64: string): string {
  const decipher = crypto.createDecipheriv(cbcAlgorithm(chatKey), chatKey, Buffer.from(ivB64, 'base64'));
  const raw = Buffer.concat([decipher.update(Buffer.from(encryptedKeyB64, 'base64')), decipher.final()]);
  return raw.toString('base64');
}
