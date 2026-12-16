import React from 'react';
import { formatDate, formatNum, formatPercent } from '../lib/api';
import type { ReportCardPayload } from '../types';
import { ProtectedImage } from './ProtectedImage';
import { SchoolLogo, formatExamTypeLabel } from './UiPrimitives';

interface ReportCardSheetProps {
  data: ReportCardPayload;
  mediaVersion?: number;
  logoVersion?: number;
}

/**
 * Official A4 Academic Report Card for KGN Academy (BERMA).
 * Fits cleanly on 1 A4 page and displays both Teacher's Signature and Principal's Signature.
 */
export const ReportCardSheet: React.FC<ReportCardSheetProps> = ({
  data,
  mediaVersion = 1,
  logoVersion = 1,
}) => {
  const { school, examination, student, subjects, summary, gradingScale } = data;
  const classDisplay = student.sectionName
    ? `${student.className} — Section ${student.sectionName}`
    : student.className;

  const examSubtitle = formatExamTypeLabel(examination.examType, true);
  const isDefaultBerma = !school.name || school.name.trim().toUpperCase() === 'BERMA';
  const resultHeaderTitle = isDefaultBerma
    ? 'KGN ACADEMY RESULT'
    : `${school.name.toUpperCase()} RESULT`;
  const schoolSignLabel = isDefaultBerma ? 'KGN Academy' : school.name;

  return (
    <article className="report-card-sheet bg-white text-slate-900 w-full max-w-[210mm] mx-auto border border-slate-300 shadow-sm p-2.5 sm:p-10 print:p-0 print:border-0">
      {/* Outer & Inner Double Institutional Frame */}
      <div className="border-2 border-[#0F2438] p-1 print:p-[2px]">
        <div className="border border-[#B48A3E]/80 p-3 sm:p-7 print:p-4 flex flex-col justify-between min-h-0 sm:min-h-[250mm] print:min-h-[254mm]">
          <div>
            {/* School Header */}
            <header className="flex flex-wrap sm:flex-nowrap print:flex-nowrap items-center justify-between gap-2.5 sm:gap-4 pb-4 sm:pb-5 print:pb-2.5 border-b-2 border-[#0F2438]">
              <SchoolLogo
                hasCustomLogo={school.hasCustomLogo}
                logoVersion={logoVersion}
                size="print"
                className="w-12 h-12 sm:w-[74px] sm:h-[74px] border-slate-300 print:w-[68px] print:h-[68px]"
              />
              <div className="order-last sm:order-none print:order-none w-full sm:w-auto sm:flex-1 text-center px-1 sm:px-2">
                <h1 className="font-display text-xl sm:text-3xl print:text-2xl font-extrabold tracking-tight text-[#0F2438] leading-tight">
                  {resultHeaderTitle}
                </h1>
                {school.subtitle && (
                  <p className="text-[11px] sm:text-xs print:text-[11px] font-medium text-slate-600 mt-0.5">
                    {school.subtitle}
                  </p>
                )}
                {(school.address || school.phone || school.email) && (
                  <p className="text-[10px] sm:text-[11px] print:text-[10px] text-slate-500 mt-1 print:mt-0.5 break-words">
                    {[school.address, school.phone, school.email].filter(Boolean).join('  ·  ')}
                  </p>
                )}
                <div className="mt-2.5 sm:mt-3 pt-2 print:mt-1.5 print:pt-1.5 border-t border-slate-200 inline-block px-3 sm:px-6 max-w-full">
                  <p className="font-display text-xs sm:text-sm print:text-xs font-bold text-[#0F2438] tracking-wide">
                    Official Academic Report Card
                  </p>
                  <p className="text-[11px] sm:text-xs print:text-[11px] text-slate-700 mt-0.5">
                    {examination.name || examSubtitle}
                    <span className="mx-1.5 sm:mx-2 text-slate-400">·</span>
                    Academic Session {examination.academicSessionName}
                  </p>
                </div>
              </div>
              <div className="w-14 h-[68px] sm:w-[82px] sm:h-[102px] print:w-[68px] print:h-[84px] border border-slate-300 bg-slate-50 overflow-hidden shrink-0">
                <ProtectedImage
                  src={`/api/media/students/${student.id}`}
                  alt={`Photograph of ${student.fullName}`}
                  hasImage={student.hasPhoto}
                  version={mediaVersion}
                  className="w-full h-full object-cover"
                  placeholderClassName="w-full h-full flex flex-col items-center justify-center bg-slate-50 text-slate-400 p-1 text-center"
                  placeholderLabel="No Photo"
                />
              </div>
            </header>

            {/* Student Particulars Grid */}
            <section className="mt-4 sm:mt-5 print:mt-2.5 grid grid-cols-2 sm:grid-cols-3 print:grid-cols-3 gap-x-3 sm:gap-x-6 print:gap-x-4 gap-y-2.5 sm:gap-y-3 print:gap-y-1.5 py-3 px-3 sm:py-4 sm:px-4 print:py-2 print:px-3 bg-[#F8FAFC] border border-slate-200 text-xs print:text-[11px]">
              <div className="min-w-0">
                <p className="text-[10px] sm:text-[11px] print:text-[10px] text-slate-500">Student Full Name</p>
                <p className="font-semibold text-slate-900 mt-0.5 text-xs sm:text-[13px] print:text-xs break-words">{student.fullName}</p>
              </div>
              <div>
                <p className="text-[10px] sm:text-[11px] print:text-[10px] text-slate-500">Admission Number</p>
                <p className="font-mono font-medium text-slate-900 mt-0.5 tabular-nums">
                  {student.admissionNumber}
                </p>
              </div>
              <div>
                <p className="text-[10px] sm:text-[11px] print:text-[10px] text-slate-500">Student ID</p>
                <p className="font-mono font-medium text-slate-900 mt-0.5 tabular-nums">
                  {student.studentCode}
                </p>
              </div>
              <div>
                <p className="text-[10px] sm:text-[11px] print:text-[10px] text-slate-500">Class</p>
                <p className="font-semibold text-slate-900 mt-0.5">{classDisplay}</p>
              </div>
              <div>
                <p className="text-[10px] sm:text-[11px] print:text-[10px] text-slate-500">Roll Number</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {student.rollNumber}
                </p>
              </div>
              <div>
                <p className="text-[10px] sm:text-[11px] print:text-[10px] text-slate-500">Class Merit Rank</p>
                <p className="font-mono font-bold text-[#0F2438] mt-0.5 tabular-nums">
                  {summary.meritRank !== null
                    ? `Rank ${summary.meritRank}${summary.classTotalRanked > 0 ? ` of ${summary.classTotalRanked}` : ''}`
                    : '—'}
                </p>
              </div>
              {student.dateOfBirth && (
                <div>
                  <p className="text-[10px] sm:text-[11px] print:text-[10px] text-slate-500">Date of Birth</p>
                  <p className="text-slate-800 mt-0.5">{formatDate(student.dateOfBirth)}</p>
                </div>
              )}
              {student.guardianName && (
                <div className="col-span-2 sm:col-span-2 print:col-span-2 min-w-0">
                  <p className="text-[10px] sm:text-[11px] print:text-[10px] text-slate-500">Parent / Guardian</p>
                  <p className="text-slate-800 mt-0.5 break-words">
                    {student.guardianName}
                    {student.guardianPhone ? ` · ${student.guardianPhone}` : ''}
                  </p>
                </div>
              )}
            </section>

            {/* Subject-wise Marks Table */}
            <section className="mt-4 sm:mt-6 print:mt-2.5">
              <p className="sm:hidden print:hidden text-[10px] text-slate-400 mb-1">
                Swipe table sideways to view all mark columns →
              </p>
              <div className="overflow-x-auto print:overflow-visible">
                <table className="w-full min-w-[540px] sm:min-w-0 print:min-w-0 border-collapse border border-slate-300 text-[11px] sm:text-xs print:text-[11px]">
                <thead>
                  <tr className="bg-[#0F2438] text-white">
                    <th className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-left font-semibold w-10 print:w-8">
                      #
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-left font-semibold">
                      Subject
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right font-semibold w-24 print:w-16">
                      Max Marks
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right font-semibold w-24 print:w-16">
                      Pass Marks
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right font-semibold w-28 print:w-20">
                      Marks Obtained
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right font-semibold w-28 print:w-20">
                      Percentage (100%)
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-center font-semibold w-16 print:w-12">
                      Grade
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-center font-semibold w-20 print:w-14">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {subjects.map((sub, idx) => (
                    <tr key={sub.subjectId} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                      <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 font-mono tabular-nums text-slate-500">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 font-medium text-slate-900">
                        {sub.subjectName}
                        {sub.isOptional && (
                          <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                            (Optional)
                          </span>
                        )}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right font-mono tabular-nums text-slate-700">
                        {formatNum(sub.maxMarks)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right font-mono tabular-nums text-slate-500">
                        {formatNum(sub.passingMarks)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {sub.isAbsent ? 'AB' : formatNum(sub.marksObtained)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right font-mono tabular-nums text-slate-800">
                        {sub.isAbsent ? '0%' : formatPercent(sub.percentage)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-center font-mono font-semibold text-slate-900">
                        {sub.grade}
                      </td>
                      <td
                        className={`border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-center font-semibold ${
                          sub.status === 'PASS'
                            ? 'text-emerald-700'
                            : sub.status === 'ABSENT'
                            ? 'text-amber-700'
                            : 'text-red-700'
                        }`}
                      >
                        {sub.status === 'PASS' ? 'Pass' : sub.status === 'ABSENT' ? 'Absent' : 'Fail'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 font-semibold text-slate-900">
                    <td colSpan={2} className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-left">
                      Grand Total ({subjects.length} {subjects.length === 1 ? 'Subject' : 'Subjects'})
                    </td>
                    <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right font-mono tabular-nums">
                      {formatNum(summary.totalMaxMarks)}
                    </td>
                    <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right text-slate-400">
                      —
                    </td>
                    <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right font-mono font-bold tabular-nums">
                      {formatNum(summary.totalObtainedMarks)}
                    </td>
                    <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-right font-mono font-bold tabular-nums">
                      {formatPercent(summary.overallPercentage)}
                    </td>
                    <td className="border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-center font-mono font-bold">
                      {summary.finalGrade}
                    </td>
                    <td
                      className={`border border-slate-300 px-3 py-2.5 print:px-2 print:py-1.5 text-center font-bold ${
                        summary.passFailStatus === 'PASS' ? 'text-emerald-800' : 'text-red-800'
                      }`}
                    >
                      {summary.passFailStatus === 'PASS' ? 'PASS' : 'FAIL'}
                    </td>
                  </tr>
                </tfoot>
                </table>
              </div>
              <p className="text-[10px] print:text-[9px] text-slate-500 mt-1.5 print:mt-1">
                Subject Percentage Formula: (Marks Obtained / Maximum Marks) × 100. Every subject percentage is calculated out of 100%.
              </p>
            </section>

            {/* Summary Metrics Strip */}
            <section className="mt-4 sm:mt-5 print:mt-2.5 grid grid-cols-2 sm:grid-cols-4 print:grid-cols-4 border border-slate-300 divide-y sm:divide-y-0 sm:divide-x print:divide-y-0 print:divide-x divide-slate-300 text-center">
              <div className="py-3 px-2 print:py-1.5">
                <p className="text-[11px] print:text-[10px] text-slate-500">Total Marks</p>
                <p className="font-mono text-base print:text-sm font-bold text-slate-900 mt-0.5 tabular-nums">
                  {formatNum(summary.totalObtainedMarks)} / {formatNum(summary.totalMaxMarks)}
                </p>
              </div>
              <div className="py-3 px-2 print:py-1.5">
                <p className="text-[11px] print:text-[10px] text-slate-500">Overall Percentage</p>
                <p className="font-mono text-base print:text-sm font-bold text-[#0F2438] mt-0.5 tabular-nums">
                  {formatPercent(summary.overallPercentage)}
                </p>
              </div>
              <div className="py-3 px-2 print:py-1.5">
                <p className="text-[11px] print:text-[10px] text-slate-500">Final Grade &amp; Rank</p>
                <p className="font-mono text-base print:text-sm font-bold text-slate-900 mt-0.5 tabular-nums">
                  {summary.finalGrade}
                  <span className="text-slate-400 font-normal mx-1.5">·</span>
                  {summary.meritRank !== null ? `#${summary.meritRank}` : '—'}
                </p>
              </div>
              <div className="py-3 px-2 print:py-1.5">
                <p className="text-[11px] print:text-[10px] text-slate-500">Final Result</p>
                <p
                  className={`font-display text-base print:text-sm font-bold mt-0.5 ${
                    summary.passFailStatus === 'PASS' ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {summary.passFailStatus === 'PASS' ? 'PASSED' : 'FAILED'}
                </p>
              </div>
            </section>

            {/* Grading Scale Legend */}
            {gradingScale.length > 0 && (
              <section className="mt-5 pt-3 print:mt-2.5 print:pt-2 border-t border-slate-200">
                <p className="text-[10px] font-semibold text-slate-600 mb-1">Grading Scale Reference</p>
                <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[10px] print:text-[9px] text-slate-600 font-mono tabular-nums">
                  {gradingScale.map((g) => (
                    <span key={g.grade}>
                      <strong className="text-slate-800">{g.grade}</strong>: {g.minPercentage}–{g.maxPercentage}%
                      {g.remark ? ` (${g.remark})` : ''}
                    </span>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Footer: Status / Issued, Teacher's Signature & Principal's Signature */}
          <footer className="mt-8 pt-4 print:mt-3 print:pt-2.5 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 print:grid-cols-3 items-end gap-5 print:gap-4">
            <div className="text-[11px] print:text-[10px] text-slate-500 space-y-0.5">
              <p>
                Status:{' '}
                <span className="font-medium text-slate-800">
                  {examination.status === 'PUBLISHED' ? 'Official Published Result' : 'Approved Preview'}
                </span>
              </p>
              <p>
                Issued:{' '}
                <span className="text-slate-700">
                  {examination.publishedAt
                    ? formatDate(examination.publishedAt)
                    : formatDate(new Date().toISOString())}
                </span>
              </p>
            </div>

            <div className="text-center">
              <div className="h-14 print:h-11 flex items-end justify-center pb-1" aria-hidden="true" />
              <div className="border-t border-slate-800 pt-1.5 px-3">
                <p className="text-xs print:text-[11px] font-semibold text-slate-900">
                  Teacher&apos;s Signature
                </p>
                <p className="text-[10px] print:text-[9px] text-slate-500">
                  Class Teacher · {schoolSignLabel}
                </p>
              </div>
            </div>

            <div className="text-center">
              <div className="h-14 print:h-11 flex items-end justify-center pb-1">
                <ProtectedImage
                  src="/api/media/principal-signature"
                  alt="Principal's Official Signature"
                  hasImage={school.hasPrincipalSignature}
                  version={mediaVersion}
                  variant="signature"
                  className="max-h-12 print:max-h-10 max-w-[170px] object-contain"
                  placeholderClassName="h-10 flex items-end justify-center"
                  placeholderLabel=" "
                />
              </div>
              <div className="border-t border-slate-800 pt-1.5 px-3">
                <p className="text-xs print:text-[11px] font-semibold text-slate-900">
                  {school.principalTitle || 'Principal'}&apos;s Signature
                </p>
                <p className="text-[10px] print:text-[9px] text-slate-500">{schoolSignLabel}</p>
              </div>
            </div>
          </footer>
        </div>
      </div>
    </article>
  );
};
