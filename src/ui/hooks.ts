import { useSyncExternalStore } from 'react';
import { doc } from '../model/doc';

/** Rendert neu, wenn sich das Dokument ändert (gedrosselt auf einen Frame). */
export function useDocRev() {
  return useSyncExternalStore((cb) => doc.subscribe(cb), () => doc.rev);
}
