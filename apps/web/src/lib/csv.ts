/**
 * Formula-injection-safe RFC 4180 CSV builder and bulk keyword parser.
 */
function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // Neutralize Excel/Sheets formula injection prefixes
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(
  headers: string[],
  rows: Array<Record<string, unknown>>
): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const dataLines = rows.map((row) =>
    headers.map((h) => escapeCsvCell(row[h])).join(',')
  );
  return [headerLine, ...dataLines].join('\r\n') + '\r\n';
}

export function parseBulkKeywords(rawText: string, maxItems = 500): string[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const out: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    // Take first CSV column if comma-separated, stripping surrounding quotes
    const firstCol = line
      .split(',')[0]
      ?.trim()
      .replace(/^["']|["']$/g, '')
      .trim();
    if (!firstCol) continue;
    // Skip obvious CSV header row
    if (i === 0 && /^(keyword|query|term|keywords)$/i.test(firstCol)) {
      continue;
    }
    const norm = firstCol.toLowerCase().replace(/\s+/g, ' ');
    if (norm.length < 2 || norm.length > 200 || seen.has(norm)) continue;
    seen.add(norm);
    out.push(firstCol.replace(/\s+/g, ' '));
    if (out.length >= maxItems) break;
  }

  return out;
}
