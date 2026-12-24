import { createRoot } from 'react-dom/client';
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './index.css';
import './mobile.css';
import App from './App';
import { doc } from './model/doc';
import { solvePlan } from './game/solver';
import { buildFromPlan } from './game/layout';
import { portPos, ports } from './game/geometry';
import { factoryResult } from './game/calc';
import { useUI } from './state/ui';

// Für Tests und Fehlersuche in der Browser-Konsole
import { canvasRef } from './ui/CanvasPane';
(window as unknown as Record<string, unknown>).__sp = { doc, solvePlan, buildFromPlan, canvasRef, portPos, ports, factoryResult, useUI };

createRoot(document.getElementById('root')!).render(<App />);
