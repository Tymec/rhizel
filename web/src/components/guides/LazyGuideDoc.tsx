import { Component, type ComponentProps, lazy, type ReactNode, Suspense } from "react";
import { strings } from "../../strings";
import { Skeleton } from "../Skeleton";

// The Markdown library stays out of the main bundle.
const GuideDoc = lazy(() => import("./GuideDoc"));

/** When it can't load (offline, or an app update meanwhile), only the document is missing, never the text being written. */
class Guard extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <p className="form-error" role="alert">
        {strings.guides.docFailed}
      </p>
    );
  }
}

export function LazyGuideDoc(props: ComponentProps<typeof GuideDoc>) {
  return (
    <Guard>
      <Suspense fallback={<Skeleton kind="rows" rows={3} />}>
        <GuideDoc {...props} />
      </Suspense>
    </Guard>
  );
}
