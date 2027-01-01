import { useEffect } from 'react';
import { useUI } from './state/ui';
import { StartScreen } from './ui/StartScreen';
import { TopBar } from './ui/TopBar';
import { Sidebar } from './ui/Sidebar';
import { CanvasPane } from './ui/CanvasPane';
import { Inspector } from './ui/Inspector';
import { Planner } from './ui/Planner';
import { HubDialog } from './ui/HubDialog';
import { SftImportDialog } from './ui/SftImportDialog';
import { TrainLinkDialog } from './ui/TrainLinkDialog';
import { Overview } from './ui/Overview';
import { GlobalPlan } from './ui/GlobalPlan';
import { RailPlan } from './ui/RailPlan';
import { CompactView } from './ui/CompactView';
import { Recipes } from './ui/Recipes';
import { WorldPanel } from './ui/WorldPanel';
import { openWorldUI } from './ui/worldActions';
import { supabase } from './sync/supabase';
import { MobileChrome, MobileTop } from './ui/MobileShell';
import { useMobile, useVisibleHeight } from './ui/useMobile';
import { PasswordDialog } from './ui/PasswordDialog';
import { LegalView, useLegalPage } from './ui/Legal';

export default function App() {
  const world = useUI((s) => s.world);
  const view = useUI((s) => s.view);
  const plannerOpen = useUI((s) => s.plannerOpen);
  const hubOpen = useUI((s) => s.hubOpen);
  const passwordOpen = useUI((s) => s.passwordOpen);
  const sftOpen = useUI((s) => s.sftOpen);
  const trainLink = useUI((s) => s.trainLink);
  const planMode = useUI((s) => s.planMode);
  const legal = useLegalPage();
  const mobile = useMobile();
  useVisibleHeight(mobile);

  useEffect(() => {
    // Zuletzt geöffnete Welt wieder öffnen
    const raw = localStorage.getItem('sp.last');
    if (!raw) return;
    const last = JSON.parse(raw);
    if (last.kind === 'local') openWorldUI(last);
    else if (supabase) supabase.auth.getSession().then(({ data }) => { if (data.session) openWorldUI(last, data.session.user.id); });
  }, []);

  if (legal) return <LegalView page={legal} />;
  if (!world) return <><StartScreen />{passwordOpen && <PasswordDialog />}</>;
  return (
    <div className="app">
      {mobile ? <MobileTop /> : <TopBar />}
      <div className="main">
        {view === 'plan' && !mobile && <Sidebar />}
        <div className="center" style={{ display: view === 'plan' && planMode === 'detail' ? 'flex' : 'none' }}><CanvasPane /></div>
        {view === 'plan' && planMode === 'compact' && <div className="center"><CompactView /></div>}
        {view === 'plan' && !mobile && <Inspector />}
        {view === 'global' && <GlobalPlan />}
        {view === 'rail' && <RailPlan />}
        {view === 'overview' && <div className="page"><Overview /></div>}
        {view === 'recipes' && <div className="page"><Recipes /></div>}
        {view === 'world' && <div className="page"><WorldPanel /></div>}
      </div>
      {mobile && <MobileChrome />}
      {plannerOpen && <Planner />}
      {hubOpen && <HubDialog />}
      {sftOpen && <SftImportDialog />}
      {trainLink && <TrainLinkDialog />}
      {passwordOpen && <PasswordDialog />}
    </div>
  );
}
