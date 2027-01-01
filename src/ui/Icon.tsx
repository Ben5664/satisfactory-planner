/** Schlichte Linien-Symbole für Bedienelemente (statt Emojis); Spielinhalte nutzen die Spiel-Icons */
const P: Record<string, string> = {
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  play: 'M7 5v14l11-7z',
  pause: 'M8 5v14M16 5v14',
  stop: 'M6 6h12v12H6z',
  forward: 'M5 6l7 6-7 6zM13 6l7 6-7 6z',
  flip: 'M4 9h15l-4-4M20 15H5l4 4',
  restart: 'M5 12a7 7 0 1 0 2.2-5.1M5 4v4h4',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  plus: 'M12 5v14M5 12h14',
  import: 'M12 4v11M7 10l5 5 5-5M4 20h16',
  export: 'M12 16V5M7 9l5-5 5 5M4 20h16',
  bolt: 'M13 3 5 14h6l-1 7 8-11h-6z',
  lock: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3',
  alert: 'M12 4 2.5 20h19zM12 10v4M12 17v.5',
  check: 'M5 12l5 5 9-10',
  chevR: 'M9 6l6 6-6 6',
  chevD: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12M18 6 6 18',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z',
  flow: 'M3 5h6v5H3zM15 14h6v5h-6zM9 7.5h3v9h3',
  warehouse: 'M3 10l9-6 9 6v10H3zM7 20v-6h10v6M7 17h10',
  mail: 'M3 6h18v12H3zM3 6l9 7 9-7',
  layers: 'M12 3 3 8l9 5 9-5zM3 13l9 5 9-5',
  target: 'M12 3v3M12 18v3M3 12h3M18 12h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  focus: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3',
  more: 'M12 5v.01M12 12v.01M12 19v.01',
  select: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 12h8M12 8v8',
  sliders: 'M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4',
  world: 'M3 5h7v6H3zM14 13h7v6h-7zM10 8h4a3 3 0 0 1 3 3v2',
  clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 8v4l3 2',
  chart: 'M4 20V10M10 20V4M16 20v-7M21 20H3',
  unlock: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 5.8-1',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5a6.5 6.5 0 0 1 3.5 5.5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  hand: 'M9 11V5a1.5 1.5 0 0 1 3 0v5V4a1.5 1.5 0 0 1 3 0v7l3-1.5a1.6 1.6 0 0 1 1.7 2.7L15 19a4 4 0 0 1-3 1.5h-1A5 5 0 0 1 6 15.5V9.5a1.5 1.5 0 0 1 3 0z',
  track: 'M8 3 5 21M16 3l3 18M7.4 7h9.2M6.7 11h10.6M6 15h12M5.4 19h13.2',
  sigBlock: 'M12 3a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 12v9M8.5 21h7',
  sigPath: 'M12 2.5l5 5-5 5-5-5zM12 12.5V21M8.5 21h7',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 15V9a3 3 0 0 1 3-3h7M18 9v6a3 3 0 0 1-3 3H8',
};
export type IconName = keyof typeof P;

export function Icon({ name, size = 15, className }: { name: string; size?: number; className?: string }) {
  return (
    <svg className={'ico-svg' + (className ? ' ' + className : '')} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={P[name] || ''} />
    </svg>
  );
}

/** Zeichen der App: Sechseck wie ein Bauteil, darin Linien wie ein Bauplan */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 1.5 21.5 7v10L12 22.5 2.5 17V7z" fill="var(--accent)" />
      <path d="M7.5 9h9M7.5 12h6M7.5 15h9" stroke="#0a0b0d" strokeWidth="2" strokeLinecap="square" />
    </svg>
  );
}
