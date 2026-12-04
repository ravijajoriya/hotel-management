import { GuestApp } from "./guest-app";

/** Guest entry point from a table QR code. The token is resolved server-side by /api/guest/session. */
export default async function GuestPage({ params }: PageProps<"/t/[token]">) {
  const { token } = await params;
  return <GuestApp token={token} />;
}
