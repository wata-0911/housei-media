import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import PlannerPage from './pages/PlannerPage';
import Footer from './components/Footer';
import Header from './components/Header';
import PageEdgeNavigation from './components/PageEdgeNavigation';
import ViewportBottomAd, { hasViewportBottomAd } from './components/ViewportBottomAd';
import { checkSameOriginEnvironment, openSameOriginAuthority, SAME_ORIGIN_AUTHORITY } from './planner/candidate2026/sameOriginAuthority';
import { catalog } from './planner/catalog/catalog';
import { embeddedPlannerDocumentFailure, embeddedPlannerParentOrigin, isEmbeddedPlannerBuild } from './planner/candidate2026/embeddedPlanner';
import { inspectEmbeddedWorkspace, PlannerEntryFailure, type PlannerEntryDecision, type PlannerEntryReason } from './planner/candidate2026/plannerEntryDiagnostics';
import PlannerEntryHold from './components/planner/common/PlannerEntryHold';

const plannerEnabled = import.meta.env.VITE_PLANNER_2026_URL === '/planner';
const isPlannerPath = () => ['/planner', '/planner/'].includes(window.location.pathname);

function isIsolatedPlannerDocument() {
  const { hostname, protocol } = window.location;
  return isPlannerPath() && window.isSecureContext && window.top === window.self
    && (protocol === 'http:' || protocol === 'https:')
    && ['127.0.0.1', '[::1]', 'localhost'].includes(hostname);
}

function localEditFailure(): PlannerEntryReason | null {
  // The build flag enables synthetic loopback editing only. There is no
  // trusted production session/entitlement binding in this candidate.
  if (!plannerEnabled) return 'PLANNER_DISABLED';
  const documentFailure = isEmbeddedPlannerBuild ? embeddedPlannerDocumentFailure()
    : isIsolatedPlannerDocument() ? null : 'DOCUMENT_UNEXPECTED';
  if (documentFailure !== null) return documentFailure;
  return import.meta.env.VITE_PLANNER_2026_ISOLATED_EDIT === '1' ? null : 'PLANNER_EDIT_OFF';
}

function hasLocalEditAccess() {
  return localEditFailure() === null;
}

const checkEnvironment = () => checkSameOriginEnvironment(
  isEmbeddedPlannerBuild ? () => {
    const reason = embeddedPlannerDocumentFailure();
    if (reason !== null) throw new PlannerEntryFailure(reason);
    return true;
  } : undefined,
);

async function workspaceAccess(): Promise<PlannerEntryDecision> {
  if (!isEmbeddedPlannerBuild) {
    return plannerEnabled && isIsolatedPlannerDocument()
      ? { canOpen: true } : { canOpen: false, reason: 'DOCUMENT_UNEXPECTED' };
  }
  return inspectEmbeddedWorkspace({
    documentFailure: localEditFailure,
    locksAvailable: () => !!navigator.locks,
    checkEnvironment,
  });
}

export function PlannerWorkspace() {
  const [authority] = useState(() => openSameOriginAuthority({
    store: {
      getItem: key => window.localStorage.getItem(key),
      setItem: (key, value) => {
        if (!hasLocalEditAccess() || key !== SAME_ORIGIN_AUTHORITY) {
          throw new Error('この文書には編集資格がありません。');
        }
        window.localStorage.setItem(key, value);
      },
    },
    catalog,
    locks: navigator.locks,
    isAdmitted: hasLocalEditAccess,
    checkEnvironment,
  }));

  return <>
    {!hasLocalEditAccess() && <p role="status" className="bg-amber-50 px-4 py-3 text-sm text-amber-950">閲覧・書き出しのみ利用できます。この環境では編集・復元を開始できません。</p>}
    <PlannerPage authority={authority} />
  </>;
}

function StandalonePlannerLayout({ children, canOpen }: { children: ReactNode; canOpen: boolean }) {
  const [adInset, setAdInset] = useState(0);
  return <>
    <div className="flex min-h-screen flex-col bg-gray-50" style={{ paddingBottom: adInset }}>
      <Header reloadDocument />
      <main className="flex-grow">
        {children}
      </main>
      <Footer reloadDocument />
    </div>
    {canOpen && <PageEdgeNavigation plannerPath={window.location.pathname} bottomInset={adInset} />}
    {hasViewportBottomAd && <ViewportBottomAd onInsetChange={setAdInset} />}
  </>;
}

const root = document.getElementById('root');
if (!root) throw new Error('Root element not found');

const appRoot = createRoot(root);
const parentOrigin = embeddedPlannerParentOrigin();
void workspaceAccess().then(access => {
  const canOpen = access.canOpen;
  const workspace = access.canOpen
    ? <PlannerWorkspace />
    : plannerEnabled && (isEmbeddedPlannerBuild || isPlannerPath())
      ? <PlannerEntryHold reason={access.reason} />
      : <p className="p-4" role="status">このページでは履修プランナーを利用できません。</p>;
  appRoot.render(
    <BrowserRouter>
      {isEmbeddedPlannerBuild
        ? <>
          <main>{workspace}</main>
          {canOpen && <PageEdgeNavigation plannerPath={window.location.pathname} />}
          {parentOrigin && <Footer parentOrigin={parentOrigin} />}
        </>
        : <StandalonePlannerLayout canOpen={canOpen}>{workspace}</StandalonePlannerLayout>}
    </BrowserRouter>,
  );
});
