import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { adminAuthApi } from "@/services/adminApi";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/Card";

type Step = "CREDENTIALS" | "MFA_SETUP" | "MFA_VERIFY";

export function LoginPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const completeSignIn = () => {
    queryClient.clear();
    navigate("/", { replace: true });
  };
  const [step, setStep] = useState<Step>("CREDENTIALS");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [qrCode, setQrCode] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await adminAuthApi.login(email, password);
      setPassword("");
      if (res.nextStep === "AUTHENTICATED") {
        completeSignIn();
        return;
      }
      setChallengeId(res.challengeId);
      if (res.nextStep === "MFA_SETUP") {
        const setup = await adminAuthApi.mfaSetup(res.challengeId);
        setQrCode(setup.qrCode);
        setStep("MFA_SETUP");
      } else {
        setStep("MFA_VERIFY");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await adminAuthApi.mfaVerify(challengeId, totpCode);
      toast.success("Signed in successfully");
      completeSignIn();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid TOTP code");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <p className="text-xs font-medium text-primary-600">ADMIN CONSOLE</p>
        <CardTitle>
          {step === "CREDENTIALS"
            ? "Sign in"
            : step === "MFA_SETUP"
              ? "Set up two-step verification"
              : "Verify it's you"}
        </CardTitle>
        <CardDescription>
          {step === "CREDENTIALS" &&
            "Sign in with your administrator email and password"}
          {step === "MFA_SETUP" &&
            "Scan the QR code with your authenticator app"}
          {step === "MFA_VERIFY" &&
            "Enter the 6-digit code from your authenticator app"}
        </CardDescription>
      </CardHeader>

      <CardContent>
        {step === "CREDENTIALS" && (
          <form onSubmit={handleLogin} className="space-y-4">
            <Input
              label="Administrator Email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Enter your administrator email"
            />
            <Input
              label="Password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Signing in..." : "Continue"}
            </Button>
            <div className="text-center text-xs text-slate-500 pt-2">
              <Link
                to="/accept-invitation"
                className="text-primary-600 hover:underline"
              >
                Have an invitation token? Accept invitation
              </Link>
            </div>
          </form>
        )}

        {(step === "MFA_SETUP" || step === "MFA_VERIFY") && (
          <form onSubmit={handleVerifyMfa} className="space-y-4">
            {step === "MFA_SETUP" && qrCode && (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <img
                  src={qrCode}
                  alt="TOTP MFA QR Code"
                  className="h-44 w-44"
                />
                <p className="text-xs text-slate-600 text-center">
                  Scan with Google Authenticator, Authy, or 1Password, then
                  enter the 6-digit code below.
                </p>
              </div>
            )}

            <Input
              label="6-Digit Authenticator Code"
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
              placeholder="123456"
            />
            <Button
              type="submit"
              className="w-full"
              disabled={loading || totpCode.length !== 6}
            >
              {loading ? "Verifying..." : "Verify & Sign In"}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
