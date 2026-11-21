import { createBrowserRouter, Link, Outlet } from "react-router";
import { useMe } from "./api/queries";
import { BottomNav } from "./components/BottomNav";
import { Login } from "./pages/Login";
import { Placeholder } from "./pages/Placeholder";
import { Settings } from "./pages/Settings";
import { strings } from "./strings";

/** Logged-in layout. A 401 anywhere redirects to /login (see App.tsx). */
function Shell() {
  const me = useMe();
  return (
    <div className="shell">
      <main className="content">{me.isSuccess ? <Outlet /> : <p className="page muted">{strings.loading}</p>}</main>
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
      { path: "/places", element: <Placeholder title={strings.pages.places} /> },
      { path: "/places/:locationId", element: <Placeholder title={strings.pages.places} /> },
      { path: "/systems/new", element: <Placeholder title={strings.pages.places} /> },
      { path: "/systems/:id", element: <Placeholder title={strings.pages.places} /> },
      { path: "/propagation", element: <Placeholder title={strings.pages.propagation} /> },
      { path: "/settings", element: <Settings /> },
      { path: "/settings/species", element: <Placeholder title={strings.pages.species} /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);
