import { Type } from 'class-transformer';
import {
  ArrayUnique, IsArray, IsBoolean, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID,
  Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';

export class CreateTenantDto {
  @Matches(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, { message: 'الرابط: حروف لاتينية صغيرة وأرقام وشرطات فقط' })
  slug: string;
  @IsString() @IsNotEmpty() @MaxLength(120) name: string;
  @IsOptional() @IsString() timezone?: string;
  /** Signup from the dashboard: the owner also works in the shop and gets a staff row with default hours. */
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) ownerDisplayName?: string;
}

export class UpdateTenantDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
}

export class CreateServiceDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name: string;
  @IsInt() @Min(5) @Max(600) durationMinutes: number;
  @IsInt() @Min(0) priceCents: number;
}

export class CreateStaffDto {
  @IsString() @IsNotEmpty() @MaxLength(120) displayName: string;
  @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) serviceIds: string[];
  /** Optional: lets this staff member log in to the dashboard with this phone (sees their own calendar only). */
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
}

export class UpdateStaffDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) displayName?: string;
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) serviceIds?: string[];
  @IsOptional() @IsBoolean() active?: boolean;
  /** Empty string removes the staff member's dashboard access. */
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
}

export class WorkingHoursEntryDto {
  @IsInt() @Min(1) @Max(7) weekday: number; // ISO: 1 = Monday ... 7 = Sunday
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) start: string; // local "HH:mm"
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) end: string; // local "HH:mm"
}

export class SetWorkingHoursDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => WorkingHoursEntryDto)
  entries: WorkingHoursEntryDto[];
}

export class CreateTimeOffDto {
  @IsISO8601({ strict: true }) startsAt: string;
  @IsISO8601({ strict: true }) endsAt: string;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}

export class UpdateServiceDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @IsInt() @Min(5) @Max(600) durationMinutes?: number;
  @IsOptional() @IsInt() @Min(0) priceCents?: number;
  /** false hides the service from the booking page (bookings keep their history). */
  @IsOptional() @IsBoolean() active?: boolean;
}
