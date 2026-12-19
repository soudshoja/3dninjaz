import { PosApp } from "@/components/pos/pos-app";

// Static shell: no per-user work here, so the service worker can cache it and
// the till opens offline. Auth is checked by the API the app calls.
export default function PosPage() {
  return <PosApp />;
}
