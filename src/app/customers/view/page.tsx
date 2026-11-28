import { Suspense } from "react";
import { CustomerDetailScreen } from "@/components/screens/customers/detail";

export default function Page() {
  return (
    <Suspense>
      <CustomerDetailScreen />
    </Suspense>
  );
}
