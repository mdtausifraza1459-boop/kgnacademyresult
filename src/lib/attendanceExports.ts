import {
  downloadInstitutionalTablePdf,
  printTableWithPdfFallback,
  type InstitutionalTablePdfOptions,
  type TablePdfCell,
  type TablePdfColumn,
} from './tablePdf';

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatAttendanceStatus(status: string | null | undefined): string {
  switch ((status || '').toUpperCase()) {
    case 'PRESENT':
      return 'Present';
    case 'ABSENT':
      return 'Absent';
    case 'LATE':
      return 'Late';
    case 'HALF_DAY':
      return 'Half Day';
    case 'LEAVE':
      return 'Leave';
    default:
      return 'Not Marked';
  }
}

function statusPdfColor(status: string | null | undefined): [number, number, number] {
  switch ((status || '').toUpperCase()) {
    case 'PRESENT':
      return [21, 128, 61]; // emerald-700
    case 'ABSENT':
      return [185, 28, 28]; // red-700
    case 'LATE':
      return [180, 83, 9]; // amber-700
    case 'HALF_DAY':
      return [29, 78, 216]; // blue-700
    case 'LEAVE':
      return [109, 40, 217]; // violet-700
    default:
      return [100, 116, 139];
  }
}

function neutralizeFormula(str: string): string {
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function renderExcelCell(val: string | number | null | undefined, styleId?: string): string {
  const styleAttr = styleId ? ` ss:StyleID="${styleId}"` : '';
  if (typeof val === 'number' && Number.isFinite(val)) {
    return `<Cell${styleAttr}><Data ss:Type="Number">${val}</Data></Cell>`;
  }
  const safe = val === null || val === undefined ? '' : neutralizeFormula(String(val));
  return `<Cell${styleAttr}><Data ss:Type="String">${escapeXml(safe)}</Data></Cell>`;
}

/**
 * Generates and downloads a styled Microsoft Excel Workbook (.xls SpreadsheetML XML)
 * without external vulnerable spreadsheet dependencies. Opens natively in Excel,
 * LibreOffice Calc, and Google Sheets with KGN Academy navy/green styling.
 */
export function downloadExcelSheet(params: {
  filename: string;
  sheetName: string;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
}): void {
  const safeSheet = escapeXml(params.sheetName.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Report');
  const colWidths = params.headers.map((h, i) => {
    const maxLen = params.rows.reduce((max, r) => Math.max(max, String(r[i] ?? '').length), h.length);
    return Math.min(260, Math.max(70, (maxLen + 3) * 6.5));
  });

  const colDefs = colWidths.map((w) => `<Column ss:AutoFitWidth="0" ss:Width="${Math.round(w)}"/>`).join('');
  const mergeAcross = Math.max(0, params.headers.length - 1);

  const headerRows = [
    `<Row ss:Height="24"><Cell ss:MergeAcross="${mergeAcross}" ss:StyleID="Brand"><Data ss:Type="String">KGN ACADEMY - BERMA</Data></Cell></Row>`,
    `<Row ss:Height="20"><Cell ss:MergeAcross="${mergeAcross}" ss:StyleID="Title"><Data ss:Type="String">${escapeXml(neutralizeFormula(params.title))}</Data></Cell></Row>`,
    ...(params.subtitle
      ? [`<Row ss:Height="17"><Cell ss:MergeAcross="${mergeAcross}" ss:StyleID="Sub"><Data ss:Type="String">${escapeXml(neutralizeFormula(params.subtitle))}</Data></Cell></Row>`]
      : []),
    `<Row ss:Height="8"/>`,
    `<Row ss:Height="22">${params.headers.map((h) => renderExcelCell(h, 'Header')).join('')}</Row>`,
  ];

  const dataRows = params.rows.map((r, idx) => {
    const styleId = idx % 2 === 1 ? 'AltRow' : 'CellRow';
    return `<Row ss:Height="18">${r.map((cell) => renderExcelCell(cell, styleId)).join('')}</Row>`;
  });

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal"><Font ss:FontName="Calibri" ss:Size="10" ss:Color="#0F172A"/></Style>
  <Style ss:ID="Brand"><Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1" ss:Color="#0B2239"/></Style>
  <Style ss:ID="Title"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#15803D"/></Style>
  <Style ss:ID="Sub"><Font ss:FontName="Calibri" ss:Size="9" ss:Color="#475569"/></Style>
  <Style ss:ID="Header">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#0B2239" ss:Pattern="Solid"/>
   <Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#16A34A"/></Borders>
   <Alignment ss:Vertical="Center"/>
  </Style>
  <Style ss:ID="CellRow">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#0F172A"/>
   <Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/></Borders>
   <Alignment ss:Vertical="Center"/>
  </Style>
  <Style ss:ID="AltRow">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#0F172A"/>
   <Interior ss:Color="#F8FAFC" ss:Pattern="Solid"/>
   <Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/></Borders>
   <Alignment ss:Vertical="Center"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="${safeSheet}">
  <Table>
   ${colDefs}
   ${headerRows.join('\n   ')}
   ${dataRows.join('\n   ')}
  </Table>
 </Worksheet>
</Workbook>`;

  const baseName = params.filename.replace(/\.(xlsx|xls|csv)$/i, '');
  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName}.xls`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export interface BrandMeta {
  schoolAddress?: string;
  hasCustomLogo?: boolean;
  logoVersion?: number;
}

export function buildAttendancePdfOptions(params: {
  title: string;
  subtitle: string;
  filename: string;
  orientation?: 'portrait' | 'landscape';
  columns: TablePdfColumn[];
  rows: Array<Array<string | TablePdfCell>>;
  brand: BrandMeta;
}): InstitutionalTablePdfOptions {
  return {
    title: params.title,
    subtitle: params.subtitle,
    schoolAddress: params.brand.schoolAddress,
    hasCustomLogo: params.brand.hasCustomLogo,
    logoVersion: params.brand.logoVersion,
    filename: params.filename,
    orientation: params.orientation ?? 'portrait',
    columns: params.columns,
    rows: params.rows,
  };
}

export { downloadInstitutionalTablePdf, printTableWithPdfFallback, statusPdfColor };
