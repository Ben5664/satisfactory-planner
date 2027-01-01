import { create } from 'zustand';

/**
 * Rückfragen und kurze Eingaben als eigenes Fenster (ui/AskDialog.tsx). Nicht confirm()/prompt() des Browsers benutzen:
 * Manche Browser, vor allem am Handy, unterdrücken sie, ohne etwas anzuzeigen. Dann reagiert der Knopf scheinbar nicht.
 */
export interface Ask {
  text: string;
  /** Beschriftung des Knopfs, der zustimmt */
  yes: string;
  danger?: boolean;
  /** Vorbelegung des Eingabefelds; ohne Wert eine reine Rückfrage */
  value?: string;
  /** null = abgebrochen */
  done(v: string | null): void;
}
export const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));

const open = (a: Omit<Ask, 'done'>) => new Promise<string | null>((resolve) => {
  useAsk.getState().ask?.done(null);
  const ask: Ask = { ...a, done: (v) => { if (useAsk.getState().ask === ask) useAsk.setState({ ask: null }); resolve(v); } };
  useAsk.setState({ ask });
});

/** Rückfrage vor einem Schritt; `yes` benennt ihn („Löschen“) */
export const askConfirm = async (text: string, yes: string, danger = true) => (await open({ text, yes, danger })) !== null;
/** Kurzen Text erfragen; null, wenn abgebrochen oder leer */
export const askText = async (text: string, yes: string, value = '') => (await open({ text, yes, value }))?.trim() || null;
