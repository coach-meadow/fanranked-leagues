import { decimalAge } from "@shared/baseball/playerAge";

// Calculate age with decimal precision based on birthDate
export function calculateDecimalAge(birthDate: string | null, fallbackAge: number): number {
  return decimalAge(birthDate, fallbackAge) ?? fallbackAge;
}
