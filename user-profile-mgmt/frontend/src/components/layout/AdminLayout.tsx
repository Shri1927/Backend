import { useEffect, useRef, useState } from "react";
import {
  Outlet,
  Link,
  useLocation,
  useNavigate,
  Navigate,
} from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  LayoutDashboard,
  Users,
  BarChart3,
  FileText,
  Shield,
  ScrollText,
  Settings,
  LogOut,
  Menu,
  X,
  ChevronRight,
  LifeBuoy,
  Activity,
  UserCog,
  KeyRound,
  Search,
  HelpCircle,
  RefreshCw,
  Layers3,
  ArrowUpRight,
  ChevronDown,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { ConsoleBrand } from "./ConsoleBrand";

const vbNavigation = [
  { name: "Overview", href: "/", icon: LayoutDashboard, group: "Workspace" },
  {
    name: "User directory",
    href: "/users",
    icon: Users,
    group: "Identity & access",
  },
  {
    name: "User analytics",
    href: "/analytics",
    icon: BarChart3,
    group: "Identity & access",
  },
  {
    name: "Reports",
    href: "/reports",
    icon: FileText,
    group: "Identity & access",
  },
  {
    name: "User support",
    href: "/support",
    icon: LifeBuoy,
    group: "Operations",
  },
  {
    name: "Privacy requests",
    href: "/privacy-requests",
    icon: Shield,
    group: "Operations",
  },
];
const superAdminNavigation = [
  { name: "Overview", href: "/", icon: LayoutDashboard, group: "Workspace" },
  {
    name: "VB administrators",
    href: "/super-admin/admins",
    icon: UserCog,
    group: "Identity & access",
  },
  {
    name: "Permissions",
    href: "/super-admin/permissions",
    icon: KeyRound,
    group: "Identity & access",
  },
  {
    name: "Restricted directory",
    href: "/super-admin/users",
    icon: Users,
    group: "Identity & access",
  },
  {
    name: "System health",
    href: "/super-admin/health",
    icon: Activity,
    group: "Operations",
  },
  {
    name: "Audit logs",
    href: "/super-admin/audit-logs",
    icon: ScrollText,
    group: "Operations",
  },
];
const profileItem = {
  name: "My profile",
  href: "/profile",
  icon: Settings,
  group: "Account",
};

export function AdminLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchArea = useRef<HTMLFormElement>(null);
  const accountArea = useRef<HTMLDivElement>(null);
  const helpDialog = useRef<HTMLDialogElement>(null);
  const helpTrigger = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { admin, isAuthenticated, isLoading, logout } = useAuth();
  const navItems =
    admin?.role === "SUPER_ADMIN" ? superAdminNavigation : vbNavigation;
  const searchItems = [...navItems, profileItem].filter((item) =>
    item.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const activeItem = [profileItem, ...navItems].find((item) =>
    item.href === "/"
      ? location.pathname === "/"
      : location.pathname.startsWith(item.href),
  );
  const roleLabel =
    admin?.role === "SUPER_ADMIN"
      ? "Technical administrator"
      : "Business administrator";

  useEffect(() => {
    const resize = () => {
      setIsMobile(window.innerWidth < 768);
      if (window.innerWidth >= 768) setMobileOpen(false);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    if (!isAuthenticated) return;
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editable =
        target?.isContentEditable ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName || "");
      if (
        (event.key === "/" && !editable) ||
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")
      ) {
        event.preventDefault();
        setSearchOpen(true);
        searchRef.current?.focus();
      }
      if (event.key === "Escape") {
        setSearchOpen(false);
        setAccountOpen(false);
        setMobileOpen(false);
      }
    };
    const outside = (event: PointerEvent) => {
      if (!searchArea.current?.contains(event.target as Node))
        setSearchOpen(false);
      if (!accountArea.current?.contains(event.target as Node))
        setAccountOpen(false);
    };
    window.addEventListener("keydown", keydown);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", keydown);
      document.removeEventListener("pointerdown", outside);
    };
  }, [isAuthenticated]);
  useEffect(() => {
    if (helpOpen && !helpDialog.current?.open) helpDialog.current?.showModal();
    if (!helpOpen && helpDialog.current?.open) helpDialog.current?.close();
  }, [helpOpen]);

  const closeNavigation = () => {
    setMobileOpen(false);
    setSearchOpen(false);
    setAccountOpen(false);
    setSearch("");
  };
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await queryClient.invalidateQueries({ refetchType: "active" });
    } finally {
      setRefreshing(false);
    }
  };

  if (isLoading)
    return (
      <div
        className="min-h-screen grid place-items-center bg-slate-50 text-slate-600 text-sm"
        role="status"
      >
        Loading your administration workspace...
      </div>
    );
  if (!isAuthenticated || !admin) return <Navigate to="/login" replace />;

  const initials =
    admin.fullName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "A";
  return (
    <div className={cn("console-shell", collapsed && "console-collapsed")}>
      <a
        href="#console-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:bg-white focus:p-3"
      >
        Skip to content
      </a>
      <header className="console-topbar">
        <button
          className="console-icon-button"
          aria-label="Toggle navigation"
          aria-controls="console-navigation"
          aria-expanded={isMobile ? mobileOpen : !collapsed}
          onClick={() =>
            isMobile ? setMobileOpen(!mobileOpen) : setCollapsed(!collapsed)
          }
        >
          <Menu size={21} />
        </button>
        <Link to="/" onClick={closeNavigation}>
          <ConsoleBrand />
        </Link>
        <span className="console-context" title="Current application">
          <Layers3 size={16} className="text-primary-600" />
          SIFGuru
        </span>
        <form
          className="console-search"
          ref={searchArea}
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            if (searchItems[0]) {
              navigate(searchItems[0].href);
              closeNavigation();
              searchRef.current?.blur();
            }
          }}
        >
          <div className="console-search-field">
            <Search size={18} className="shrink-0" />
            <input
              ref={searchRef}
              aria-label="Search admin pages"
              aria-controls="console-search-results"
              aria-expanded={searchOpen}
              placeholder="Search pages and tools"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  searchArea.current
                    ?.querySelector<HTMLAnchorElement>("a")
                    ?.focus();
                }
              }}
            />
            {search ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearch("");
                  searchRef.current?.focus();
                }}
              >
                <X size={16} />
              </button>
            ) : (
              <kbd aria-hidden="true">/</kbd>
            )}
          </div>
          {searchOpen && (
            <div
              id="console-search-results"
              className="console-popover"
              role="region"
              aria-label="Navigation results"
            >
              <p className="px-3 py-2 text-[11px] font-medium text-slate-500">
                {search ? "SEARCH RESULTS" : "QUICK NAVIGATION"}
              </p>
              {searchItems.map((item) => (
                <Link
                  className="console-search-result"
                  to={item.href}
                  key={item.href}
                  onClick={closeNavigation}
                >
                  <item.icon size={17} />
                  <span>{item.name}</span>
                  <ArrowUpRight size={14} className="ml-auto text-slate-400" />
                </Link>
              ))}
              {!searchItems.length && (
                <p className="px-3 py-5 text-sm text-slate-500">
                  No matching pages. Try another search.
                </p>
              )}
            </div>
          )}
        </form>
        <button
          ref={helpTrigger}
          className="console-icon-button console-desktop-only"
          aria-label="Console help"
          onClick={() => setHelpOpen(true)}
        >
          <HelpCircle size={21} />
        </button>
        <div className="relative" ref={accountArea}>
          <button
            className="flex items-center gap-1 rounded-full p-1 hover:bg-slate-100"
            aria-label="Open account menu"
            aria-expanded={accountOpen}
            aria-controls="console-account"
            onClick={() => setAccountOpen(!accountOpen)}
          >
            <span className="console-avatar">{initials}</span>
            <ChevronDown
              size={13}
              className="console-desktop-only text-slate-500"
            />
          </button>
          {accountOpen && (
            <div
              id="console-account"
              className="console-popover console-account-menu"
              aria-label="Your account"
            >
              <p className="font-medium text-slate-900">{admin.fullName}</p>
              <p className="mt-1 text-xs text-slate-500 break-all">
                {admin.emailMasked}
              </p>
              <p className="mt-3 inline-flex rounded bg-primary-50 px-2 py-1 text-[11px] font-medium text-primary-700">
                {roleLabel}
              </p>
              <div className="mt-4 border-t border-slate-200 pt-2">
                <Link
                  to="/profile"
                  className="console-search-result"
                  onClick={closeNavigation}
                >
                  <Settings size={16} />
                  My profile
                </Link>
                <button
                  className="console-search-result w-full text-left"
                  onClick={() => logout()}
                >
                  <LogOut size={16} />
                  Sign out
                </button>
              </div>
            </div>
          )}
        </div>
      </header>
      {mobileOpen && (
        <button
          className="console-overlay"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside
        id="console-navigation"
        className={cn("console-sidebar", mobileOpen && "console-mobile-open")}
        aria-label="Main navigation"
        inert={isMobile ? !mobileOpen : collapsed}
      >
        <div className="console-sidebar-title">
          <Shield size={19} className="text-primary-600" />
          User management
        </div>
        <nav className="overflow-y-auto pb-5" aria-label="Administration">
          {navItems.map((item, index) => (
            <div key={item.href}>
              {(index === 0 || item.group !== navItems[index - 1].group) && (
                <p className="console-nav-heading">{item.group}</p>
              )}
              <Link
                to={item.href}
                onClick={closeNavigation}
                className="console-nav-item"
                aria-current={
                  (
                    item.href === "/"
                      ? location.pathname === "/"
                      : location.pathname.startsWith(item.href)
                  )
                    ? "page"
                    : undefined
                }
              >
                <item.icon />
                <span>{item.name}</span>
              </Link>
            </div>
          ))}
        </nav>
        <div className="console-sidebar-footer">
          <Link
            to="/profile"
            onClick={closeNavigation}
            className="console-nav-item"
            aria-current={location.pathname === "/profile" ? "page" : undefined}
          >
            <Settings />
            <span>My profile</span>
          </Link>
          <button
            className="console-nav-item w-[calc(100%-12px)]"
            onClick={() => setHelpOpen(true)}
          >
            <HelpCircle />
            <span>Console help</span>
          </button>
          <p className="mt-5 px-6 text-[11px] text-slate-400">
            SIFGuru Administration
          </p>
        </div>
      </aside>
      <div className="console-body">
        <div className="console-contextbar">
          <nav className="console-breadcrumb" aria-label="Breadcrumb">
            <Link to="/" className="hover:text-primary-600">
              SIFGuru
            </Link>
            <ChevronRight size={13} />
            <span>{activeItem?.name || "User details"}</span>
          </nav>
          <button
            className="inline-flex items-center gap-2 rounded px-2 py-1.5 text-xs font-medium text-primary-600 hover:bg-primary-50 disabled:opacity-50"
            onClick={refresh}
            disabled={refreshing}
          >
            <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} />
            Refresh data
          </button>
        </div>
        <main id="console-main" className="console-content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
      <dialog
        ref={helpDialog}
        className="console-help m-auto backdrop:bg-slate-900/40"
        aria-labelledby="console-help-title"
        onCancel={() => setHelpOpen(false)}
        onClose={() => {
          setHelpOpen(false);
          helpTrigger.current?.focus();
        }}
      >
        <div className="flex items-center justify-between gap-4">
          <h2 id="console-help-title" className="text-xl font-normal">
            Console help
          </h2>
          <button
            className="console-icon-button"
            aria-label="Close help"
            onClick={() => setHelpOpen(false)}
          >
            <X size={19} />
          </button>
        </div>
        <p className="mt-4 text-sm leading-6 text-slate-600">
          Use the navigation menu to manage the areas available to your
          administrator role. Search finds pages in this console.
        </p>
        <dl className="mt-6 space-y-4 text-sm">
          <div className="flex items-center justify-between">
            <dt>Focus page search</dt>
            <dd>
              <kbd>/</kbd> or <kbd>Ctrl K</kbd>
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt>Close an open menu</dt>
            <dd>
              <kbd>Esc</kbd>
            </dd>
          </div>
        </dl>
        <p className="mt-6 border-t border-slate-200 pt-4 text-xs leading-5 text-slate-500">
          User support and privacy requests are available to business
          administrators. System health and audit logs are available to
          technical administrators.
        </p>
      </dialog>
    </div>
  );
}
