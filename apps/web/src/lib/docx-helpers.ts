import {
  BorderStyle,
  HeadingLevel,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';

export function makeDocxCell(text: string, bold = false, shaded = false): TableCell {
  return new TableCell({
    shading: shaded ? { fill: 'EEF1FE' } : undefined,
    borders: {
      top: { style: BorderStyle.SINGLE, size: 1, color: 'D1D5DB' },
      bottom: { style: BorderStyle.SINGLE, size: 1, color: 'D1D5DB' },
      left: { style: BorderStyle.SINGLE, size: 1, color: 'D1D5DB' },
      right: { style: BorderStyle.SINGLE, size: 1, color: 'D1D5DB' },
    },
    children: [
      new Paragraph({
        children: [
          new TextRun({
            text: text || '—',
            bold,
            size: 18,
          }),
        ],
      }),
    ],
  });
}

export function makeDocxTable(headers: string[], rows: string[][]): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: headers.map((h) => makeDocxCell(h, true, true)),
      }),
      ...rows.map(
        (row) =>
          new TableRow({
            children: row.map((cell) => makeDocxCell(cell, false, false)),
          })
      ),
    ],
  });
}

export function docxHeading(
  text: string,
  level: (typeof HeadingLevel)[keyof typeof HeadingLevel]
): Paragraph {
  return new Paragraph({
    text,
    heading: level,
    spacing: { before: 260, after: 120 },
  });
}

export function docxPara(
  text: string,
  opts?: { bold?: boolean; mono?: boolean; size?: number }
): Paragraph {
  return new Paragraph({
    spacing: { after: 100 },
    children: [
      new TextRun({
        text,
        bold: opts?.bold ?? false,
        font: opts?.mono ? 'Consolas' : undefined,
        size: opts?.size ?? 20,
      }),
    ],
  });
}
