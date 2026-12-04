"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, use, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { api } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import {
  BellIcon,
  CalendarIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  FloorIcon,
  HomeIcon,
  KitchenIcon,
  LogOutIcon,
  LotusIcon,
  MenuBookIcon,
  MenuIcon,
  OrdersIcon,
  QrIcon,
  SettingsIcon,
  UsersIcon,
} from "./icons";
import { useStaff, type StaffInfo } from "./staff-context";

type NavLink = { href: string; label: string; icon: ComponentType<{ size?: number }> };

function navLinks(staff: StaffInfo): NavLink[] {
  const c = staff.capabilities;
  return [
    c.floor && { href: "/floor", label: "Floor", icon: FloorIcon },
    c.kitchen && { href: "/kitchen", label: "Kitchen", icon: KitchenIcon },
    c.manage && { href: "/admin/orders", label: "Orders", icon: OrdersIcon },
    c.manage && { href: "/admin/menu", label: "Menu", icon: MenuBookIcon },
    c.manage && { href: "/admin/tables", label: "Tables & QR", icon: QrIcon },
    c.manage && { href: "/admin/staff", label: "Staff", icon: UsersIcon },
    c.manage && { href: "/admin/settings", label: "Settings", icon: SettingsIcon },
  ].filter(Boolean) as NavLink[];
}

const isCurrent = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

const PageHeaderContext = createContext<(content: ReactNode) => void>(() => {});

/**
 * Let a page put its own heading (and live counters) in the top bar instead of the breadcrumb,
 * as the Floor screen does. Cleared automatically when the page unmounts.
 */
export function usePageHeader(content: ReactNode) {
  const setHeader = use(PageHeaderContext);
  useEffect(() => {
    setHeader(content);
  }, [setHeader, content]);
  useEffect(() => () => setHeader(null), [setHeader]);
}

/**
 * Staff app frame: a forest-green sidebar on desktop (a slide-in drawer below `lg`) and a
 * slim top bar with breadcrumb, the hotel's date, service-request bell and profile menu.
 */
export function StaffShell({ children }: { children: ReactNode }) {
  const staff = useStaff();
  const pathname = usePathname();
  const links = navLinks(staff);
  const current = links.find((l) => isCurrent(pathname, l.href));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pageHeader, setPageHeader] = useState<ReactNode>(null);
  const menuButton = useRef<HTMLButtonElement>(null);

  return (
    <PageHeaderContext value={setPageHeader}>
      <div className="flex flex-1 bg-cream">
        <a
          href="#main"
          className="sr-only z-[60] rounded-lg bg-forest-800 px-4 py-2 font-medium text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-3"
        >
          Skip to content
        </a>

        <aside className="fixed inset-y-0 left-0 z-30 hidden w-[216px] flex-col bg-forest-900 lg:flex">
          <SidebarContent links={links} pathname={pathname} />
        </aside>

        {drawerOpen && (
          <MobileDrawer
            onClose={() => {
              setDrawerOpen(false);
              menuButton.current?.focus();
            }}
          >
            <SidebarContent links={links} pathname={pathname} onNavigate={() => setDrawerOpen(false)} />
          </MobileDrawer>
        )}

        <div className="flex min-w-0 flex-1 flex-col lg:pl-[216px]">
          <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-sand bg-cream/95 px-3 backdrop-blur sm:px-6 lg:h-20 lg:px-9">
            <button
              ref={menuButton}
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation"
              aria-expanded={drawerOpen}
              className="-ml-1 rounded-lg p-2 text-forest-900 hover:bg-cream-dark lg:hidden"
            >
              <MenuIcon size={22} />
            </button>
            {pageHeader ? (
              <div className="min-w-0 flex-1">{pageHeader}</div>
            ) : (
              <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
                <ol className="flex items-center gap-3 text-forest-900">
                  <li>
                    <Link href="/dashboard" aria-label="Home" className="flex rounded-lg p-1.5 hover:bg-cream-dark">
                      <HomeIcon size={22} />
                    </Link>
                  </li>
                  {current && (
                    <>
                      <li aria-hidden="true" className="text-stone-500">
                        <ChevronRightIcon size={16} />
                      </li>
                      <li className="truncate">
                        <span aria-current="page" className="font-display text-lg font-semibold lg:text-xl">
                          {current.label}
                        </span>
                      </li>
                    </>
                  )}
                </ol>
              </nav>
            )}
            <HotelDate timezone={staff.timezone} />
            {staff.capabilities.floor && <RequestBell />}
            <ProfileMenu staff={staff} />
          </header>

          <main id="main" tabIndex={-1} className="w-full max-w-[1440px] flex-1 px-4 py-6 outline-none sm:px-6 lg:px-9 lg:py-9">
            {children}
          </main>
        </div>
      </div>
    </PageHeaderContext>
  );
}

function SidebarContent({ links, pathname, onNavigate }: { links: NavLink[]; pathname: string; onNavigate?: () => void }) {
  const staff = useStaff();
  return (
    <>
      <Link href="/dashboard" onClick={onNavigate} className="mx-6 flex flex-col items-center border-b border-white/15 pb-6 pt-7 text-center">
        <LotusIcon size={48} strokeWidth={1.25} className="text-gold-400" />
        <span className="mt-2 font-display text-2xl font-semibold leading-tight text-white">{staff.hotelName}</span>
      </Link>
      <nav aria-label="Staff" className="flex-1 overflow-y-auto px-3 py-6">
        <ul className="space-y-1.5">
          {links.map((l) => {
            const active = isCurrent(pathname, l.href);
            return (
              <li key={l.href}>
                <Link
                  href={l.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-12 items-center gap-3.5 rounded-xl px-4 text-[17px] transition-colors ${
                    active ? "bg-forest-600 font-semibold text-white shadow-sm" : "text-white/85 hover:bg-white/8 hover:text-white"
                  }`}
                >
                  <l.icon size={22} />
                  {l.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}

/** Off-canvas navigation below `lg`: Escape or the backdrop closes it, focus stays inside while open. */
function MobileDrawer({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const el = panel.current!;
    el.querySelector<HTMLElement>("a[aria-current=page], a")?.focus();
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return closeRef.current();
      if (e.key !== "Tab") return;
      const items = Array.from(el.querySelectorAll<HTMLElement>("a, button"));
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <div ref={panel} role="dialog" aria-modal="true" aria-label="Navigation" className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-forest-900 shadow-xl">
        <button type="button" onClick={onClose} aria-label="Close navigation" className="absolute right-2 top-2 rounded-lg p-2 text-white/80 hover:bg-white/10 hover:text-white">
          <CloseIcon size={20} />
        </button>
        {children}
      </div>
    </div>
  );
}

function HotelDate({ timezone }: { timezone: string }) {
  const today = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: timezone }).format(new Date());
  return (
    <div className="hidden h-10 items-center gap-2.5 border-x border-sand px-5 text-forest-900 md:flex lg:px-7">
      <CalendarIcon size={20} />
      <span className="sr-only">Today at the hotel: </span>
      <span className="text-[17px] tabular-nums" suppressHydrationWarning>
        {today}
      </span>
    </div>
  );
}

/** Open service requests from guests (waiter calls, bill, cancel requests). Opens the floor screen. */
function RequestBell() {
  const { data } = usePolling((signal) => api<{ requests: unknown[] }>("/api/staff/service-requests", { signal }), 20000);
  const open = data?.requests.length ?? 0;
  return (
    <Link
      href="/floor"
      aria-label={open > 0 ? `Service requests: ${open} open` : "Service requests: none open"}
      title={open > 0 ? `${open} open service request${open === 1 ? "" : "s"}` : "No open service requests"}
      className="relative rounded-lg p-2 text-forest-900 hover:bg-cream-dark md:mx-2"
    >
      <BellIcon size={24} />
      {open > 0 && <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-brand-500 ring-2 ring-cream" aria-hidden="true" />}
    </Link>
  );
}

function ProfileMenu({ staff }: { staff: StaffInfo }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const initials = staff.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        wrap.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function logout() {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }

  return (
    <div ref={wrap} className="relative border-sand md:border-l md:pl-6">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Account: ${staff.name}, ${staff.role}`}
        className="flex items-center gap-3 rounded-xl p-1 text-left hover:bg-cream-dark"
      >
        <span className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-forest-700 text-[15px] font-medium text-white lg:h-12 lg:w-12">
          {initials}
        </span>
        <span className="hidden sm:block">
          <span className="block font-semibold leading-tight text-ink">{staff.name}</span>
          <span className="block text-sm capitalize leading-tight text-stone-500">{staff.role}</span>
        </span>
        <ChevronDownIcon size={18} className="hidden text-forest-900 sm:block" />
      </button>
      {open && (
        <div role="menu" aria-label="Account" className="absolute right-0 top-full z-40 mt-2 w-56 rounded-xl border border-sand bg-white p-1.5 shadow-lg">
          <p className="px-3 py-2 text-sm text-stone-500 sm:hidden">
            {staff.name} · <span className="capitalize">{staff.role}</span>
          </p>
          <button
            type="button"
            role="menuitem"
            onClick={logout}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left font-medium text-ink hover:bg-cream"
          >
            <LogOutIcon size={18} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
