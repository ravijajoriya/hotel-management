"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";
import { useStaff } from "./staff-context";

export function StaffNav() {
  const staff = useStaff();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const links = [
    staff.capabilities.floor && { href: "/floor", label: "Floor" },
    staff.capabilities.kitchen && { href: "/kitchen", label: "Kitchen" },
    staff.capabilities.manage && { href: "/admin/orders", label: "Orders" },
    staff.capabilities.manage && { href: "/admin/menu", label: "Menu" },
    staff.capabilities.manage && { href: "/admin/tables", label: "Tables & QR" },
    staff.capabilities.manage && { href: "/admin/staff", label: "Staff" },
    staff.capabilities.manage && { href: "/admin/settings", label: "Settings" },
  ].filter(Boolean) as { href: string; label: string }[];

  async function logout() {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }

  return (
    <header className="sticky top-0 z-40 border-b border-stone-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-2">
        <Link href="/dashboard" className="font-semibold text-brand-700">
          {staff.hotelName}
        </Link>
        <nav className="hidden flex-1 gap-1 md:flex" aria-label="Staff">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={pathname.startsWith(l.href) ? "page" : undefined}
              className="rounded-lg px-3 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100 aria-[current=page]:bg-brand-50 aria-[current=page]:text-brand-700"
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto hidden items-center gap-3 text-sm md:flex">
          <span className="text-stone-500">
            {staff.name} · <span className="capitalize">{staff.role}</span>
          </span>
          <button onClick={logout} className="rounded-lg px-3 py-2 font-medium text-stone-600 hover:bg-stone-100">
            Sign out
          </button>
        </div>
        <button
          className="ml-auto rounded-lg px-3 py-2 text-sm font-medium hover:bg-stone-100 md:hidden"
          aria-expanded={open}
          aria-controls="staff-mobile-nav"
          onClick={() => setOpen((o) => !o)}
        >
          Menu
        </button>
      </div>
      {open && (
        <nav id="staff-mobile-nav" className="border-t border-stone-200 px-4 py-2 md:hidden" aria-label="Staff">
          {links.map((l) => (
            <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-3 font-medium hover:bg-stone-100">
              {l.label}
            </Link>
          ))}
          <button onClick={logout} className="block w-full rounded-lg px-3 py-3 text-left font-medium hover:bg-stone-100">
            Sign out ({staff.name})
          </button>
        </nav>
      )}
    </header>
  );
}
