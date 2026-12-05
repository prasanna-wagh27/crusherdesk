import { Suspense } from "react";
import { ChallanScreen } from "@/components/screens/challan";

export default function Page() {
  return (
    <Suspense>
      <ChallanScreen />
    </Suspense>
  );
}
