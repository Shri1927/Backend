// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AdminLayout } from "./AdminLayout";
import { Input } from "@/components/ui/Input";

const auth = vi.hoisted(() => ({
  admin: {
    adminId: "test-admin",
    fullName: "Console Test Administrator",
    emailMasked: "t***@example.test",
    mobileMasked: "******0000",
    role: "VB_ADMIN",
    mfaEnrolled: true,
    createdAt: "2026-01-01",
  },
  isAuthenticated: true,
  isLoading: false,
  logout: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth }));

function consoleView() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Routes>
          <Route element={<AdminLayout />}>
            <Route path="/" element={<p>Overview content</p>} />
            <Route path="/users" element={<p>User directory content</p>} />
            <Route
              path="/super-admin/health"
              element={<p>Technical health content</p>}
            />
          </Route>
          <Route path="/login" element={<p>Sign-in required</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  auth.admin.role = "VB_ADMIN";
  auth.isAuthenticated = true;
  auth.logout.mockClear();
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1280,
  });
});
afterEach(cleanup);

describe("Administration console navigation", () => {
  it("finds only the current role's pages and navigates from search", () => {
    consoleView();
    const search = screen.getByRole("textbox", { name: "Search admin pages" });
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: "directory" } });
    const results = screen.getByRole("region", { name: "Navigation results" });
    expect(
      within(results).getByRole("link", { name: "User directory" }),
    ).toBeTruthy();
    expect(within(results).queryByText("Restricted directory")).toBeNull();
    fireEvent.click(
      within(results).getByRole("link", { name: "User directory" }),
    );
    expect(screen.getByText("User directory content")).toBeTruthy();
    expect(
      screen.queryByRole("region", { name: "Navigation results" }),
    ).toBeNull();
  });
  it("shows technical navigation only for the technical role", () => {
    auth.admin.role = "SUPER_ADMIN";
    consoleView();
    const nav = screen.getByRole("navigation", { name: "Administration" });
    expect(
      within(nav).getByRole("link", { name: "System health" }),
    ).toBeTruthy();
    expect(
      within(nav).queryByRole("link", { name: "User support" }),
    ).toBeNull();
  });
  it("collapses desktop navigation and provides keyboard search", () => {
    consoleView();
    const toggle = screen.getByRole("button", { name: "Toggle navigation" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "Search admin pages" }),
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.queryByRole("region", { name: "Navigation results" }),
    ).toBeNull();
  });
  it("opens and closes mobile navigation and retains sign out", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    });
    consoleView();
    const toggle = screen.getByRole("button", { name: "Toggle navigation" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Close navigation" }));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Open account menu" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });
  it("redirects an unauthenticated session without exposing console pages", () => {
    auth.isAuthenticated = false;
    consoleView();
    expect(screen.getByText("Sign-in required")).toBeTruthy();
    expect(
      screen.queryByRole("navigation", { name: "Administration" }),
    ).toBeNull();
  });
});

it("associates password labels and toggles visibility without changing the value", () => {
  render(
    <Input
      label="Administrator password"
      type="password"
      defaultValue="test-passphrase"
    />,
  );
  const password = screen.getByLabelText(
    "Administrator password",
  ) as HTMLInputElement;
  expect(password.type).toBe("password");
  fireEvent.click(screen.getByRole("button", { name: "Show password" }));
  expect(password.type).toBe("text");
  expect(password.value).toBe("test-passphrase");
  fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
  expect(password.type).toBe("password");
});
