/** Shapes returned by the dashboard endpoints of the API. Prices in cents, instants in UTC. */
export type Role = 'owner' | 'staff';
export type BookingStatus = 'confirmed' | 'cancelled' | 'completed' | 'no_show';

export interface DashTenant {
  id: string; slug: string; name: string; timezone: string; currency: string; locale: string; plan: 'free' | 'pro' | 'team';
}
export interface Me { user: { userId: string; phone: string }; shops: { role: Role; tenant: DashTenant }[] }
export interface PlanInfo {
  plan: string;
  limits: { maxActiveStaff: number | null; maxBookingsPerMonth: number | null; showBranding: boolean };
  usage: { activeStaff: number; bookingsThisMonth: number };
}
export interface TenantInfo { tenant: DashTenant; role: Role; staffId: string | null; plan: PlanInfo }

export interface DashService { id: string; name: string; durationMinutes: number; priceCents: number; active: boolean }
export interface WorkingHours { weekday: number; start: string; end: string }
export interface DashStaff {
  id: string; displayName: string; active: boolean; serviceIds: string[];
  userId: string | null; phone: string | null; workingHours: WorkingHours[];
}
export interface TimeOff { id: string; staffId: string; startsAt: string; endsAt: string; reason: string | null }

export interface DashBooking {
  id: string; staffId: string; serviceId: string; customerPhone: string; customerName: string | null;
  startsAt: string; endsAt: string; priceCents: number; status: BookingStatus; source: 'online' | 'business'; createdAt: string;
}
export interface Customer {
  phone: string; name: string | null; bookings: number; completed: number; noShows: number; cancelled: number;
  firstBookingAt: string; lastVisitAt: string | null; nextBookingAt: string | null; spentCents: number;
}
export interface Stats {
  from: string; to: string; timezone: string;
  bookings: number; completed: number; noShows: number; cancelled: number; upcoming: number; unmarked: number;
  noShowRate: number | null; revenueCents: number; newCustomers: number; online: number; byBusiness: number;
  byDay: { date: string; bookings: number; revenueCents: number }[];
  byService: { serviceId: string; bookings: number; revenueCents: number }[];
  byStaff: { staffId: string; bookings: number; revenueCents: number }[];
}
