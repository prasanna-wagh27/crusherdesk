import { Suspense } from "react";
import { CustomersScreen } from "@/components/screens/customers";

export default function Page() {
  return (
    <Suspense>
      <CustomersScreen />
    </Suspense>
  );
}
