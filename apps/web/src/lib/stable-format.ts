/**
 * Formatting that renders the same text on the server and in the browser, so pages do not
 * hit React hydration mismatches (#418) when the visitor's locale or time zone differs from
 * the server's. Times are shown in UTC and labelled as such.
 */
const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dateTimeFmt = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});
const numberFmt = new Intl.NumberFormat('en-US');

export function stableDate(value: string | number | Date): string {
  return dateFmt.format(new Date(value));
}

export function stableDateTime(value: string | number | Date): string {
  return `${dateTimeFmt.format(new Date(value))} UTC`;
}

export function stableNumber(value: number): string {
  return numberFmt.format(value);
}
