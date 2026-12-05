import { Suspense } from "react";
import { NewTripScreen } from "@/components/screens/new-trip";

export default function Page() {
  return (
    <Suspense>
      <NewTripScreen />
    </Suspense>
  );
}
