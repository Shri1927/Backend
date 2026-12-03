import { ShieldCheck } from "lucide-react";

export function ConsoleBrand() {
  return (
    <span className="console-brand" aria-label="SIFGuru Admin">
      <span className="console-brand-mark" aria-hidden="true">
        <ShieldCheck size={20} strokeWidth={1.8} />
      </span>
      <span>
        <strong>SIFGuru</strong> <span className="font-normal">Admin</span>
      </span>
    </span>
  );
}
