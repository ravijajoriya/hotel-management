/** Money arrives from the API as decimal strings; format for display only (never for maths). */
export function formatMoney(amount: string | number, currency: string): string {
  const n = typeof amount === "string" ? Number(amount) : amount;
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

export function formatTime(iso: string | Date, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(iso));
}

export function formatDateTime(iso: string | Date, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(new Date(iso));
}

/** "4m", "1h 12m" since a timestamp. */
export function ageLabel(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export const ITEM_STATUS_LABEL: Record<string, string> = {
  queued: "Sent to kitchen",
  accepted: "Accepted",
  cooking: "Cooking",
  ready: "Ready",
  served: "Served",
  cancelled: "Cancelled",
  rejected: "Unavailable",
};

export const ORDER_STATUS_LABEL: Record<string, string> = {
  submitted: "Submitted",
  accepted: "Accepted",
  in_preparation: "Preparing",
  ready: "Ready",
  served: "Served",
  cancelled: "Cancelled",
};

export const REQUEST_TYPE_LABEL: Record<string, string> = {
  waiter: "Call waiter",
  cleaning: "Clean table",
  water: "Water",
  cutlery: "Cutlery",
  bill: "Request bill",
  cancel_item: "Cancel an item",
  other: "Other",
};
