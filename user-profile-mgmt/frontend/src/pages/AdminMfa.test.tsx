import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LoginPage } from "./LoginPage";
import { AcceptInvitationPage } from "./AcceptInvitationPage";

const auth = vi.hoisted(() => ({
  login: vi.fn(),
  acceptInvitation: vi.fn(),
  mfaSetup: vi.fn(),
  mfaVerify: vi.fn(),
}));
vi.mock("@/services/adminApi", () => ({ adminAuthApi: auth }));
vi.mock("@/hooks/useAuthSettings", () => ({
  useAuthSettings: () => ({ mfaRequired: true }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function view(path = "/login") {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
          <Route path="/" element={<p>Admin dashboard</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function fillLogin() {
  fireEvent.change(screen.getByLabelText("Administrator Email"), {
    target: { value: "admin@example.test" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "test-passphrase" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.login.mockResolvedValue({
    challengeId: "challenge",
    nextStep: "MFA_VERIFY",
  });
  auth.acceptInvitation.mockResolvedValue({
    challengeId: "invitation-challenge",
    nextStep: "MFA_SETUP",
  });
  auth.mfaSetup.mockResolvedValue({ qrCode: "data:image/png;base64,AA==" });
  // A cached/older backend response must not reintroduce the recovery-code step.
  auth.mfaVerify.mockResolvedValue({
    admin: {},
    recoveryCodes: ["LEGACY-CODE"],
  });
});
afterEach(cleanup);

describe("authenticator MFA without recovery-code screens", () => {
  it("keeps the authenticator challenge and opens the dashboard immediately after verification", async () => {
    view();
    fillLogin();
    const code = await screen.findByLabelText("6-Digit Authenticator Code");
    expect(screen.queryByText(/recovery code/i)).toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: "Verify & Sign In",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify & Sign In" }));
    await screen.findByText("Admin dashboard");
    expect(auth.mfaVerify).toHaveBeenCalledWith("challenge", "123456");
    expect(screen.queryByText("LEGACY-CODE")).toBeNull();
  });

  it("preserves QR enrollment and keeps invalid authenticator codes on the MFA form", async () => {
    auth.login.mockResolvedValue({
      challengeId: "setup-challenge",
      nextStep: "MFA_SETUP",
    });
    auth.mfaVerify.mockRejectedValueOnce(new Error("Invalid TOTP code"));
    view();
    fillLogin();
    await screen.findByAltText("TOTP MFA QR Code");
    fireEvent.change(screen.getByLabelText("6-Digit Authenticator Code"), {
      target: { value: "000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify & Sign In" }));
    await waitFor(() => expect(auth.mfaVerify).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Verify & Sign In",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    expect(screen.queryByText("Admin dashboard")).toBeNull();
    expect(screen.getByLabelText("6-Digit Authenticator Code")).toBeTruthy();
  });

  it("keeps invitation QR enrollment and skips recovery codes after successful MFA", async () => {
    view("/accept-invitation");
    fireEvent.change(screen.getByLabelText("Invitation Token"), {
      target: { value: "single-use-invitation" },
    });
    fireEvent.change(
      screen.getByLabelText("New Password (min 12 characters)"),
      { target: { value: "test-passphrase" } },
    );
    fireEvent.change(screen.getByLabelText("Confirm Password"), {
      target: { value: "test-passphrase" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Set Password & Continue" }),
    );
    await screen.findByAltText("TOTP QR Code");
    fireEvent.change(screen.getByLabelText("6-Digit Authenticator Code"), {
      target: { value: "123456" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Complete MFA Enrollment" }),
    );
    await screen.findByText("Admin dashboard");
    expect(auth.mfaVerify).toHaveBeenCalledWith(
      "invitation-challenge",
      "123456",
    );
    expect(screen.queryByText(/recovery code/i)).toBeNull();
  });
});
