import { Suspense } from "react";
import { TripsScreen } from "@/components/screens/trips";

export default function Page() {
  return (
    <Suspense>
      <TripsScreen />
    </Suspense>
  );
}
