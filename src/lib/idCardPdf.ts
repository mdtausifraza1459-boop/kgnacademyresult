import { jsPDF } from 'jspdf';
import { formatDate, getAuthToken } from './api';
import { DEFAULT_CREST_URL } from '../components/UiPrimitives';
import { buildBarcodeSegments } from '../components/StudentIdCard';
import type { IdCardStudentOverride, IdCardTemplateConfig, StudentRecord } from '../types';

interface LoadedPng {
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

function hexToRgb(hex: string, fallback: [number, number, number]): [number, number, number] {
  const clean = (hex || '').replace('#', '').trim();
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) return fallback;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

async function fetchImagePng(
  url: string,
  withAuth: boolean,
  circular = false
): Promise<LoadedPng | null> {
  try {
    const headers: Record<string, string> = {};
    if (withAuth) {
      const token = getAuthToken();
      if (!token) return null;
      headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(url, { headers, cache: 'no-store' });
    if (!res.ok) return null;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode image'));
        el.src = objUrl;
      });
      const size = 280;
      const canvas = document.createElement('canvas');
      if (circular) {
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.clearRect(0, 0, size, size);
        ctx.save();
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();

        const iw = img.naturalWidth || size;
        const ih = img.naturalHeight || size;
        const scale = Math.max(size / iw, size / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        ctx.drawImage(img, (size - dw) / 2, (size - dh) / 2, dw, dh);
        ctx.restore();
        return { dataUrl: canvas.toDataURL('image/png'), width: size, height: size };
      } else {
        const scale = Math.min(1, size / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const w = Math.max(1, Math.round((img.naturalWidth || 100) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || 100) * scale));
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0, w, h);
        return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h };
      }
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    return null;
  }
}

function drawFittedImage(
  doc: jsPDF,
  img: LoadedPng,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
): void {
  const ratio = img.width / img.height;
  const boxRatio = boxW / boxH;
  let drawW = boxW;
  let drawH = boxH;
  if (ratio > boxRatio) {
    drawH = boxW / ratio;
  } else {
    drawW = boxH * ratio;
  }
  const dx = boxX + (boxW - drawW) / 2;
  const dy = boxY + (boxH - drawH) / 2;
  doc.addImage(img.dataUrl, 'PNG', dx, dy, drawW, drawH, undefined, 'FAST');
}

function drawSingleIdCard(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  student: StudentRecord,
  template: IdCardTemplateConfig,
  override: IdCardStudentOverride | undefined,
  logo: LoadedPng | null,
  principalSig: LoadedPng | null,
  photo: LoadedPng | null
): void {
  const headerRgb = hexToRgb(template.headerBg, [27, 30, 36]);
  const headerTextRgb = hexToRgb(template.headerTextColor, [255, 255, 255]);
  const subtitleRgb = hexToRgb(template.subtitleColor, [216, 180, 103]);
  const accentRgb = hexToRgb(template.accentColor, [220, 38, 38]);
  const cardBgRgb = hexToRgb(template.cardBg, [255, 255, 255]);
  const nameRgb = hexToRgb(template.nameColor, [0, 0, 0]);
  const softAccentRgb: [number, number, number] = [
    Math.min(255, accentRgb[0] + 35),
    Math.min(255, accentRgb[1] + 45),
    Math.min(255, accentRgb[2] + 55),
  ];

  // Base card background
  doc.setFillColor(cardBgRgb[0], cardBgRgb[1], cardBgRgb[2]);
  doc.rect(x, y, w, h, 'F');

  // Top dark header area
  const topH = 26;
  doc.setFillColor(headerRgb[0], headerRgb[1], headerRgb[2]);
  doc.rect(x, y, w, topH, 'F');

  // Layered diagonal wave
  doc.setFillColor(softAccentRgb[0], softAccentRgb[1], softAccentRgb[2]);
  doc.triangle(x, y + 23.2, x + w, y + 15.8, x + w, y + 21.2, 'F');
  doc.triangle(x, y + 23.2, x + w, y + 21.2, x, y + 28.8, 'F');

  doc.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.triangle(x, y + 25.4, x + w, y + 17.6, x + w, y + 23.2, 'F');
  doc.triangle(x, y + 25.4, x + w, y + 23.2, x, y + 30.8, 'F');

  // Lower cardBg cut below wave
  doc.setFillColor(cardBgRgb[0], cardBgRgb[1], cardBgRgb[2]);
  doc.triangle(x, y + 30.6, x + w, y + 22.4, x + w, y + 31.2, 'F');
  doc.rect(x, y + 30.6, w, h - 30.6, 'F');

  // Header Logo
  const logoRadius = 4.2;
  const logoCx = x + w / 2;
  const logoCy = y + 6.4;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(216, 180, 103);
  doc.setLineWidth(0.25);
  doc.circle(logoCx, logoCy, logoRadius, 'FD');
  if (logo) {
    doc.addImage(
      logo.dataUrl,
      'PNG',
      logoCx - (logoRadius - 0.45),
      logoCy - (logoRadius - 0.45),
      (logoRadius - 0.45) * 2,
      (logoRadius - 0.45) * 2,
      undefined,
      'FAST'
    );
  }

  // School Header Title & Tagline
  doc.setTextColor(headerTextRgb[0], headerTextRgb[1], headerTextRgb[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text(safePdfText(template.headerTitle || 'KGN ACADEMY').toUpperCase(), logoCx, y + 13.8, {
    align: 'center',
    maxWidth: w - 6,
  });

  if (template.headerSubtitle) {
    doc.setTextColor(subtitleRgb[0], subtitleRgb[1], subtitleRgb[2]);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5);
    doc.text(safePdfText(template.headerSubtitle).toUpperCase(), logoCx, y + 16.6, {
      align: 'center',
      maxWidth: w - 6,
    });
  }

  // Circular Student Photo overlapping wave
  const photoCx = x + w / 2;
  const photoCy = y + 28.4;
  const photoR = 9.2;

  doc.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.circle(photoCx, photoCy, photoR + 1.05, 'F');
  doc.setFillColor(255, 255, 255);
  doc.circle(photoCx, photoCy, photoR + 0.4, 'F');

  if (photo) {
    doc.addImage(
      photo.dataUrl,
      'PNG',
      photoCx - photoR,
      photoCy - photoR,
      photoR * 2,
      photoR * 2,
      undefined,
      'FAST'
    );
  } else {
    doc.setFillColor(241, 245, 249);
    doc.circle(photoCx, photoCy, photoR, 'F');
    doc.setTextColor(148, 163, 184);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.8);
    doc.text('PHOTO', photoCx, photoCy + 0.8, { align: 'center' });
  }

  // Single-color Student Name (solid black by default)
  const nameY = y + 43.2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.6);
  doc.setTextColor(nameRgb[0], nameRgb[1], nameRgb[2]);
  doc.text(safePdfText(student.full_name || 'STUDENT').toUpperCase(), logoCx, nameY, {
    align: 'center',
    maxWidth: w - 6,
  });

  // Class / Sec / Roll Subtitle
  const defaultSub = [
    student.class_name || 'Student',
    student.section_name ? `Sec ${student.section_name}` : '',
    student.current_roll_number !== null && student.current_roll_number !== undefined
      ? `Roll ${student.current_roll_number}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
    .toUpperCase();
  const subText = safePdfText(override?.customSubtitle || defaultSub).toUpperCase();
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.1);
  doc.text(subText, logoCx, y + 46.6, { align: 'center', maxWidth: w - 6 });

  // Student Details (Admission Number only — no STD code)
  const idLabel = safePdfText(template.idLabel || 'Adm No');
  const validVal = override?.validThru || template.validThru;
  const infoRows: Array<{ label: string; value: string }> = [];
  if (template.showIdNo) {
    infoRows.push({
      label: idLabel,
      value: student.admission_number || '-',
    });
  }
  if (template.showClassRoll) {
    infoRows.push({
      label: 'Class',
      value: `${student.class_name || '-'}${student.section_name ? ` - ${student.section_name}` : ''}`,
    });
  }
  if (template.showBloodGroup) {
    infoRows.push({
      label: 'Blood',
      value: override?.bloodGroup?.trim() || '-',
    });
  }
  if (template.showGuardian) {
    infoRows.push({
      label: 'Father',
      value: student.guardian_name?.trim() || '-',
    });
  }
  if (template.showPhone) {
    infoRows.push({
      label: 'Phone',
      value: student.guardian_phone?.trim() || '-',
    });
  }
  if (template.showDob) {
    infoRows.push({
      label: 'D.O.B.',
      value: student.date_of_birth ? formatDate(student.date_of_birth) : '-',
    });
  }
  if (template.showValidThru) {
    infoRows.push({
      label: 'Valid',
      value: validVal || '-',
    });
  }
  if (template.showAddress) {
    const masterAddr = (template.defaultAddress || '').trim();
    const stuAddr = (student.address || '').trim();
    const finalAddress =
      template.applyDefaultAddressToAll && masterAddr
        ? masterAddr
        : stuAddr || masterAddr || '-';
    infoRows.push({
      label: 'Address',
      value: finalAddress,
    });
  }

  // Compute safe bottom layout zone (supports barcode + footerText together)
  const hasFooterText = Boolean(template.footerText?.trim());
  const footerZoneH =
    template.showBarcode && hasFooterText
      ? 12.5
      : template.showBarcode
      ? 9.5
      : hasFooterText
      ? 6.5
      : 3.5;
  const stripeY = y + h - footerZoneH;
  const sigLineY = stripeY - 3.4;
  const detailsTopY = y + 50.8;
  const detailsMaxBottomY = template.showPrincipalSign ? sigLineY - 6.8 : stripeY - 1.5;

  // Estimate total visual lines so Address never gets dropped
  const labelX = x + 5.5;
  const colonX = x + 18;
  const valX = x + 20;
  const maxValW = x + w - 4 - valX;

  const fontSize = infoRows.length >= 7 ? 5.2 : infoRows.length >= 6 ? 5.6 : 6;
  doc.setFontSize(fontSize);
  const preparedRows = infoRows.map((row) => {
    const rawVal = safePdfText(row.value) || '-';
    if (row.label === 'Address') {
      const lines = doc.splitTextToSize(rawVal, maxValW) as string[];
      return { label: row.label, lines: lines.slice(0, 2) };
    }
    return { label: row.label, lines: [rawVal] };
  });
  const totalLines = preparedRows.reduce((sum, r) => sum + r.lines.length, 0);
  const lineStep = Math.max(2.2, Math.min(3.5, (detailsMaxBottomY - detailsTopY) / Math.max(1, totalLines)));

  let rowY = detailsTopY;
  preparedRows.forEach((row) => {
    doc.setFontSize(fontSize);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(safePdfText(row.label), labelX, rowY);
    doc.text(':', colonX, rowY);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    if (row.lines.length > 1) {
      row.lines.forEach((ln, li) => {
        doc.text(ln, valX, rowY + li * (lineStep - 0.15), { maxWidth: maxValW });
      });
      rowY += lineStep * row.lines.length;
    } else {
      doc.text(row.lines[0], valX, rowY, { maxWidth: maxValW });
      rowY += lineStep;
    }
  });

  // Principal Signature Block (above bottom accent stripe)
  if (template.showPrincipalSign) {
    if (validVal && !template.showValidThru) {
      doc.setTextColor(100, 116, 139);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(4.6);
      doc.text(`Session: ${safePdfText(validVal)}`, x + 5, sigLineY + 2.1);
    }

    const sigX1 = x + w - 23;
    const sigX2 = x + w - 4.5;
    if (principalSig) {
      drawFittedImage(doc, principalSig, sigX1 - 1, sigLineY - 6.6, sigX2 - sigX1 + 2, 6);
    }
    doc.setDrawColor(51, 65, 85);
    doc.setLineWidth(0.22);
    doc.line(sigX1, sigLineY, sigX2, sigLineY);

    doc.setTextColor(30, 41, 59);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(4.7);
    doc.text(
      safePdfText(template.principalTitle || 'Principal').toUpperCase(),
      (sigX1 + sigX2) / 2,
      sigLineY + 2.1,
      { align: 'center' }
    );
  }

  // Bottom Horizontal Accent Strip
  doc.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.rect(x, stripeY, w, 2.1, 'F');

  // Optional Barcode and/or Footer Text
  if (template.showBarcode) {
    const barcodeCode = safePdfText(student.admission_number || student.student_code || 'KGN');
    const bars = buildBarcodeSegments(barcodeCode);
    const last = bars[bars.length - 1];
    const totalSvgW = last ? last.x + last.w : 100;
    const drawW = 30;
    const scale = drawW / totalSvgW;
    const barStartX = logoCx - drawW / 2;
    const barY = stripeY + 2.9;
    doc.setFillColor(15, 23, 42);
    for (const b of bars) {
      doc.rect(barStartX + b.x * scale, barY, Math.max(0.18, b.w * scale), 3.3, 'F');
    }
    doc.setTextColor(100, 116, 139);
    doc.setFont('courier', 'normal');
    doc.setFontSize(4.4);
    doc.text(barcodeCode, logoCx, barY + 5, { align: 'center' });
    if (hasFooterText) {
      doc.setTextColor(71, 85, 105);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(4.4);
      doc.text(safePdfText(template.footerText), logoCx, barY + 7.6, {
        align: 'center',
        maxWidth: w - 5,
      });
    }
  } else if (hasFooterText) {
    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(4.8);
    doc.text(safePdfText(template.footerText), logoCx, stripeY + 4.7, {
      align: 'center',
      maxWidth: w - 5,
    });
  }

  // Crisp cutting border
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  doc.rect(x, y, w, h);
}

export async function generateIdCardsPdfDocument(params: {
  students: StudentRecord[];
  template: IdCardTemplateConfig;
  studentMeta: Record<string, IdCardStudentOverride>;
  hasCustomLogo?: boolean;
  hasPrincipalSignature?: boolean;
  logoVersion?: number;
}): Promise<jsPDF> {
  const {
    students,
    template,
    studentMeta,
    hasCustomLogo,
    hasPrincipalSignature,
    logoVersion = 1,
  } = params;
  if (students.length === 0) {
    throw new Error('No students selected for ID Card export.');
  }

  const [customLogo, defaultLogo, principalSig] = await Promise.all([
    hasCustomLogo
      ? fetchImagePng(`/api/media/school-logo?v=${logoVersion}`, false, false)
      : Promise.resolve(null),
    fetchImagePng(DEFAULT_CREST_URL, false, false),
    hasPrincipalSignature || template.showPrincipalSign
      ? fetchImagePng('/api/media/principal-signature', true, false)
      : Promise.resolve(null),
  ]);
  const logo = customLogo || defaultLogo;

  const photoMap = new Map<number, LoadedPng | null>();
  const BATCH = 12;
  for (let i = 0; i < students.length; i += BATCH) {
    const slice = students.slice(i, i + BATCH);
    const loaded = await Promise.all(
      slice.map(async (st) => ({
        id: st.id,
        img: st.has_photo ? await fetchImagePng(`/api/media/students/${st.id}`, true, true) : null,
      }))
    );
    for (const item of loaded) {
      photoMap.set(item.id, item.img);
    }
  }

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });

  const cardW = 56;
  const cardH = 88;
  const gapX = 9;
  const gapY = 7.5;
  const startX = (210 - (cardW * 3 + gapX * 2)) / 2;
  const startY = 12;

  students.forEach((student, idx) => {
    const posInPage = idx % 9;
    if (idx > 0 && posInPage === 0) {
      doc.addPage('a4', 'portrait');
    }
    if (posInPage === 0) {
      doc.setTextColor(100, 116, 139);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.text(
        `${safePdfText(template.headerTitle || 'KGN ACADEMY')} - Official Student ID Cards (Cut along card borders)`,
        105,
        7.5,
        { align: 'center' }
      );
    }

    const col = posInPage % 3;
    const row = Math.floor(posInPage / 3);
    const cx = startX + col * (cardW + gapX);
    const cy = startY + row * (cardH + gapY);

    drawSingleIdCard(
      doc,
      cx,
      cy,
      cardW,
      cardH,
      student,
      template,
      studentMeta[String(student.id)],
      logo,
      principalSig,
      photoMap.get(student.id) || null
    );
  });

  return doc;
}

export async function downloadIdCardsPdf(params: {
  students: StudentRecord[];
  template: IdCardTemplateConfig;
  studentMeta: Record<string, IdCardStudentOverride>;
  hasCustomLogo?: boolean;
  hasPrincipalSignature?: boolean;
  logoVersion?: number;
  filename?: string;
}): Promise<string> {
  const doc = await generateIdCardsPdfDocument(params);
  const defaultName =
    params.students.length === 1
      ? `KGN_ID_Card_${params.students[0].full_name.replace(/[^a-z0-9]+/gi, '_')}.pdf`
      : `KGN_Student_ID_Cards_${params.students.length}_Students.pdf`;
  const filename = params.filename || defaultName;
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return filename;
}

export async function printIdCardsWithFallback(
  params: {
    students: StudentRecord[];
    template: IdCardTemplateConfig;
    studentMeta: Record<string, IdCardStudentOverride>;
    hasCustomLogo?: boolean;
    hasPrincipalSignature?: boolean;
    logoVersion?: number;
  },
  onAutoPdf?: (filename: string) => void
): Promise<'printed' | 'pdf_downloaded'> {
  let didOpen = false;
  const onBefore = () => {
    didOpen = true;
  };
  window.addEventListener('beforeprint', onBefore, { once: true });
  try {
    window.print();
  } catch {
    // blocked by sandbox
  }
  await new Promise((r) => setTimeout(r, 450));
  window.removeEventListener('beforeprint', onBefore);
  if (didOpen) return 'printed';

  const filename = await downloadIdCardsPdf(params);
  onAutoPdf?.(filename);
  return 'pdf_downloaded';
}
