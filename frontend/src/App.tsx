import { useCallback, useEffect, useState } from 'react';
import Landing from './ui/Landing';
import Studio from './ui/Studio';
import Autopilot from './ui/Autopilot';
import AuditModal from './ui/AuditModal';
import { ensureStudioFonts } from './lib/renderer';

type Route = 'landing' | 'studio' | 'autopilot';

function readRoute(): Route {
  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  if (hash.startsWith('studio')) return 'studio';
  if (hash.startsWith('autopilot')) return 'autopilot';
  return 'landing';
}

export default function App() {
  const [route, setRoute] = useState<Route>(() => readRoute());
  const [auditOpen, setAuditOpen] = useState(false);

  useEffect(() => {
    const onChange = () => { setRoute(readRoute()); window.scrollTo({ top: 0, behavior: 'auto' }); };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  useEffect(() => { void ensureStudioFonts(); }, []);

  useEffect(() => {
    if (!auditOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setAuditOpen(false); };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = previous; };
  }, [auditOpen]);

  const openStudio = useCallback(() => { window.location.hash = '#/studio'; }, []);
  const openAutopilot = useCallback(() => { window.location.hash = '#/autopilot'; }, []);
  const openAudit = useCallback(() => setAuditOpen(true), []);

  return (
    <>
      {route === 'studio'
        ? <Studio onHome={() => { window.location.hash = '#/'; }} onAudit={openAudit} />
        : route === 'autopilot'
          ? <Autopilot onHome={() => { window.location.hash = '#/'; }} onAudit={openAudit} />
          : <Landing onOpenStudio={openStudio} onOpenAutopilot={openAutopilot} onAudit={openAudit} />}
      {auditOpen && <AuditModal onClose={() => setAuditOpen(false)} onOpenStudio={() => { setAuditOpen(false); openStudio(); }} />}
    </>
  );
}
