import { createBrowserRouter, Link, Outlet } from "react-router";
import { ApiRequestError } from "./api/client";
import { useMe } from "./api/queries";
import { BottomNav } from "./components/BottomNav";
import { errorText } from "./components/SaveForm";
import { Login } from "./pages/Login";
import { NewSystem } from "./pages/NewSystem";
import { Places } from "./pages/Places";
import { Room } from "./pages/Room";
import { Placeholder } from "./pages/Placeholder";
import { Settings } from "./pages/Settings";
import { NewSpecies, SpeciesDetail, SpeciesList } from "./pages/Species";
import { System } from "./pages/System";
import { strings } from "./strings";

/** Logged-in layout. A 401 anywhere redirects to /login (see App.tsx). */
export function Shell() {
  const me = useMe();
  const unreachable = me.isError && !(me.error instanceof ApiRequestError && me.error.status === 401);
  return (
    <div className="shell">
      <main className="content">
        {me.isSuccess ? (
          <Outlet />
        ) : unreachable ? (
          <section className="page">
            <p role="alert">{errorText(me.error)}</p>
            <button type="button" onClick={() => void me.refetch()} disabled={me.isFetching}>
              {strings.actions.tryAgain}
            </button>
          </section>
        ) : (
          <p className="page muted">{strings.loading}</p>
        )}
      </main>
      <BottomNav />
    </div>
  );
}

function NotFound() {
  return (
    <section className="page">
      <h1>{strings.pages.notFound}</h1>
      <Link to="/">{strings.backHome}</Link>
    </section>
  );
}

export const router = createBrowserRouter([
  { path: "/login", element: <Login /> },
  {
    element: <Shell />,
    children: [
      { path: "/", element: <Placeholder title={strings.pages.today} /> },
      { path: "/plants", element: <Placeholder title={strings.pages.plants} /> },
      { path: "/places", element: <Places /> },
      { path: "/places/:locationId", element: <Room /> },
      { path: "/systems/new", element: <NewSystem /> },
      { path: "/systems/:id", element: <System /> },
      { path: "/propagation", element: <Placeholder title={strings.pages.propagation} /> },
      { path: "/settings", element: <Settings /> },
      { path: "/settings/species", element: <SpeciesList /> },
      { path: "/settings/species/new", element: <NewSpecies /> },
      { path: "/settings/species/:id", element: <SpeciesDetail /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);
