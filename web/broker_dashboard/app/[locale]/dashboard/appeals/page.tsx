import { RestrictionsAndAppeals } from "@thudakkam/shared/profile";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Restrictions and appeals" };

export default function Page() {
  return (
    <div className="mx-auto max-w-3xl">
      <RestrictionsAndAppeals />
    </div>
  );
}
