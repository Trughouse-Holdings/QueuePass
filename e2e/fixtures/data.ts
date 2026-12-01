// Spec 022 (research R8): every test makes its own venue, events, and tiers with unique names, so
// tests never share data, never meet the 60-minute rule, and run in any order and in parallel.
import type { TestInfo } from '@playwright/test';
import addresses from '../stack/geocoder-stub/addresses.json';
import type { Place } from './api';

/** `e2e 1-3f9a2c seated venue k7qz`: worker, test, what, and 4 random characters. */
export function uniqueName(testInfo: TestInfo, what: string): string {
  const random = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
  return `e2e ${testInfo.parallelIndex}-${testInfo.testId.slice(0, 6)} ${what} ${random}`;
}

/** The demo data's own addresses (spec 029, spec 038's KFC Yum! Center), never a test's. */
const DEMO_STREETS = ['430 W Vine St', '937 Phillips Ln', '1 Arena Plaza'];

const place = (city: string): Place => {
  const a = addresses.find((x) => x.city === city && !DEMO_STREETS.includes(x.street));
  if (!a) throw new Error(`no stand-in address in ${city}`);
  return { street: a.street, city: a.city, state: a.state as Place['state'], zip: a.zip };
};

/** The stand-in's test addresses (research R4), one per zone; not the demo data's three. */
export const PLACES = {
  louisville: place('Louisville'), // Eastern
  chicago: place('Chicago'), // Central
  phoenix: place('Phoenix'), // Arizona
  losAngeles: place('Los Angeles'), // Pacific
} as const;

/** Spec 024 (research R10): an address the stand-in has no match for. */
export const UNKNOWN_PLACE: Place = {
  street: '1 Nowhere Blvd',
  city: 'Louisville',
  state: 'KY',
  zip: '40202',
};

/** Spec 024 (research R10): an address the stand-in answers 503 for: the service is "down". */
export const OUTAGE_PLACE: Place = {
  street: '0 Outage Way',
  city: 'Louisville',
  state: 'KY',
  zip: '40202',
};

/** An instant `h` hours from now, on a whole minute. */
export function startsInHours(h: number): Date {
  return new Date(Math.floor((Date.now() + h * 3_600_000) / 60_000) * 60_000);
}

/**
 * Spec 042 (research R16): the first whole minute at least `aheadMs` from now. Event and Season
 * times go to the API on a whole minute (`zoned`), so "a few seconds from now" is this.
 */
export function nextMinute(aheadMs = 10_000): Date {
  return new Date(Math.ceil((Date.now() + aheadMs) / 60_000) * 60_000);
}
