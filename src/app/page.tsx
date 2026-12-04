import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-6 py-16">
      <p className="text-sm font-semibold uppercase tracking-wide text-brand-600">Hotel QR Ordering</p>
      <h1 className="mt-2 text-4xl font-bold tracking-tight">Order from your table</h1>
      <p className="mt-4 text-lg text-stone-600">
        Guests: scan the QR code on your table to see the menu, place an order and call for service. No app or
        account needed.
      </p>
      <p className="mt-3 text-stone-600">
        If the QR code doesn&apos;t work, please ask any member of staff and they&apos;ll take your order.
      </p>
      <div className="mt-10">
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center rounded-xl bg-brand-600 px-5 font-medium text-white hover:bg-brand-700"
        >
          Staff sign in
        </Link>
      </div>
    </main>
  );
}
