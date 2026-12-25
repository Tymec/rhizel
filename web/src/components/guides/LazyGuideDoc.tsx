import { type ComponentProps, lazy, Suspense } from "react";
import { Skeleton } from "../Skeleton";

// The Markdown library stays out of the main bundle.
const GuideDoc = lazy(() => import("./GuideDoc"));

export function LazyGuideDoc(props: ComponentProps<typeof GuideDoc>) {
  return (
    <Suspense fallback={<Skeleton kind="rows" rows={3} />}>
      <GuideDoc {...props} />
    </Suspense>
  );
}
