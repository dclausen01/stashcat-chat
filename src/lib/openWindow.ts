/**
 * Öffnet eine URL in einem neuen Tab/Fenster und meldet, ob sich wirklich
 * etwas geöffnet hat.
 *
 * Warum nicht einfach `window.open(url, '_blank', 'noopener,noreferrer')`?
 * Mit `noopener` (oder `noreferrer`) liefert window.open laut HTML-Spec
 * IMMER null, auch wenn das Fenster aufgeht. Ein Popup-Blocker lässt sich so
 * nicht erkennen. Deshalb wird ohne `noopener` geöffnet und die Verbindung
 * direkt danach per `opener = null` gekappt. Das schützt genauso vor
 * Reverse-Tabnabbing, weil die Zielseite zu diesem Zeitpunkt noch nicht läuft.
 *
 * Liefert window.open trotzdem null, gibt es zwei Möglichkeiten:
 *  - Der Popup-Blocker hat verworfen (Browser, keine User-Geste mehr).
 *  - Die einbettende App hat das Fenster selbst geöffnet und den Aufruf
 *    abgelehnt. So arbeitet die BBZ Cloud 2 (Electron): Sie öffnet jeden Link
 *    per `setWindowOpenHandler` in einem eigenen App-Fenster und antwortet
 *    der Seite mit "deny", also null.
 * Unterscheiden lassen sich die beiden Fälle nur am Fokus: Ein neues Fenster
 * nimmt der Seite den Fokus (`blur`), ein neuer Tab versteckt sie
 * (`visibilitychange`). Hatte die Seite vorher keinen Fokus, ist das nicht
 * feststellbar, und es wird `false` gemeldet.
 */
export function openInNewWindow(url: string, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const hadFocus = document.hasFocus() && !document.hidden;
    let settled = false;

    // `blur` feuert auch, wenn der Fokus nur in ein eingebettetes iframe
    // wandert. Dann gilt `document.hasFocus()` weiter als true. Deshalb wird
    // im Handler nachgeprüft, statt jedes blur als "geöffnet" zu werten.
    const onLeave = () => {
      if (document.hidden || !document.hasFocus()) finish(true);
    };
    const finish = (opened: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('blur', onLeave);
      document.removeEventListener('visibilitychange', onLeave);
      resolve(opened);
    };

    // Listener vor window.open anmelden, falls ein Browser den Fokuswechsel
    // noch während des Aufrufs meldet.
    window.addEventListener('blur', onLeave);
    document.addEventListener('visibilitychange', onLeave);

    let win: Window | null = null;
    try {
      win = window.open(url, '_blank');
    } catch {
      win = null;
    }
    if (win && !win.closed) {
      try {
        win.opener = null;
      } catch {
        // Manche Umgebungen erlauben das Setzen nicht; das Fenster ist trotzdem offen.
      }
      finish(true);
      return;
    }
    if (!hadFocus) {
      finish(false);
      return;
    }
    // Läuft ins Leere, falls vorher schon ein Fokuswechsel gemeldet wurde.
    setTimeout(() => finish(false), timeoutMs);
  });
}
