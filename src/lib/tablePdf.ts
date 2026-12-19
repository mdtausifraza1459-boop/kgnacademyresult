import { jsPDF } from 'jspdf';
import { DEFAULT_CREST_URL, DEFAULT_SCHOOL_ADDRESS } from '../components/UiPrimitives';

export interface TablePdfColumn {
  header: string;
  width: number; // in mm; total should match printable width (~186mm portrait or ~273mm landscape)
  align?: 'left' | 'right' | 'center';
  bold?: boolean;
  mono?: boolean;
}

export interface TablePdfCell {
  text: string;
  color?: [number, number, number];
  bold?: boolean;
}

export interface InstitutionalTablePdfOptions {
  title: string;
  subtitle?: string;
  schoolAddress?: string;
  hasCustomLogo?: boolean;
  logoVersion?: number;
  filename: string;
  orientation?: 'portrait' | 'landscape';
  columns: TablePdfColumn[];
  rows: Array<Array<string | TablePdfCell>>;
}

interface LoadedLogo {
  dataUrl: string;
  width: number;
  height: number;
}

function safePdfText(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2022/g, '·')
    .replace(/[^\x20-\xFF]/g, ' ')
    .trim();
}

async function fetchLogoPng(url: string): Promise<LoadedLogo | null> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Logo load failed'));
        el.src = objUrl;
      });
      const size = 300;
      const scale = Math.min(1, size / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const w = Math.max(1, Math.round((img.naturalWidth || 100) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || 100) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, w, h);
      return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h };
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    return null;
  }
}

export async function generateInstitutionalTablePdf(
  options: InstitutionalTablePdfOptions
): Promise<jsPDF> {
  const orientation = options.orientation ?? 'portrait';
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4', compress: true });

  const pageW = orientation === 'landscape' ? 297 : 210;
  const pageH = orientation === 'landscape' ? 210 : 297;
  const marginX = 12;
  const contentW = pageW - marginX * 2;
  const bottomLimit = pageH - 14;

  // Normalize column widths proportionally to fit contentW exactly
  const rawTotalW = options.columns.reduce((acc, c) => acc + c.width, 0) || contentW;
  const colWidths = options.columns.map((c) => (c.width / rawTotalW) * contentW);
  const colEdges: number[] = [marginX];
  for (const w of colWidths) {
    colEdges.push(colEdges[colEdges.length - 1] + w);
  }

  const customLogo = options.hasCustomLogo
    ? await fetchLogoPng(`/api/media/school-logo?v=${options.logoVersion ?? 1}`)
    : null;
  const logo = customLogo || (await fetchLogoPng(DEFAULT_CREST_URL));

  const drawPageHeader = () => {
    const topY = 10;
    if (logo) {
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.25);
      doc.setFillColor(255, 255, 255);
      doc.circle(marginX + 6.5, topY + 6.5, 6.8, 'FD');
      doc.addImage(logo.dataUrl, 'PNG', marginX + 0.6, topY + 0.6, 11.8, 11.8, undefined, 'FAST');
    }

    const textStartX = logo ? marginX + 16 : marginX;
    doc.setTextColor(11, 34, 57); // #0B2239
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.text('KGN ACADEMY', textStartX, topY + 4.8);

    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.text(
      safePdfText(options.schoolAddress || DEFAULT_SCHOOL_ADDRESS),
      textStartX,
      topY + 8.8,
      { maxWidth: contentW - 55 }
    );

    doc.setTextColor(21, 128, 61); // #15803D
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.text(safePdfText(options.title), textStartX, topY + 13.2, { maxWidth: contentW - 55 });

    if (options.subtitle) {
      doc.setTextColor(51, 65, 85);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      doc.text(safePdfText(options.subtitle), textStartX, topY + 17, {
        maxWidth: contentW - 45,
      });
    }

    // Right side summary count
    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(`Total: ${options.rows.length}`, pageW - marginX, topY + 5.2, { align: 'right' });

    const dividerY = options.subtitle ? topY + 19.5 : topY + 16.5;
    doc.setDrawColor(11, 34, 57);
    doc.setLineWidth(0.55);
    doc.line(marginX, dividerY, pageW - marginX, dividerY);

    return dividerY + 3.5;
  };

  const drawTableHeader = (y: number): number => {
    const headerH = 7.2;
    doc.setFillColor(11, 34, 57);
    doc.rect(marginX, y, contentW, headerH, 'F');
    doc.setDrawColor(22, 163, 74); // emerald bottom accent
    doc.setLineWidth(0.5);
    doc.line(marginX, y + headerH, pageW - marginX, y + headerH);

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);

    options.columns.forEach((col, i) => {
      const align = col.align || 'left';
      const xStart = colEdges[i];
      const w = colWidths[i];
      const textX =
        align === 'right' ? xStart + w - 2.2 : align === 'center' ? xStart + w / 2 : xStart + 2.2;
      doc.text(safePdfText(col.header), textX, y + 4.7, {
        align,
        maxWidth: Math.max(4, w - 4),
      });
    });

    return y + headerH;
  };

  let curY = drawTableHeader(drawPageHeader());

  const lineH = 3.7;
  options.rows.forEach((row, rowIdx) => {
    const wrappedCells = options.columns.map((col, i) => {
      const rawCell = row[i];
      const cell: TablePdfCell =
        typeof rawCell === 'string' ? { text: rawCell } : rawCell || { text: '' };
      const text = safePdfText(cell.text) || '-';
      const maxW = Math.max(6, colWidths[i] - 4.4);
      doc.setFont('helvetica', cell.bold || col.bold ? 'bold' : 'normal');
      doc.setFontSize(7.5);
      const lines = doc.splitTextToSize(text, maxW) as string[];
      return { cell, lines: lines.length > 0 ? lines : ['-'] };
    });

    const maxLines = Math.max(1, ...wrappedCells.map((c) => c.lines.length));
    const rowH = Math.max(6.4, maxLines * lineH + 3);

    if (curY + rowH > bottomLimit) {
      doc.addPage('a4', orientation);
      curY = drawTableHeader(drawPageHeader());
    }

    if (rowIdx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, curY, contentW, rowH, 'F');
    } else {
      doc.setFillColor(255, 255, 255);
      doc.rect(marginX, curY, contentW, rowH, 'F');
    }

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.rect(marginX, curY, contentW, rowH);
    for (let i = 1; i < colEdges.length - 1; i++) {
      doc.line(colEdges[i], curY, colEdges[i], curY + rowH);
    }

    wrappedCells.forEach(({ cell, lines }, i) => {
      const col = options.columns[i];
      const align = col.align || 'left';
      const xStart = colEdges[i];
      const w = colWidths[i];
      const textX =
        align === 'right' ? xStart + w - 2.2 : align === 'center' ? xStart + w / 2 : xStart + 2.2;

      const rgb = cell.color || [15, 23, 42];
      doc.setTextColor(rgb[0], rgb[1], rgb[2]);
      doc.setFont('helvetica', cell.bold || col.bold ? 'bold' : 'normal');
      doc.setFontSize(7.5);

      const blockH = lines.length * lineH;
      const startTextY = curY + (rowH - blockH) / 2 + 2.7;
      lines.forEach((ln, lineIdx) => {
        doc.text(ln, textX, startTextY + lineIdx * lineH, { align });
      });
    });

    curY += rowH;
  });

  // Page numbers footer
  const totalPages = doc.getNumberOfPages();
  const dateLabel = new Date().toLocaleDateString();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text(`KGN Academy · Printed ${dateLabel}`, marginX, pageH - 6.5);
    doc.text(`Page ${p} of ${totalPages}`, pageW - marginX, pageH - 6.5, { align: 'right' });
  }

  return doc;
}

export async function downloadInstitutionalTablePdf(
  options: InstitutionalTablePdfOptions
): Promise<string> {
  const doc = await generateInstitutionalTablePdf(options);
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = options.filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return options.filename;
}

export async function printTableWithPdfFallback(
  options: InstitutionalTablePdfOptions,
  onAutoPdf?: (filename: string) => void
): Promise<'printed' | 'pdf_downloaded'> {
  let didOpenPrintDialog = false;
  const onBeforePrint = () => {
    didOpenPrintDialog = true;
  };
  window.addEventListener('beforeprint', onBeforePrint, { once: true });

  try {
    window.print();
  } catch {
    // blocked by sandbox
  }

  await new Promise((resolve) => setTimeout(resolve, 450));
  window.removeEventListener('beforeprint', onBeforePrint);

  if (didOpenPrintDialog) {
    return 'printed';
  }

  const filename = await downloadInstitutionalTablePdf(options);
  onAutoPdf?.(filename);
  return 'pdf_downloaded';
}
