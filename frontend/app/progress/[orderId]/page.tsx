import { Suspense } from "react";

import { ProgressView } from "./progress-view";

// The order id comes from the URL at request time: the view reads it inside
// a Suspense boundary, so the page shell can still be prerendered.
export default function ProgressPage() {
  return (
    <Suspense fallback={<div className="tile h-72 animate-pulse" />}>
      <ProgressView />
    </Suspense>
  );
}
