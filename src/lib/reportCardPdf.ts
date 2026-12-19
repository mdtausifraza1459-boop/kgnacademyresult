import { jsPDF } from 'jspdf';
import { formatDate, formatNum, formatPercent, getAuthToken } from './api';
import type { ReportCardPayload } from '../types';
import { DEFAULT_CREST_URL, formatExamTypeLabel } from '../components/UiPrimitives';

interface LoadedImage {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

function pdfSafeText(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2022/g, '·')
    .replace(/[^\x20-\xFF]/g, ' ')
    .trim();
}

async function fetchImageAsPng(url: string, withAuth: boolean): Promise<LoadedImage | null> {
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
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image load failed'));
        el.src = objectUrl;
      });
      const maxDim = 600;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const w = Math.max(1, Math.round((img.naturalWidth || 100) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || 100) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, w, h);
      return {
        dataUrl: canvas.toDataURL('image/png'),
        format: 'PNG',
        width: w,
        height: h,
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

function drawFittedImage(
  doc: jsPDF,
  img: LoadedImage,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  mode: 'contain' | 'cover' = 'contain'
): void {
  const ratio = img.width / img.height;
  const boxRatio = boxW / boxH;
  let drawW = boxW;
  let drawH = boxH;
  if (mode === 'contain') {
    if (ratio > boxRatio) {
      drawH = boxW / ratio;
    } else {
      drawW = boxH * ratio;
    }
  } else {
    if (ratio > boxRatio) {
      drawH = boxW / ratio;
    } else {
      drawW = boxH * ratio;
    }
  }
  const dx = boxX + (boxW - drawW) / 2;
  const dy = boxY + (boxH - drawH) / 2;
  doc.addImage(img.dataUrl, img.format, dx, dy, drawW, drawH, undefined, 'FAST');
}

function computePerformanceLabel(card: ReportCardPayload): string {
  const { summary, gradingScale } = card;
  if (summary.passFailStatus === 'FAIL' && summary.overallPercentage < 33) {
    return 'Poor';
  }
  const matched = gradingScale.find(
    (g) => summary.overallPercentage >= g.minPercentage && summary.overallPercentage <= g.maxPercentage
  );
  if (matched?.remark) return matched.remark;
  if (summary.overallPercentage >= 90) return 'Outstanding';
  if (summary.overallPercentage >= 80) return 'Excellent';
  if (summary.overallPercentage >= 70) return 'Very Good';
  if (summary.overallPercentage >= 60) return 'Good';
  if (summary.overallPercentage >= 50) return 'Above Average';
  if (summary.overallPercentage >= 40) return 'Satisfactory';
  return summary.passFailStatus === 'PASS' ? 'Pass' : 'Poor';
}

function computeAcademicRemark(card: ReportCardPayload, failedCount: number): string {
  const { summary } = card;
  if (summary.passFailStatus === 'FAIL' && summary.overallPercentage < 33) {
    return 'Poor academic performance. Immediate improvement is required.';
  }
  if (summary.passFailStatus === 'FAIL') {
    return `Failed in ${failedCount} ${failedCount === 1 ? 'subject' : 'subjects'}. Focused effort is required for improvement.`;
  }
  if (summary.overallPercentage >= 85) {
    return 'Outstanding academic performance. Keep up the excellent work.';
  }
  if (summary.overallPercentage >= 70) {
    return 'Very good academic performance. Keep striving for excellence.';
  }
  if (summary.overallPercentage >= 50) {
    return 'Good academic performance. Steady progress is encouraged.';
  }
  return 'Satisfactory academic performance. Consistent effort will bring better results.';
}

async function renderReportCardPage(
  doc: jsPDF,
  card: ReportCardPayload,
  sharedMedia: {
    logo: LoadedImage | null;
    principalSig: LoadedImage | null;
  }
): Promise<void> {
  const { school, examination, student, subjects, summary, gradingScale } = card;
  const studentPhoto = student.hasPhoto
    ? await fetchImageAsPng(`/api/media/students/${student.id}`, true)
    : null;

  const isDefaultBerma = !school.name || school.name.trim().toUpperCase() === 'BERMA';
  const resultHeaderTitle = pdfSafeText(
    isDefaultBerma ? 'KGN ACADEMY' : school.name.toUpperCase()
  );
  const schoolShortName = pdfSafeText(isDefaultBerma ? 'KGN Academy' : school.name);
  const examSubtitle = pdfSafeText(formatExamTypeLabel(examination.examType, true));
  const classDisplay = pdfSafeText(
    student.sectionName ? `${student.className} - Section ${student.sectionName}` : student.className
  );
  const failedSubjectsCount = subjects.filter((s) => s.status !== 'PASS').length;
  const performanceLabel = pdfSafeText(computePerformanceLabel(card));
  const academicRemark = pdfSafeText(computeAcademicRemark(card, failedSubjectsCount));
  const issuedDateStr = pdfSafeText(
    examination.publishedAt ? formatDate(examination.publishedAt) : formatDate(new Date().toISOString())
  );

  // Outer Navy Frame & Inner Gold Frame (A4 = 210 x 297 mm)
  doc.setDrawColor(15, 36, 56); // #0F2438
  doc.setLineWidth(0.6);
  doc.rect(8, 8, 194, 281);

  doc.setDrawColor(180, 138, 62); // #B48A3E
  doc.setLineWidth(0.3);
  doc.rect(9.4, 9.4, 191.2, 278.2);

  const left = 14;
  const right = 196;
  const contentW = right - left; // 182mm

  // 1. Header
  const logoBox = { x: left, y: 14, w: 18, h: 18 };
  if (sharedMedia.logo) {
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.setFillColor(255, 255, 255);
    doc.circle(logoBox.x + 9, logoBox.y + 9, 9.2, 'FD');
    drawFittedImage(doc, sharedMedia.logo, logoBox.x + 0.6, logoBox.y + 0.6, 16.8, 16.8, 'contain');
  } else {
    doc.setFillColor(15, 36, 56);
    doc.circle(logoBox.x + 9, logoBox.y + 9, 9, 'F');
    doc.setTextColor(216, 180, 103);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('KGN', logoBox.x + 9, logoBox.y + 10.2, { align: 'center' });
  }

  // Student Photo Box (right)
  const photoBox = { x: right - 18, y: 13.5, w: 18, h: 22.5 };
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.rect(photoBox.x, photoBox.y, photoBox.w, photoBox.h, 'FD');
  if (studentPhoto) {
    drawFittedImage(doc, studentPhoto, photoBox.x + 0.4, photoBox.y + 0.4, photoBox.w - 0.8, photoBox.h - 0.8, 'cover');
  } else {
    doc.setTextColor(148, 163, 184);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.text('No Photo', photoBox.x + photoBox.w / 2, photoBox.y + photoBox.h / 2 + 1, {
      align: 'center',
    });
  }

  // Center School Title & Report Subtitle
  const centerX = 105;
  doc.setTextColor(15, 36, 56);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18.5);
  doc.text(resultHeaderTitle, centerX, 19.5, { align: 'center', maxWidth: 118 });

  let headerY = 23.5;
  if (school.subtitle) {
    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.text(pdfSafeText(school.subtitle), centerX, headerY, { align: 'center', maxWidth: 120 });
    headerY += 3.5;
  }

  const contactLine = pdfSafeText([school.address, school.phone, school.email].filter(Boolean).join('  ·  '));
  if (contactLine) {
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    const contactLines = doc.splitTextToSize(contactLine, 122) as string[];
    doc.text(contactLines.slice(0, 2), centerX, headerY, { align: 'center' });
    headerY += Math.min(2, contactLines.length) * 3.1;
  }

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.line(centerX - 42, headerY + 0.8, centerX + 42, headerY + 0.8);
  headerY += 4.5;

  doc.setTextColor(15, 36, 56);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('Official Academic Report Card', centerX, headerY, { align: 'center' });
  headerY += 3.8;

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.text(
    `${pdfSafeText(examination.name) || examSubtitle}  ·  Academic Session ${pdfSafeText(examination.academicSessionName)}`,
    centerX,
    headerY,
    { align: 'center', maxWidth: 125 }
  );

  const headerBottomY = Math.max(43.5, headerY + 3.2);
  doc.setDrawColor(15, 36, 56);
  doc.setLineWidth(0.6);
  doc.line(left, headerBottomY, right, headerBottomY);

  // 2. Student Particulars Box
  const partY = headerBottomY + 3.5;
  const hasThirdRow = Boolean(student.dateOfBirth || student.guardianName);
  const partH = hasThirdRow ? 28.5 : 19.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.rect(left, partY, contentW, partH, 'FD');

  const col1X = left + 3.5;
  const col2X = left + 64;
  const col3X = left + 124;

  const drawParticular = (label: string, value: string, x: number, y: number, maxW: number, bold = true) => {
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.text(label, x, y);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(8.2);
    doc.text(pdfSafeText(value) || '-', x, y + 3.8, { maxWidth: maxW });
  };

  drawParticular('Student Full Name', student.fullName, col1X, partY + 4.3, 57);
  drawParticular('Admission Number', student.admissionNumber, col2X, partY + 4.3, 56);
  drawParticular('Student ID', student.studentCode, col3X, partY + 4.3, 54);

  drawParticular('Class', classDisplay, col1X, partY + 13.3, 57);
  drawParticular('Roll Number', String(student.rollNumber), col2X, partY + 13.3, 56);
  drawParticular(
    'Class Merit Rank',
    summary.meritRank !== null
      ? `Rank ${summary.meritRank}${summary.classTotalRanked > 0 ? ` of ${summary.classTotalRanked}` : ''}`
      : '-',
    col3X,
    partY + 13.3,
    54
  );

  if (hasThirdRow) {
    if (student.dateOfBirth) {
      drawParticular('Date of Birth', formatDate(student.dateOfBirth), col1X, partY + 22.3, 57, false);
    }
    if (student.guardianName) {
      const guardianLine = student.guardianPhone
        ? `${student.guardianName} · ${student.guardianPhone}`
        : student.guardianName;
      drawParticular(
        'Parent / Guardian',
        guardianLine,
        student.dateOfBirth ? col2X : col1X,
        partY + 22.3,
        115,
        false
      );
    }
  }

  // 3. Subject-wise Marks Table
  const tableStartY = partY + partH + 4;
  // Reserve space for bottom block (ACADEMIC REPORT | REMARKS + Reference + Footer)
  const reservedBottomH = gradingScale.length > 0 ? 73 : 66;
  const maxTableY = 282 - reservedBottomH;
  const availableTableH = Math.max(40, maxTableY - tableStartY);
  const totalRowsCount = Math.max(2, subjects.length + 2); // header + subjects + total row
  const rowH = Math.max(5.2, Math.min(7.6, availableTableH / totalRowsCount));
  const tableFontSize = rowH < 6 ? 7.2 : 7.8;

  const colWidths = [10, 72, 24, 26, 32, 18]; // sum = 182
  const colEdges: number[] = [left];
  for (const w of colWidths) {
    colEdges.push(colEdges[colEdges.length - 1] + w);
  }

  const drawCellBorders = (y: number, h: number) => {
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.22);
    doc.rect(left, y, contentW, h);
    for (let i = 1; i < colEdges.length - 1; i++) {
      doc.line(colEdges[i], y, colEdges[i], y + h);
    }
  };

  // Table Header
  let curY = tableStartY;
  doc.setFillColor(15, 36, 56);
  doc.rect(left, curY, contentW, rowH, 'F');
  drawCellBorders(curY, rowH);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(tableFontSize);
  const headerBaseline = curY + rowH / 2 + 1;
  doc.text('#', colEdges[0] + 2.5, headerBaseline);
  doc.text('Subject', colEdges[1] + 2.5, headerBaseline);
  doc.text('Max Marks', colEdges[3] - 2.5, headerBaseline, { align: 'right' });
  doc.text('Marks Obtained', colEdges[4] - 2.5, headerBaseline, { align: 'right' });
  doc.text('Percentage (100%)', colEdges[5] - 2.5, headerBaseline, { align: 'right' });
  doc.text('Grade', (colEdges[5] + colEdges[6]) / 2, headerBaseline, { align: 'center' });
  curY += rowH;

  // Subject Rows
  subjects.forEach((sub, idx) => {
    const isLowMark = sub.isAbsent || sub.marksObtained < 33;
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(left, curY, contentW, rowH, 'F');
    } else {
      doc.setFillColor(255, 255, 255);
      doc.rect(left, curY, contentW, rowH, 'F');
    }

    if (isLowMark) {
      doc.setFillColor(254, 242, 242);
      doc.rect(colEdges[3], curY, colWidths[3], rowH, 'F');
    }

    drawCellBorders(curY, rowH);

    const textY = curY + rowH / 2 + 1;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(tableFontSize);

    doc.setTextColor(100, 116, 139);
    doc.text(String(idx + 1), colEdges[0] + 2.5, textY);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    const subLabel = pdfSafeText(sub.isOptional ? `${sub.subjectName} (Optional)` : sub.subjectName);
    doc.text(subLabel, colEdges[1] + 2.5, textY, { maxWidth: colWidths[1] - 4 });

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(formatNum(sub.maxMarks), colEdges[3] - 2.5, textY, { align: 'right' });

    if (isLowMark) {
      doc.setTextColor(185, 28, 28);
      doc.setFont('helvetica', 'bold');
    } else {
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
    }
    doc.text(sub.isAbsent ? 'AB' : formatNum(sub.marksObtained), colEdges[4] - 2.5, textY, {
      align: 'right',
    });

    if (isLowMark) {
      doc.setTextColor(185, 28, 28);
      doc.setFont('helvetica', 'bold');
    } else {
      doc.setTextColor(30, 41, 59);
      doc.setFont('helvetica', 'normal');
    }
    doc.text(sub.isAbsent ? '0%' : formatPercent(sub.percentage), colEdges[5] - 2.5, textY, {
      align: 'right',
    });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(isLowMark ? 185 : 15, isLowMark ? 28 : 23, isLowMark ? 28 : 42);
    doc.text(pdfSafeText(sub.grade), (colEdges[5] + colEdges[6]) / 2, textY, { align: 'center' });

    curY += rowH;
  });

  // Table Total Row
  doc.setFillColor(241, 245, 249);
  doc.rect(left, curY, contentW, rowH, 'F');
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.22);
  doc.rect(left, curY, contentW, rowH);
  for (let i = 2; i < colEdges.length - 1; i++) {
    doc.line(colEdges[i], curY, colEdges[i], curY + rowH);
  }

  const totalTextY = curY + rowH / 2 + 1;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(tableFontSize);
  doc.text(
    `Total (${subjects.length} ${subjects.length === 1 ? 'Subject' : 'Subjects'})`,
    left + 2.5,
    totalTextY
  );
  doc.text(formatNum(summary.totalMaxMarks), colEdges[3] - 2.5, totalTextY, { align: 'right' });
  doc.text(formatNum(summary.totalObtainedMarks), colEdges[4] - 2.5, totalTextY, {
    align: 'right',
  });
  doc.text(formatPercent(summary.overallPercentage), colEdges[5] - 2.5, totalTextY, {
    align: 'right',
  });
  doc.text(pdfSafeText(summary.finalGrade), (colEdges[5] + colEdges[6]) / 2, totalTextY, {
    align: 'center',
  });

  curY += rowH;

  // 4. ACADEMIC REPORT | REMARKS Structured Summary Block
  const summaryTopY = curY + 4.5;
  const halfW = contentW / 2; // 91mm
  const midX = left + halfW;
  const headerStripH = 5.8;
  const metricRowH = 5.5;
  const metricRows = [
    {
      label: 'Grand Total',
      val: formatNum(summary.totalObtainedMarks),
      ref: formatNum(summary.totalMaxMarks),
      valColor: [15, 23, 42] as const,
    },
    {
      label: 'Overall %',
      val: formatPercent(summary.overallPercentage),
      ref: '100%',
      valColor: [15, 23, 42] as const,
    },
    {
      label: 'Subjects Failed',
      val: String(failedSubjectsCount),
      ref: String(subjects.length),
      valColor:
        failedSubjectsCount > 0 ? ([185, 28, 28] as const) : ([4, 120, 87] as const),
    },
    {
      label: 'Overall Grade',
      val: pdfSafeText(summary.finalGrade),
      ref: '-',
      valColor: [15, 23, 42] as const,
    },
    {
      label: 'Performance',
      val: performanceLabel,
      ref: '-',
      valColor: [15, 23, 42] as const,
    },
    {
      label: 'Final Result & Rank',
      val: summary.passFailStatus === 'PASS' ? 'PASSED' : 'FAILED',
      ref: summary.meritRank !== null ? `#${summary.meritRank}` : '-',
      valColor:
        summary.passFailStatus === 'PASS' ? ([4, 120, 87] as const) : ([185, 28, 28] as const),
    },
  ];
  const reportGridH = metricRows.length * metricRowH;

  // Top Header Strips
  doc.setFillColor(241, 245, 249);
  doc.rect(left, summaryTopY, contentW, headerStripH, 'F');
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.3);
  doc.line(left, summaryTopY + headerStripH, right, summaryTopY + headerStripH);
  doc.line(midX, summaryTopY, midX, summaryTopY + headerStripH + reportGridH);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.text('ACADEMIC REPORT', left + halfW / 2, summaryTopY + 3.9, { align: 'center' });
  doc.text('REMARKS', midX + halfW / 2, summaryTopY + 3.9, { align: 'center' });

  // Left: ACADEMIC REPORT rows
  const acCol1 = left + 45;
  const acCol2 = acCol1 + 23;
  let acY = summaryTopY + headerStripH;

  metricRows.forEach((m, i) => {
    if (i < metricRows.length - 1) {
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.2);
      doc.line(left, acY + metricRowH, midX, acY + metricRowH);
    }
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.line(acCol1, acY, acCol1, acY + metricRowH);
    doc.line(acCol2, acY, acCol2, acY + metricRowH);

    const rowBaseline = acY + metricRowH / 2 + 1;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(30, 41, 59);
    doc.text(m.label, left + 2.5, rowBaseline);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(m.valColor[0], m.valColor[1], m.valColor[2]);
    doc.text(m.val, (acCol1 + acCol2) / 2, rowBaseline, { align: 'center', maxWidth: 21 });

    doc.setFont('helvetica', i === metricRows.length - 1 ? 'bold' : 'normal');
    doc.setTextColor(i === metricRows.length - 1 ? 15 : 71, i === metricRows.length - 1 ? 23 : 85, i === metricRows.length - 1 ? 42 : 105);
    doc.text(m.ref, (acCol2 + midX) / 2, rowBaseline, { align: 'center', maxWidth: 21 });

    acY += metricRowH;
  });

  // Right: REMARKS + Principal & Class Teacher signatures
  const remarksBodyTop = summaryTopY + headerStripH;
  const remarksBodyBottom = remarksBodyTop + reportGridH;
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  const remarkLines = doc.splitTextToSize(academicRemark, halfW - 7) as string[];
  doc.text(remarkLines.slice(0, 3), midX + 3.5, remarksBodyTop + 4.5);

  const sigLineY = remarksBodyBottom - 5.8;
  const sigLeftX1 = midX + 5;
  const sigLeftX2 = midX + halfW / 2 - 3;
  const sigRightX1 = midX + halfW / 2 + 3;
  const sigRightX2 = right - 5;

  if (sharedMedia.principalSig) {
    drawFittedImage(
      doc,
      sharedMedia.principalSig,
      (sigLeftX1 + sigLeftX2) / 2 - 14,
      sigLineY - 9,
      28,
      8.2,
      'contain'
    );
  }

  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.25);
  doc.line(sigLeftX1, sigLineY, sigLeftX2, sigLineY);
  doc.line(sigRightX1, sigLineY, sigRightX2, sigLineY);

  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.text(
    pdfSafeText(school.principalTitle || 'Principal'),
    (sigLeftX1 + sigLeftX2) / 2,
    sigLineY + 3.5,
    { align: 'center' }
  );
  doc.text('Class Teacher', (sigRightX1 + sigRightX2) / 2, sigLineY + 3.5, { align: 'center' });

  // Reference & System Note Bar
  const refBarTop = remarksBodyBottom;
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.3);
  doc.line(left, refBarTop, right, refBarTop);

  let refCursorY = refBarTop + 3.8;
  if (gradingScale.length > 0) {
    const scaleText = pdfSafeText(
      `Reference: Grades: ${gradingScale
        .map((g) => `${g.grade} = ${g.minPercentage}-${g.maxPercentage}%`)
        .join(', ')}`
    );
    const scaleLines = doc.splitTextToSize(scaleText, contentW - 6) as string[];
    doc.setTextColor(30, 41, 59);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.6);
    doc.text(scaleLines.slice(0, 2), left + 2.5, refCursorY);
    refCursorY += Math.min(2, scaleLines.length) * 3.1;
  }

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.3);
  doc.text('This result is system-generated for academic record display.', left + 2.5, refCursorY);

  const summaryBoxBottom = refCursorY + 2.6;
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.3);
  doc.rect(left, summaryTopY, contentW, summaryBoxBottom - summaryTopY);

  // 5. Certification & Seal Footer
  const footerY = Math.max(summaryBoxBottom + 6, 275.5);
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.8);
  doc.text('Certification', left, footerY);

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  const statusLabel = examination.status === 'PUBLISHED' ? 'Official Published Result' : 'Approved Preview';
  doc.text(`${statusLabel} · Issued: ${issuedDateStr}`, left, footerY + 3.6);

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.text('(Sign & Seal)', right, footerY, { align: 'right' });

  doc.setTextColor(15, 36, 56);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.text(schoolShortName, right, footerY + 3.6, { align: 'right' });
}

export async function generateReportCardsPdfDocument(
  cards: ReportCardPayload[],
  logoVersion = 1
): Promise<jsPDF> {
  if (cards.length === 0) {
    throw new Error('No report card data available to export.');
  }
  const firstSchool = cards[0].school;
  const [customLogo, defaultLogo, principalSig] = await Promise.all([
    firstSchool.hasCustomLogo
      ? fetchImageAsPng(`/api/media/school-logo?v=${logoVersion}`, false)
      : Promise.resolve(null),
    fetchImageAsPng(DEFAULT_CREST_URL, false),
    firstSchool.hasPrincipalSignature
      ? fetchImageAsPng('/api/media/principal-signature', true)
      : Promise.resolve(null),
  ]);

  const sharedMedia = {
    logo: customLogo || defaultLogo,
    principalSig,
  };

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  for (let i = 0; i < cards.length; i++) {
    if (i > 0) {
      doc.addPage('a4', 'portrait');
    }
    await renderReportCardPage(doc, cards[i], sharedMedia);
  }

  return doc;
}

export function buildReportCardPdfFilename(cards: ReportCardPayload[]): string {
  if (cards.length === 1) {
    const c = cards[0];
    const cleanName = c.student.fullName.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
    const cleanExam = (c.examination.name || 'Result').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
    return `KGN_Academy_${cleanName || 'Student'}_${cleanExam}.pdf`;
  }
  const cls = cards[0]?.student.className?.replace(/[^a-z0-9]+/gi, '_') || 'Class';
  return `KGN_Academy_Report_Cards_${cls}_${cards.length}_Students.pdf`;
}

export async function downloadReportCardsPdf(
  cards: ReportCardPayload[],
  logoVersion = 1
): Promise<string> {
  const doc = await generateReportCardsPdfDocument(cards, logoVersion);
  const filename = buildReportCardPdfFilename(cards);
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

export async function printReportCardsWithFallback(
  cards: ReportCardPayload[],
  logoVersion = 1,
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
    // Blocked by iframe sandbox or browser restriction
  }

  await new Promise((resolve) => setTimeout(resolve, 450));
  window.removeEventListener('beforeprint', onBeforePrint);

  if (didOpenPrintDialog) {
    return 'printed';
  }

  // Fallback when window.print() is blocked (e.g., inside iframe / mobile WebView)
  const filename = await downloadReportCardsPdf(cards, logoVersion);
  onAutoPdf?.(filename);
  return 'pdf_downloaded';
}
