import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { createBrowserRouter, Link, Navigate, Outlet, useLocation } from "react-router";
import { ApiRequestError } from "./api/client";
import { useLiveEvents } from "./api/liveEvents";
import { useMe } from "./api/queries";
import { BottomNav } from "./components/BottomNav";
import { UsageProvider } from "./components/gear/UsageHost";
import { OfflineLine } from "./components/OfflineLine";
import { loadErrorText } from "./components/SaveForm";
import { OpenSearch, SearchDialog } from "./components/SearchDialog";
import { SideNav } from "./components/SideNav";
import { Skeleton } from "./components/Skeleton";
import { useNavCollapsed } from "./components/sideNavState";
import { WhatsNew } from "./components/WhatsNew";
import { FeedbackDetailPage } from "./feedback/FeedbackDetail";
import { FeedbackRoot } from "./feedback/FeedbackRoot";
import { reportReachable } from "./offline/online";
import { Activity } from "./pages/Activity";
import { AddPlant } from "./pages/AddPlant";
import { Alerts } from "./pages/Alerts";
import { Batch } from "./pages/Batch";
import { BulkAdd } from "./pages/BulkAdd";
import { Costs } from "./pages/Costs";
import { Equipment } from "./pages/Equipment";
import { Gallery } from "./pages/Gallery";
import { Graduate } from "./pages/Graduate";
import { Guide } from "./pages/Guide";
import { GuideEdit } from "./pages/GuideEdit";
import { Guides } from "./pages/Guides";
import { History } from "./pages/History";
import { Login } from "./pages/Login";
import { More } from "./pages/More";
import { NewSystem } from "./pages/NewSystem";
import { Node } from "./pages/Node";
import { Packet } from "./pages/Packet";
import { Places } from "./pages/Places";
import { Plant } from "./pages/Plant";
import { Plants } from "./pages/Plants";
import { Product } from "./pages/Product";
import { Propagation } from "./pages/Propagation";
import { Recover } from "./pages/Recover";
import { Room } from "./pages/Room";
import { Safety } from "./pages/Safety";
import { Settings, SettingsNavInShell, SettingsSideNav, settingsSectionFor } from "./pages/Settings";
import { NewSpecies, SpeciesDetail } from "./pages/Species";
import { System } from "./pages/System";
import { Timelapse } from "./pages/Timelapse";
import { Today } from "./pages/Today";
import { Vessel } from "./pages/Vessel";
import { strings } from "./strings";
import { useWide } from "./useWide";

/** Logged-in layout. A 401 anywhere redirects to /login (see App.tsx). */
/** Tab roots don't slide; every page below them slides in from the right (UI design §5). */
const TAB_ROOTS = new Set([
  "/",
  "/plants",
  "/places",
  "/propagation",
  "/costs",
  "/settings",
  "/activity",
  "/safety",
  "/alerts",
  "/gallery",
  "/guides",
  "/more",
]);
const SETTINGS_TABS = new Set([
  "/settings/general",
  "/settings/notifications",
  "/settings/species",
  "/settings/assistants",
  "/settings/nodes",
  "/settings/devices",
  "/settings/data",
  "/settings/password",
  "/settings/money",
  "/settings/extras",
  "/settings/about",
  "/settings/developer",
]);

export function Shell() {
  const me = useMe();
  // Values, alerts and tasks arrive as they happen while logged in (M5a design §5).
  useLiveEvents(useQueryClient(), me.isSuccess);
  const { pathname } = useLocation();
  const wide = useWide();
  const collapsed = useNavCollapsed();
  // Switching top-level tabs (and Settings tabs on wide screens) renders instantly without remounting <main>.
  const slide = !TAB_ROOTS.has(pathname) && !(wide && SETTINGS_TABS.has(pathname));
  const [searching, setSearching] = useState(false);
  const openSearch = useCallback(() => setSearching(true), []);
  // Search only exists on wide screens; narrowing the window closes it for good.
  useEffect(() => {
    if (!wide) setSearching(false);
  }, [wide]);
  // Ctrl+K / ⌘K opens search on wide screens (UI design §11.8).
  useEffect(() => {
    if (!wide) return;
    const onKey = (e: KeyboardEvent) => {
      // Not over another dialog: two modals at once would let one Escape close both layers' work.
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !document.querySelector('[aria-modal="true"]')) {
        e.preventDefault();
        setSearching(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [wide]);
  const unreachable = me.isError && !(me.error instanceof ApiRequestError && me.error.status === 401);
  const inSettings = pathname === "/settings" || pathname.startsWith("/settings/");
  return (
    <OpenSearch.Provider value={wide ? openSearch : null}>
      <UsageProvider>
        <SettingsNavInShell.Provider value={wide && inSettings}>
          <div className={wide ? (collapsed ? "shell shell-wide nav-collapsed" : "shell shell-wide") : "shell"}>
            {wide && (inSettings ? <SettingsSideNav current={settingsSectionFor(pathname)} /> : <SideNav />)}
            <main
              key={slide ? pathname : "tab"}
              className={slide ? `content ${wide ? "page-fade" : "page-slide"}` : "content"}
            >
              {/* A cached answer counts: offline, the app shows what was last loaded (design: offline queue). */}
              {me.data !== undefined ? (
                <>
                  <OfflineLine />
                  <Outlet />
                </>
              ) : unreachable ? (
                <section className="page page-narrow stack">
                  <div className="kit-card card-section">
                    <p role="alert" className="form-error">
                      {loadErrorText(me.error)}
                    </p>
                    <button
                      type="button"
                      className="button-main"
                      onClick={() => {
                        // Try now: a paused (offline) refetch would never go out.
                        reportReachable();
                        void me.refetch();
                      }}
                      disabled={me.isFetching}
                    >
                      {strings.actions.tryAgain}
                    </button>
                  </div>
                </section>
              ) : (
                <Skeleton kind="page" />
              )}
            </main>
            {me.data !== undefined && <FeedbackRoot />}
            {!wide && <BottomNav />}
          </div>
          {me.data !== undefined && <WhatsNew />}
          {wide && me.data !== undefined && <SearchDialog open={searching} onClose={() => setSearching(false)} />}
        </SettingsNavInShell.Provider>
      </UsageProvider>
    </OpenSearch.Provider>
  );
}

function NotFound() {
  return (
    <section className="page page-narrow stack">
      <div className="kit-card card-section">
        <h1>{strings.pages.notFound}</h1>
        <Link to="/" className="button-main as-link">
          {strings.backHome}
        </Link>
      </div>
    </section>
  );
}

function RouteError() {
  return (
    <main className="login">
      <div className="login-card">
        <div className="login-head">
          <span className="login-mark" aria-hidden="true">
            <img src="/icons/favicon.svg" alt="" width={52} height={52} />
          </span>
          <h1 className="login-title">{strings.routeError.title}</h1>
          <p className="login-sub">{strings.routeError.sub}</p>
        </div>
        <button type="button" className="button-main" onClick={() => window.location.reload()}>
          {strings.actions.tryAgain}
        </button>
        <Link to="/" className="button-soft as-link">
          {strings.backHome}
        </Link>
      </div>
    </main>
  );
}

export const router = createBrowserRouter([
  { path: "/login", element: <Login />, errorElement: <RouteError /> },
  { path: "/recover", element: <Recover />, errorElement: <RouteError /> },
  {
    element: <Shell />,
    errorElement: <RouteError />,
    children: [
      { path: "/", element: <Today /> },
      { path: "/plants", element: <Plants /> },
      { path: "/plants/new", element: <AddPlant /> },
      { path: "/plants/import", element: <BulkAdd /> },
      { path: "/plants/:id", element: <Plant /> },
      { path: "/plants/:id/history", element: <History /> },
      { path: "/places", element: <Places /> },
      { path: "/places/:locationId", element: <Room /> },
      { path: "/systems/new", element: <NewSystem /> },
      { path: "/systems/:id", element: <System /> },
      { path: "/propagation", element: <Propagation /> },
      { path: "/vessels/:id", element: <Vessel /> },
      { path: "/packets/:id", element: <Packet /> },
      { path: "/batches/:id", element: <Batch /> },
      { path: "/batches/:id/graduate", element: <Graduate /> },
      { path: "/activity", element: <Activity /> },
      { path: "/alerts", element: <Alerts /> },
      { path: "/safety", element: <Safety /> },
      { path: "/settings", element: <Settings /> },
      { path: "/settings/general", element: <Settings section="general" /> },
      { path: "/settings/notifications", element: <Settings section="notifications" /> },
      { path: "/settings/species", element: <Settings section="species" /> },
      { path: "/settings/assistants", element: <Settings section="assistants" /> },
      { path: "/settings/data", element: <Settings section="data" /> },
      { path: "/settings/password", element: <Settings section="password" /> },
      { path: "/settings/nodes", element: <Settings section="nodes" /> },
      { path: "/settings/devices", element: <Settings section="devices" /> },
      { path: "/settings/developer", element: <Settings section="developer" /> },
      { path: "/nodes/:id", element: <Node /> },
      // The section was called Export before backups joined it (MI).
      { path: "/settings/export", element: <Navigate to="/settings/data" replace /> },
      { path: "/settings/extras", element: <Settings section="extras" /> },
      { path: "/settings/about", element: <Settings section="about" /> },
      { path: "/settings/changelog", element: <Settings section="about" page="changelog" /> },
      { path: "/settings/species/new", element: <NewSpecies /> },
      { path: "/settings/species/:id", element: <SpeciesDetail /> },
      { path: "/settings/developer/feedback", element: <Settings section="developer" page="feedback" /> },
      { path: "/settings/developer/style-guide", element: <Settings section="developer" page="style-guide" /> },
      { path: "/settings/developer/feedback/:id", element: <FeedbackDetailPage /> },
      { path: "/products/:id", element: <Product /> },
      { path: "/equipment/:id", element: <Equipment /> },
      { path: "/equipment/:id/timelapse", element: <Timelapse /> },
      { path: "/costs", element: <Costs /> },
      { path: "/settings/money", element: <Settings section="money" /> },
      { path: "/gallery", element: <Gallery /> },
      { path: "/guides", element: <Guides /> },
      { path: "/guides/new", element: <GuideEdit /> },
      { path: "/guides/:id", element: <Guide /> },
      { path: "/guides/:id/edit", element: <GuideEdit /> },
      { path: "/more", element: <More /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);
