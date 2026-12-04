"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Spinner } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { usePolling } from "@/lib/use-polling";
import { CartSheet } from "./cart-sheet";
import { HelpView, type GuestRequest } from "./help-view";
import { ItemSheet } from "./item-sheet";
import { OrdersView } from "./orders-view";
import type { Category, GuestItem, GuestOrder, SessionInfo } from "./types";
import { useCart } from "./use-cart";

type Boot =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; session: SessionInfo; categories: Category[]; currency: string };

/** Opens the table session from the QR token, then shows the menu/orders app. */
export function GuestApp({ token }: { token: string }) {
  const [boot, setBoot] = useState<Boot>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await api("/api/guest/session", { body: { token } });
        const [session, menu] = await Promise.all([
          api<SessionInfo>("/api/guest/session"),
          api<{ currencyCode: string; categories: Category[] }>("/api/guest/menu"),
        ]);
        if (!cancelled) setBoot({ kind: "ready", session, categories: menu.categories, currency: menu.currencyCode });
      } catch (err) {
        if (!cancelled) setBoot({ kind: "error", message: err instanceof ApiError ? err.message : "Could not load the menu." });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (boot.kind === "loading") {
    return (
      <main className="flex flex-1 items-center justify-center gap-3 text-stone-500">
        <Spinner /> Loading menu…
      </main>
    );
  }
  if (boot.kind === "error") return <GuestError message={boot.message} />;
  return <GuestMain token={token} session={boot.session} categories={boot.categories} currency={boot.currency} />;
}

function GuestError({ message }: { message: string }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 py-12">
      <h1 className="text-2xl font-semibold">We couldn&apos;t open the menu</h1>
      <div className="mt-4">
        <Alert>{message}</Alert>
      </div>
      <p className="mt-4 text-stone-600">Please ask any member of staff. They can take your order directly.</p>
    </main>
  );
}

function GuestMain({
  token,
  session,
  categories,
  currency,
}: {
  token: string;
  session: SessionInfo;
  categories: Category[];
  currency: string;
}) {
  const [tab, setTab] = useState<"menu" | "orders" | "help">("menu");
  const [selected, setSelected] = useState<GuestItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [justPlaced, setJustPlaced] = useState<number | null>(null);
  const cart = useCart(token);
  const orders = usePolling((signal) => api<{ orders: GuestOrder[] }>("/api/guest/orders", { signal }).then((r) => r.orders), 5000);
  const requests = usePolling(
    (signal) => api<{ requests: GuestRequest[] }>("/api/guest/service-requests", { signal }).then((r) => r.requests),
    tab === "help" ? 5000 : 15000,
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  // The table session ended (staff closed it or the QR was replaced): stop and explain.
  const sessionEnded = orders.error instanceof ApiError && orders.error.status === 401;
  if (sessionEnded) return <GuestError message={orders.error!.message} />;

  const activeOrders = orders.data?.filter((o) => !["served", "cancelled"].includes(o.status)).length ?? 0;

  return (
    <div className="mx-auto w-full max-w-2xl flex-1 pb-40">
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur">
        <div className="px-4 pt-3">
          <p className="text-xs font-medium uppercase tracking-wide text-brand-600">{session.hotel.name}</p>
          <h1 className="text-lg font-semibold">Table {session.table.label}</h1>
        </div>
        {tab === "menu" && (
          <nav className="flex gap-2 overflow-x-auto px-4 py-3" aria-label="Menu categories">
            {categories.map((c) => (
              <a
                key={c.id}
                href={`#cat-${c.id}`}
                className="whitespace-nowrap rounded-full border border-stone-300 bg-white px-4 py-2 text-sm font-medium hover:border-brand-500"
              >
                {c.name}
              </a>
            ))}
          </nav>
        )}
        {tab !== "menu" && <div className="h-3" />}
      </header>

      <main className="px-4 py-5">
        {tab === "menu" ? (
          <div className="space-y-8">
            {categories.length === 0 && <p className="text-stone-500">The menu is not available right now. Please ask a member of staff.</p>}
            {categories.map((c) => (
              <section key={c.id} id={`cat-${c.id}`} className="scroll-mt-32" aria-labelledby={`h-${c.id}`}>
                <h2 id={`h-${c.id}`} className="mb-3 text-xl font-semibold">
                  {c.name}
                </h2>
                <ul className="space-y-3">
                  {c.items.map((item) => (
                    <li key={item.id}>
                      <MenuItemCard item={item} currency={currency} onOpen={() => setSelected(item)} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : tab === "orders" ? (
          <OrdersView orders={orders.data} error={orders.error} timezone={session.hotel.timezone} justPlaced={justPlaced} />
        ) : (
          <HelpView requests={requests.data} orders={orders.data} timezone={session.hotel.timezone} onChanged={() => void requests.refresh()} />
        )}
      </main>

      {/* Bottom bar: cart summary + tabs */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-2xl px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-3">
          {cart.count > 0 && (
            <button
              onClick={() => setCartOpen(true)}
              className="mb-3 flex min-h-14 w-full items-center justify-between rounded-2xl bg-brand-600 px-5 font-semibold text-white shadow-lg hover:bg-brand-700"
            >
              <span>
                View order · {cart.count} item{cart.count === 1 ? "" : "s"}
              </span>
              <span className="tabular-nums">{formatMoney(cart.previewTotal, currency)}</span>
            </button>
          )}
          <nav className="grid grid-cols-3 gap-2" aria-label="Sections">
            <TabButton active={tab === "menu"} onClick={() => setTab("menu")}>
              Menu
            </TabButton>
            <TabButton active={tab === "orders"} onClick={() => setTab("orders")}>
              My orders
              {activeOrders > 0 && (
                <Badge tone="amber" className="ml-2">
                  {activeOrders}
                </Badge>
              )}
            </TabButton>
            <TabButton active={tab === "help"} onClick={() => setTab("help")}>
              Help
            </TabButton>
          </nav>
        </div>
      </div>

      {toast && (
        <div role="status" className="fixed inset-x-0 bottom-36 z-50 mx-auto w-fit rounded-full bg-ink px-4 py-2 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}

      {selected && (
        <ItemSheet
          item={selected}
          currency={currency}
          onClose={() => setSelected(null)}
          onAdd={(line) => {
            cart.add(line);
            setSelected(null);
            setToast(`Added ${line.quantity} × ${line.name}`);
          }}
        />
      )}
      {cartOpen && (
        <CartSheet
          lines={cart.lines}
          tableLabel={session.table.label}
          onQuantity={cart.setQuantity}
          onRemove={cart.remove}
          onClose={() => setCartOpen(false)}
          onPlaced={(order) => {
            cart.clear();
            setCartOpen(false);
            setJustPlaced(order.orderNumber);
            setTab("orders");
            orders.setData((prev) => [order, ...(prev ?? []).filter((o) => o.id !== order.id)]);
            void orders.refresh();
          }}
        />
      )}
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={`flex min-h-11 items-center justify-center rounded-xl text-sm font-semibold ${active ? "bg-brand-50 text-brand-700" : "text-stone-600 hover:bg-stone-100"}`}
    >
      {children}
    </button>
  );
}

function MenuItemCard({ item, currency, onOpen }: { item: GuestItem; currency: string; onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      disabled={!item.isAvailable}
      className="flex w-full gap-3 rounded-2xl border border-stone-200 bg-white p-3 text-left shadow-sm transition hover:border-brand-500 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-stone-200"
    >
      {item.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- menu photos come from the hotel's own storage URLs
        <img src={item.imageUrl} alt="" className="h-20 w-20 flex-none rounded-xl object-cover" loading="lazy" />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold">{item.name}</h3>
          <span className="whitespace-nowrap font-semibold tabular-nums">{formatMoney(item.price, currency)}</span>
        </div>
        {item.description && <p className="mt-0.5 line-clamp-2 text-sm text-stone-600">{item.description}</p>}
        <div className="mt-2 flex flex-wrap gap-1">
          {!item.isAvailable && <Badge tone="red">Unavailable</Badge>}
          {item.allergens.map((a) => (
            <Badge key={a} tone="amber">
              {a}
            </Badge>
          ))}
          {item.spiceLevels.length > 0 && <Badge>Spice level</Badge>}
          {item.options.length > 0 && <Badge>Customisable</Badge>}
        </div>
      </div>
    </button>
  );
}
