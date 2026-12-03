import { Outlet } from "react-router-dom";
import { LockKeyhole, ShieldCheck } from "lucide-react";
import { ConsoleBrand } from "./ConsoleBrand";
import { useAuthSettings } from "@/hooks/useAuthSettings";

/**
 * Simple centered layout for authentication pages (login, MFA, forgot password).
 */
export function AuthLayout() {
  const { data: settings } = useAuthSettings();
  return (
    <div className="console-auth">
      <header className="console-auth-header">
        <ConsoleBrand />
        <span className="text-xs text-slate-500">User profile management</span>
      </header>
      <main className="console-auth-surface">
        <section
          className="console-auth-intro"
          aria-label="Administrator access"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary-50 text-primary-600">
            <ShieldCheck size={27} strokeWidth={1.6} />
          </span>
          <h1>Your administration workspace</h1>
          <p>
            Manage user identities, access, and account security from one place.
          </p>
          <div className="console-auth-feature">
            <LockKeyhole size={16} />
            <span>
              {settings?.mfaRequired
                ? "Protected with two-step verification"
                : "Secure administrator sign-in"}
            </span>
          </div>
        </section>
        <section className="console-auth-form" aria-label="Account access">
          <Outlet />
        </section>
      </main>
      <footer className="console-auth-footer">
        <span>SIFGuru Administration</span>
        <span>Authorized administrators only</span>
      </footer>
    </div>
  );
}
