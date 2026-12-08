/** Shapes returned by the API (apps/api). Prices are in cents, instants are UTC ISO strings. */
export interface Tenant {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  locale: string;
  /** Free plan: "Book via ..." footer. Paid plans hide it. */
  showBranding?: boolean;
}
export interface Service {
  id: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
}
export interface Staff {
  id: string;
  displayName: string;
  serviceIds: string[];
}
export interface PublicPage {
  tenant: Tenant;
  services: Service[];
  staff: Staff[];
}
export interface Slot {
  startsAt: string;
  endsAt: string;
  staffIds: string[];
}
export interface Booking {
  id: string;
  staffId: string;
  serviceId: string;
  startsAt: string;
  endsAt: string;
  priceCents: number;
  status: string;
}
