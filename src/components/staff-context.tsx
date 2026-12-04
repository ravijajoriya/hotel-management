"use client";

import { createContext, use, type ReactNode } from "react";

export type StaffInfo = {
  name: string;
  role: "admin" | "manager" | "waiter" | "kitchen";
  hotelName: string;
  timezone: string;
  currencyCode: string;
  capabilities: { kitchen: boolean; floor: boolean; manage: boolean };
};

const StaffContext = createContext<StaffInfo | null>(null);

export function StaffProvider({ value, children }: { value: StaffInfo; children: ReactNode }) {
  return <StaffContext value={value}>{children}</StaffContext>;
}

export function useStaff(): StaffInfo {
  const v = use(StaffContext);
  if (!v) throw new Error("useStaff must be used inside the staff layout");
  return v;
}
