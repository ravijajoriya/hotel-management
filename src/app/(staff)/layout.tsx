import { StaffShell } from "@/components/staff-shell";
import { StaffProvider } from "@/components/staff-context";
import { requireStaffPage } from "@/server/auth/page-guard";
import { can } from "@/server/auth/staff";

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaffPage();
  return (
    <StaffProvider
      value={{
        name: staff.name,
        role: staff.role,
        hotelName: staff.hotelName,
        timezone: staff.timezone,
        currencyCode: staff.currencyCode,
        capabilities: {
          kitchen: can(staff.role, "kitchen"),
          floor: can(staff.role, "floor"),
          manage: can(staff.role, "manage"),
        },
      }}
    >
      <StaffShell>{children}</StaffShell>
    </StaffProvider>
  );
}
