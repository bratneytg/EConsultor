import { Navigate, Route, Routes } from 'react-router-dom';
import { Shell } from './components/Shell';
import { useAuth } from './lib/auth';
import { lazy, Suspense } from 'react';
import { importWithRetry } from './lib/recover';
import { Auth } from './pages/Auth';
import { HomePro } from './pages/Home';
import { HomeSimple } from './pages/HomeSimple';
import { Transactions } from './pages/Transactions';

const Advice = lazy(() => importWithRetry(() => import('./pages/Advice')).then((m) => ({ default: m.Advice })));
const Ian = lazy(() => importWithRetry(() => import('./pages/Ian')).then((m) => ({ default: m.Ian })));
const Market = lazy(() => importWithRetry(() => import('./pages/Market')).then((m) => ({ default: m.Market })));
const Help = lazy(() => importWithRetry(() => import('./pages/Help')).then((m) => ({ default: m.Help })));
const Premium = lazy(() => importWithRetry(() => import('./pages/Premium')).then((m) => ({ default: m.Premium })));
const Settings = lazy(() => importWithRetry(() => import('./pages/Settings')).then((m) => ({ default: m.Settings })));
const fallback = <div className="loading-screen" style={{ minHeight: 240 }}><div className="pulse-dot" /></div>;

function HomeRoute() {
  const { user } = useAuth();
  return user?.uiMode === 'pro' ? <HomePro /> : <HomeSimple />;
}

export function App() {
  const { user, ready } = useAuth();
  if (!ready) return <div className="loading-screen" aria-busy="true"><div className="pulse-dot" /></div>;
  if (!user) return <Auth />;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<HomeRoute />} />
        <Route path="movimientos" element={<Transactions />} />
        <Route path="consejos" element={<Suspense fallback={fallback}><Advice /></Suspense>} />
        <Route path="ian" element={<Suspense fallback={fallback}><Ian /></Suspense>} />
        <Route path="mercado" element={<Suspense fallback={fallback}><Market /></Suspense>} />
        <Route path="premium" element={<Suspense fallback={fallback}><Premium /></Suspense>} />
        <Route path="ayuda" element={<Suspense fallback={fallback}><Help /></Suspense>} />
        <Route path="ajustes" element={<Suspense fallback={fallback}><Settings /></Suspense>} />
        <Route path="ajustes/:section" element={<Suspense fallback={fallback}><Settings /></Suspense>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
