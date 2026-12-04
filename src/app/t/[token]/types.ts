export type GuestOptionValue = { id: string; label: string; priceDelta: string; isAvailable: boolean };
export type GuestOption = {
  id: string;
  name: string;
  type: "single" | "multi";
  required: boolean;
  minSelect: number;
  maxSelect: number;
  values: GuestOptionValue[];
};
export type GuestItem = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  price: string;
  currencyCode: string;
  isAvailable: boolean;
  allergens: string[];
  spiceLevels: string[];
  sweetnessLevels: string[];
  options: GuestOption[];
};
export type Category = { id: string; name: string; items: GuestItem[] };
export type SessionInfo = { table: { label: string }; hotel: { name: string; currencyCode: string; timezone: string } };

/** A cart line kept in the browser. Prices here are previews only; the server re-prices on review. */
export type CartLine = {
  key: string;
  menuItemId: string;
  name: string;
  quantity: number;
  optionValueIds: string[];
  optionLabels: string[];
  spiceLevel: string | null;
  sweetnessLevel: string | null;
  note: string | null;
  previewUnitPrice: number;
};

export type SelectedOption = { option: string; value: string; priceDelta: string };
export type LineProblem = { code: string; message: string };

export type Quote = {
  currencyCode: string;
  valid: boolean;
  pricesIncludeTax: boolean;
  lines: {
    index: number;
    menuItemId: string;
    name: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
    selectedOptions: SelectedOption[];
    spiceLevel: string | null;
    sweetnessLevel: string | null;
    note: string | null;
    problems: LineProblem[];
  }[];
  subtotal: string;
  serviceFee: string;
  tax: string;
  total: string;
};

export type GuestOrder = {
  id: string;
  orderNumber: number;
  tableLabel: string;
  status: string;
  currencyCode: string;
  subtotal: string;
  serviceFee: string;
  tax: string;
  total: string;
  pricesIncludeTax: boolean;
  guestNote: string | null;
  createdAt: string;
  items: {
    id: string;
    name: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
    selectedOptions: SelectedOption[];
    spiceLevel: string | null;
    sweetnessLevel: string | null;
    note: string | null;
    status: string;
    cancellationReason: string | null;
  }[];
};
