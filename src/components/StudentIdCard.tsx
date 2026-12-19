import React from 'react';
import { formatDate } from '../lib/api';
import type { IdCardStudentOverride, IdCardTemplateConfig, StudentRecord } from '../types';
import { ProtectedImage } from './ProtectedImage';
import { SchoolLogo } from './UiPrimitives';

export const DEFAULT_ID_CARD_TEMPLATE: IdCardTemplateConfig = {
  templateVersion: 2,
  headerTitle: 'KGN ACADEMY',
  headerSubtitle: 'BABHANDIH · STUDENT ID',
  validThru: '',
  idLabel: 'Adm No',
  principalTitle: 'Principal',
  footerText: '',
  defaultAddress: '',
  applyDefaultAddressToAll: false,
  headerBg: '#1B1E24',
  headerTextColor: '#FFFFFF',
  subtitleColor: '#D8B467',
  accentColor: '#DC2626',
  cardBg: '#FFFFFF',
  nameColor: '#000000',
  showIdNo: true,
  showClassRoll: true,
  showBloodGroup: true,
  showGuardian: true,
  showPhone: true,
  showDob: false,
  showAddress: false,
  showValidThru: false,
  showPrincipalSign: true,
  showBarcode: false,
};

/**
 * Generates deterministic high-contrast barcode bar widths & offsets
 * (used only when barcode is explicitly enabled in Master ID).
 */
export function buildBarcodeSegments(code: string): Array<{ x: number; w: number }> {
  const clean = (code || 'KGN000').toUpperCase();
  const bars: Array<{ x: number; w: number }> = [];
  let cursor = 0;

  bars.push({ x: cursor, w: 2 });
  cursor += 3.5;
  bars.push({ x: cursor, w: 1 });
  cursor += 2.5;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    const p1 = (ch % 3) + 1;
    const p2 = ((ch >> 2) % 2) + 1;
    const p3 = ((ch >> 4) % 3) + 1;
    const g1 = ((ch >> 1) % 2) + 1.2;
    const g2 = ((ch >> 3) % 2) + 1.2;

    bars.push({ x: cursor, w: p1 });
    cursor += p1 + g1;
    bars.push({ x: cursor, w: p2 });
    cursor += p2 + g2;
    bars.push({ x: cursor, w: p3 });
    cursor += p3 + 1.6;
  }

  bars.push({ x: cursor, w: 2 });
  cursor += 3;
  bars.push({ x: cursor, w: 1.5 });
  cursor += 2.5;

  return bars;
}

interface StudentIdCardProps {
  student: StudentRecord;
  template: IdCardTemplateConfig;
  override?: IdCardStudentOverride;
  hasCustomLogo?: boolean;
  hasPrincipalSignature?: boolean;
  logoVersion?: number;
  mediaVersion?: number;
}

export const StudentIdCard: React.FC<StudentIdCardProps> = ({
  student,
  template,
  override,
  hasCustomLogo = false,
  hasPrincipalSignature = false,
  logoVersion = 1,
  mediaVersion = 1,
}) => {
  const accent = template.accentColor || '#DC2626';
  const headerBg = template.headerBg || '#1B1E24';
  const headerTextColor = template.headerTextColor || '#FFFFFF';
  const subtitleColor = template.subtitleColor || '#D8B467';
  const cardBg = template.cardBg || '#FFFFFF';
  const nameColor = template.nameColor || '#000000';
  const idLabel = (template.idLabel || 'Adm No').trim();
  const principalTitle = (template.principalTitle || 'Principal').trim();

  const defaultSubtitle = [
    student.class_name || 'Student',
    student.section_name ? `Sec ${student.section_name}` : '',
    student.current_roll_number !== null && student.current_roll_number !== undefined
      ? `Roll ${student.current_roll_number}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
    .toUpperCase();

  const subtitle = (override?.customSubtitle || defaultSubtitle).toUpperCase();
  const validThru = override?.validThru || template.validThru || '';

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
      value: validThru || '-',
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

  const isDense = infoRows.length >= 6;
  const isVeryDense = infoRows.length >= 7;
  const barcodeCode = student.admission_number || student.student_code || 'KGN';
  const barcodeBars = buildBarcodeSegments(barcodeCode);
  const lastBar = barcodeBars[barcodeBars.length - 1];
  const barcodeWidth = lastBar ? lastBar.x + lastBar.w : 100;

  return (
    <article
      className="id-card-sheet relative w-full max-w-[264px] mx-auto rounded-xl overflow-hidden border border-slate-300 shadow-sm flex flex-col justify-between select-none print:shadow-none print:rounded-none print:border-slate-400"
      style={{ minHeight: '420px', backgroundColor: cardBg }}
    >
      {/* Top Dark Header + Geometric Diagonal Wave */}
      <div className="relative">
        <div
          className="pt-3.5 pb-12 px-3.5 text-center flex flex-col items-center relative z-10"
          style={{ backgroundColor: headerBg }}
        >
          <div className="w-8 h-1 rounded-full bg-white/15 mb-2" aria-hidden="true" />
          <div className="w-10 h-10 rounded-full bg-white p-0.5 shadow-sm ring-1 ring-amber-300/60 flex items-center justify-center">
            <SchoolLogo
              hasCustomLogo={hasCustomLogo}
              logoVersion={logoVersion}
              size="sm"
              className="w-9 h-9 border-0"
            />
          </div>
          <h3
            className="font-display text-[13px] font-extrabold tracking-wider uppercase mt-1.5 leading-tight break-words max-w-full"
            style={{ color: headerTextColor }}
          >
            {template.headerTitle || 'KGN ACADEMY'}
          </h3>
          {template.headerSubtitle && (
            <p
              className="text-[8.5px] font-semibold tracking-[0.16em] uppercase mt-0.5 leading-tight"
              style={{ color: subtitleColor }}
            >
              {template.headerSubtitle}
            </p>
          )}
        </div>

        {/* Diagonal Layered Ribbon Wave */}
        <svg
          viewBox="0 0 264 60"
          preserveAspectRatio="none"
          className="w-full h-12 -mt-9 relative z-10 block"
          aria-hidden="true"
        >
          <polygon points="0,28 145,14 264,2 264,22 140,40 0,52" fill={accent} opacity="0.65" />
          <polygon points="0,39 150,22 264,7 264,20 142,45 0,58" fill={accent} />
          <polygon points="0,54 145,42 264,18 264,60 0,60" fill={cardBg} />
        </svg>

        {/* Centered Circular Student Photo */}
        <div className="relative z-20 -mt-[62px] flex justify-center">
          <div
            className="w-[82px] h-[82px] rounded-full bg-white p-[3px] shadow-md overflow-hidden"
            style={{ boxShadow: `0 0 0 3px ${accent}, 0 6px 14px rgba(15,23,42,0.18)` }}
          >
            <div className="w-full h-full rounded-full overflow-hidden bg-slate-100">
              <ProtectedImage
                src={`/api/media/students/${student.id}`}
                alt={student.full_name}
                hasImage={Boolean(student.has_photo)}
                version={mediaVersion}
                className="w-full h-full object-cover"
                placeholderClassName="w-full h-full flex flex-col items-center justify-center bg-slate-100 text-slate-400"
                placeholderLabel="Photo"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Middle Body: Single-Color Student Name + Subtitle + Student Details */}
      <div
        className="px-4 pt-1.5 pb-1 flex-1 flex flex-col items-center text-center"
        style={{ backgroundColor: cardBg }}
      >
        <h4
          className="font-display text-[14.5px] font-extrabold uppercase tracking-wide leading-tight break-words max-w-full"
          style={{ color: nameColor }}
        >
          {student.full_name || 'STUDENT'}
        </h4>
        <p className="text-[8.5px] font-semibold uppercase tracking-[0.14em] text-slate-500 mt-0.5 leading-snug">
          {subtitle}
        </p>

        {/* Aligned Key : Value Grid */}
        <div
          className={`w-full max-w-[222px] mx-auto mt-2 text-left leading-tight ${
            isVeryDense
              ? 'space-y-[2px] text-[9px]'
              : isDense
              ? 'space-y-[2.5px] text-[9.5px]'
              : 'space-y-[4px] text-[10px]'
          }`}
        >
          {infoRows.map((row) => (
            <div key={row.label} className="grid grid-cols-[54px_8px_1fr] items-baseline">
              <span className="font-medium text-slate-500 truncate">{row.label}</span>
              <span className="text-slate-400 text-center">:</span>
              <span
                className={`font-semibold text-slate-900 ${
                  row.label === 'Address' ? 'break-words leading-tight' : 'truncate'
                }`}
              >
                {row.value}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom Principal Signature + Accent Strip (+ Optional Barcode) */}
      <div style={{ backgroundColor: cardBg }}>
        {template.showPrincipalSign && (
          <div className="px-4 pb-1.5 pt-1 flex items-end justify-between gap-2">
            <div className="text-left min-w-0">
              {validThru && !template.showValidThru && (
                <p className="text-[8px] font-medium text-slate-500 leading-tight truncate">
                  Session: {validThru}
                </p>
              )}
              {student.admission_number && !template.showIdNo && (
                <p className="text-[8px] font-mono font-semibold text-slate-600 leading-tight truncate">
                  {idLabel}: {student.admission_number}
                </p>
              )}
            </div>
            <div className="text-center shrink-0 w-24">
              <div className="h-7 flex items-end justify-center mb-0.5">
                {hasPrincipalSignature ? (
                  <ProtectedImage
                    src="/api/media/principal-signature"
                    alt="Principal Signature"
                    hasImage={true}
                    version={mediaVersion}
                    variant="signature"
                    className="max-h-7 max-w-[92px] object-contain"
                    placeholderClassName="h-6"
                    placeholderLabel=" "
                  />
                ) : (
                  <span className="text-[7px] text-slate-300 italic">Sign</span>
                )}
              </div>
              <div className="border-t border-slate-700 pt-0.5">
                <p className="text-[8px] font-bold uppercase tracking-wider text-slate-800 leading-none">
                  {principalTitle}
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="h-2.5 w-full" style={{ backgroundColor: accent }} />

        {template.showBarcode && (
          <div className="py-1.5 px-4 flex flex-col items-center justify-center">
            <svg
              viewBox={`0 0 ${barcodeWidth} 22`}
              className="w-32 h-5"
              aria-label={`Barcode ${barcodeCode}`}
            >
              {barcodeBars.map((bar, idx) => (
                <rect key={idx} x={bar.x} y={0} width={bar.w} height={22} fill="#0F172A" />
              ))}
            </svg>
            <p className="font-mono text-[7px] tracking-widest text-slate-500 mt-0.5">
              {barcodeCode}
            </p>
          </div>
        )}

        {template.footerText ? (
          <div className={`${template.showBarcode ? 'pb-1.5 pt-0' : 'py-1.5'} px-3 text-center`}>
            <p className="text-[7.5px] font-semibold tracking-wide text-slate-600 break-words leading-tight">
              {template.footerText}
            </p>
          </div>
        ) : (
          !template.showBarcode && <div className="h-2 w-full" />
        )}
      </div>
    </article>
  );
};
