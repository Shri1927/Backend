import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { adminAuthApi } from "@/services/adminApi";
import { useAuthSettings } from "@/hooks/useAuthSettings";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/Card";

export function AcceptInvitationPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const completeSignIn = () => {
    queryClient.clear();
    navigate("/", { replace: true });
  };
  const { mfaRequired } = useAuthSettings();
  const [invitationToken, setInvitationToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [qrCode, setQrCode] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [loading, setLoading] = useState(false);

  const handleAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await adminAuthApi.acceptInvitation(
        invitationToken.trim(),
        password,
        confirmPassword,
      );
      if (res.nextStep === "AUTHENTICATED") {
        completeSignIn();
        return;
      }
      setChallengeId(res.challengeId);
      const setup = await adminAuthApi.mfaSetup(res.challengeId);
      setQrCode(setup.qrCode);
      toast.success(
        "Password set! Scan the QR code to complete MFA enrollment.",
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to accept invitation",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await adminAuthApi.mfaVerify(challengeId, totpCode);
      toast.success("Authenticator verified. Welcome to your admin workspace.");
      completeSignIn();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid TOTP code");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="w-full max-w-md shadow-sm">
      <CardHeader>
        <CardTitle>Accept Admin Invitation</CardTitle>
        <CardDescription>
          {mfaRequired
            ? "Set a strong passphrase (12+ characters) and set up two-step verification."
            : "Set a strong passphrase (12+ characters) to access your admin workspace."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!challengeId && (
          <form onSubmit={handleAccept} className="space-y-4">
            <Input
              label="Invitation Token"
              required
              value={invitationToken}
              onChange={(e) => setInvitationToken(e.target.value)}
              placeholder="Paste your single-use invitation token"
            />
            <Input
              label="New Password (min 12 characters)"
              type="password"
              required
              minLength={12}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Input
              label="Confirm Password"
              type="password"
              required
              minLength={12}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Processing..." : "Set Password & Continue"}
            </Button>
            <div className="text-center text-xs text-slate-500">
              <Link to="/login" className="text-primary-600 hover:underline">
                Back to Sign In
              </Link>
            </div>
          </form>
        )}

        {challengeId && (
          <form onSubmit={handleVerifyMfa} className="space-y-4">
            {qrCode && (
              <div className="flex justify-center rounded-lg border border-slate-200 bg-slate-50 p-4">
                <img src={qrCode} alt="TOTP QR Code" className="h-44 w-44" />
              </div>
            )}
            <Input
              label="6-Digit Authenticator Code"
              maxLength={6}
              required
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
            />
            <Button
              type="submit"
              className="w-full"
              disabled={loading || totpCode.length !== 6}
            >
              {loading ? "Enrolling..." : "Complete MFA Enrollment"}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
