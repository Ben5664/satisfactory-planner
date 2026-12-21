import { isPowerItem } from '../game/power';

/** Transparentes Spiel-Symbol eines Items oder Gebäudes (public/icons, aus SatisfactoryTools); Strom hat keins */
export const iconUrl = (id?: string): string | undefined => (id && !isPowerItem(id) ? `${import.meta.env.BASE_URL}icons/${id}.webp` : undefined);
