import { useEffect, useRef, type RefObject } from 'react';
import { attachGestures, type GestureHandlers } from '../canvas/gestures';

/** Fingergesten auf einem Element; die Handler dürfen bei jedem Rendern neu sein. `key` neu = Element neu anbinden. */
export function useGestures(ref: RefObject<HTMLElement | SVGElement | null>, handlers: GestureHandlers, key?: unknown) {
  const cur = useRef(handlers);
  useEffect(() => { cur.current = handlers; });
  useEffect(() => (ref.current ? attachGestures(ref.current, () => cur.current) : undefined), [ref, key]);
}
