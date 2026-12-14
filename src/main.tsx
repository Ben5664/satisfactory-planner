import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { doc } from './model/doc';
import { solvePlan } from './game/solver';
import { buildFromPlan } from './game/layout';

// Für Tests und Fehlersuche in der Browser-Konsole
import { canvasRef } from './ui/CanvasPane';
(window as unknown as Record<string, unknown>).__sp = { doc, solvePlan, buildFromPlan, canvasRef };

createRoot(document.getElementById('root')!).render(<App />);
