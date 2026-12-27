import {
  BorderStyle,
  HeadingLevel,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';

export function makeDocxCell(
  text: string,
  bold = false,
  shaded = false,
  altRow = false,
  accentHex = '4361EE'
): TableCell {
  return new TableCell({
    margins: { top: 90, bottom: 90, left: 130, right: 130 },
    shading: shaded
      ? { type: ShadingType.CLEAR, fill: accentHex, color: 'auto' }
      : altRow
        ? { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' }
        : undefined,
    borders: {
      top: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
      bottom: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
      left: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
      right: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
    },
    children: [
      new Paragraph({
        spacing: { before: 20, after: 20 },
        children: [
          new TextRun({
            text: text || '—',
            bold,
            size: 18,
            color: shaded ? 'FFFFFF' : '1E293B',
            font: 'Calibri',
          }),
        ],
      }),
    ],
  });
}

export function makeDocxTable(
  headers: string[],
  rows: string[][],
  accentHex = '4361EE'
): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: headers.map((h) => makeDocxCell(h, true, true, false, accentHex)),
      }),
      ...rows.map(
        (row, idx) =>
          new TableRow({
            children: row.map((cell) =>
              makeDocxCell(cell, false, false, idx % 2 === 1, accentHex)
            ),
          })
      ),
    ],
  });
}

export function docxHeading(
  text: string,
  level: (typeof HeadingLevel)[keyof typeof HeadingLevel],
  accentHex = '4361EE'
): Paragraph {
  const isTitle = level === HeadingLevel.TITLE;
  return new Paragraph({
    heading: level,
    spacing: { before: isTitle ? 80 : 280, after: isTitle ? 140 : 110 },
    border: isTitle
      ? { bottom: { style: BorderStyle.SINGLE, size: 12, color: accentHex } }
      : undefined,
    children: [
      new TextRun({
        text,
        bold: true,
        color: isTitle ? accentHex : '111C44',
        size: isTitle ? 36 : level === HeadingLevel.HEADING_1 ? 26 : 22,
        font: 'Calibri',
      }),
    ],
  });
}

export function docxPara(
  text: string,
  opts?: { bold?: boolean; mono?: boolean; size?: number }
): Paragraph {
  return new Paragraph({
    spacing: { after: 110, line: 276 },
    children: [
      new TextRun({
        text,
        bold: opts?.bold ?? false,
        font: opts?.mono ? 'Consolas' : 'Calibri',
        size: opts?.size ?? 20,
        color: '1E293B',
      }),
    ],
  });
}
