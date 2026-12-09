import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

export default function OfflineBanner() {
  const [offline, setOffline] = useState<boolean>(
    typeof navigator !== "undefined" ? !navigator.onLine : false
  );

  useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline = () => setOffline(false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 border-b border-[#b58863]/40 bg-[#b58863]/15 px-4 py-2 text-xs text-[#e6c29f]"
    >
      <WifiOff aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      <span>You are offline — browsing your locally saved archive and engine.</span>
    </div>
  );
}
