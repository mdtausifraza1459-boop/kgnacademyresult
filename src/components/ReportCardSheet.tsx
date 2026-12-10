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
 * Official A4 Academic Report Card for BERMA.
 * Displays ONLY Principal's Signature (no other staff signatures).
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

  return (
    <article className="report-card-sheet bg-white text-slate-900 w-full max-w-[210mm] mx-auto border border-slate-300 shadow-sm p-6 sm:p-10 print:p-6">
      {/* Outer & Inner Double Institutional Frame */}
      <div className="border-2 border-[#0F2438] p-1">
        <div className="border border-[#B48A3E]/80 p-5 sm:p-7 flex flex-col justify-between min-h-[250mm] print:min-h-[260mm]">
          <div>
            {/* School Header */}
            <header className="flex items-center justify-between gap-4 pb-5 border-b-2 border-[#0F2438]">
              <SchoolLogo
                hasCustomLogo={school.hasCustomLogo}
                logoVersion={logoVersion}
                size="print"
                className="border-slate-300"
              />
              <div className="flex-1 text-center px-2">
                <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0F2438]">
                  {school.name || 'BERMA'}
                </h1>
                {school.subtitle && (
                  <p className="text-xs font-medium text-slate-600 mt-0.5">{school.subtitle}</p>
                )}
                {(school.address || school.phone || school.email) && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    {[school.address, school.phone, school.email].filter(Boolean).join('  ·  ')}
                  </p>
                )}
                <div className="mt-3 pt-2 border-t border-slate-200 inline-block px-6">
                  <p className="font-display text-sm font-bold text-[#0F2438] tracking-wide">
                    Official Academic Report Card
                  </p>
                  <p className="text-xs text-slate-700 mt-0.5">
                    {examination.name || examSubtitle}
                    <span className="mx-2 text-slate-400">·</span>
                    Academic Session {examination.academicSessionName}
                  </p>
                </div>
              </div>
              <div className="w-[82px] h-[102px] border border-slate-300 bg-slate-50 overflow-hidden shrink-0">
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
            <section className="mt-5 grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3 py-4 px-4 bg-[#F8FAFC] border border-slate-200 text-xs">
              <div>
                <p className="text-[11px] text-slate-500">Student Full Name</p>
                <p className="font-semibold text-slate-900 mt-0.5 text-[13px]">{student.fullName}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Admission Number</p>
                <p className="font-mono font-medium text-slate-900 mt-0.5 tabular-nums">
                  {student.admissionNumber}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Student ID</p>
                <p className="font-mono font-medium text-slate-900 mt-0.5 tabular-nums">
                  {student.studentCode}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Class</p>
                <p className="font-semibold text-slate-900 mt-0.5">{classDisplay}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Roll Number</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {student.rollNumber}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Class Merit Rank</p>
                <p className="font-mono font-bold text-[#0F2438] mt-0.5 tabular-nums">
                  {summary.meritRank !== null
                    ? `Rank ${summary.meritRank}${summary.classTotalRanked > 0 ? ` of ${summary.classTotalRanked}` : ''}`
                    : '—'}
                </p>
              </div>
              {student.dateOfBirth && (
                <div>
                  <p className="text-[11px] text-slate-500">Date of Birth</p>
                  <p className="text-slate-800 mt-0.5">{formatDate(student.dateOfBirth)}</p>
                </div>
              )}
              {student.guardianName && (
                <div className="col-span-2 sm:col-span-2">
                  <p className="text-[11px] text-slate-500">Parent / Guardian</p>
                  <p className="text-slate-800 mt-0.5">
                    {student.guardianName}
                    {student.guardianPhone ? ` · ${student.guardianPhone}` : ''}
                  </p>
                </div>
              )}
            </section>

            {/* Subject-wise Marks Table */}
            <section className="mt-6">
              <table className="w-full border-collapse border border-slate-300 text-xs">
                <thead>
                  <tr className="bg-[#0F2438] text-white">
                    <th className="border border-slate-300 px-3 py-2.5 text-left font-semibold w-10">
                      #
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 text-left font-semibold">
                      Subject
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 text-right font-semibold w-24">
                      Max Marks
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 text-right font-semibold w-24">
                      Pass Marks
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 text-right font-semibold w-28">
                      Marks Obtained
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 text-right font-semibold w-28">
                      Percentage (100%)
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 text-center font-semibold w-16">
                      Grade
                    </th>
                    <th className="border border-slate-300 px-3 py-2.5 text-center font-semibold w-20">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {subjects.map((sub, idx) => (
                    <tr key={sub.subjectId} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                      <td className="border border-slate-300 px-3 py-2.5 font-mono tabular-nums text-slate-500">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 font-medium text-slate-900">
                        {sub.subjectName}
                        {sub.isOptional && (
                          <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                            (Optional)
                          </span>
                        )}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {formatNum(sub.maxMarks)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 text-right font-mono tabular-nums text-slate-500">
                        {formatNum(sub.passingMarks)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {sub.isAbsent ? 'AB' : formatNum(sub.marksObtained)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 text-right font-mono tabular-nums text-slate-800">
                        {sub.isAbsent ? '0%' : formatPercent(sub.percentage)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 text-center font-mono font-semibold text-slate-900">
                        {sub.grade}
                      </td>
                      <td
                        className={`border border-slate-300 px-3 py-2.5 text-center font-semibold ${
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
                    <td colSpan={2} className="border border-slate-300 px-3 py-2.5 text-left">
                      Grand Total ({subjects.length} {subjects.length === 1 ? 'Subject' : 'Subjects'})
                    </td>
                    <td className="border border-slate-300 px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatNum(summary.totalMaxMarks)}
                    </td>
                    <td className="border border-slate-300 px-3 py-2.5 text-right text-slate-400">
                      —
                    </td>
                    <td className="border border-slate-300 px-3 py-2.5 text-right font-mono font-bold tabular-nums">
                      {formatNum(summary.totalObtainedMarks)}
                    </td>
                    <td className="border border-slate-300 px-3 py-2.5 text-right font-mono font-bold tabular-nums">
                      {formatPercent(summary.overallPercentage)}
                    </td>
                    <td className="border border-slate-300 px-3 py-2.5 text-center font-mono font-bold">
                      {summary.finalGrade}
                    </td>
                    <td
                      className={`border border-slate-300 px-3 py-2.5 text-center font-bold ${
                        summary.passFailStatus === 'PASS' ? 'text-emerald-800' : 'text-red-800'
                      }`}
                    >
                      {summary.passFailStatus === 'PASS' ? 'PASS' : 'FAIL'}
                    </td>
                  </tr>
                </tfoot>
              </table>
              <p className="text-[10px] text-slate-500 mt-1.5">
                Subject Percentage Formula: (Marks Obtained / Maximum Marks) × 100. Every subject percentage is calculated out of 100%.
              </p>
            </section>

            {/* Summary Metrics Strip */}
            <section className="mt-5 grid grid-cols-2 sm:grid-cols-4 border border-slate-300 divide-y sm:divide-y-0 sm:divide-x divide-slate-300 text-center">
              <div className="py-3 px-2">
                <p className="text-[11px] text-slate-500">Total Marks</p>
                <p className="font-mono text-base font-bold text-slate-900 mt-0.5 tabular-nums">
                  {formatNum(summary.totalObtainedMarks)} / {formatNum(summary.totalMaxMarks)}
                </p>
              </div>
              <div className="py-3 px-2">
                <p className="text-[11px] text-slate-500">Overall Percentage</p>
                <p className="font-mono text-base font-bold text-[#0F2438] mt-0.5 tabular-nums">
                  {formatPercent(summary.overallPercentage)}
                </p>
              </div>
              <div className="py-3 px-2">
                <p className="text-[11px] text-slate-500">Final Grade &amp; Rank</p>
                <p className="font-mono text-base font-bold text-slate-900 mt-0.5 tabular-nums">
                  {summary.finalGrade}
                  <span className="text-slate-400 font-normal mx-1.5">·</span>
                  {summary.meritRank !== null ? `#${summary.meritRank}` : '—'}
                </p>
              </div>
              <div className="py-3 px-2">
                <p className="text-[11px] text-slate-500">Final Result</p>
                <p
                  className={`font-display text-base font-bold mt-0.5 ${
                    summary.passFailStatus === 'PASS' ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {summary.passFailStatus === 'PASS' ? 'PASSED' : 'FAILED'}
                </p>
              </div>
            </section>

            {/* Grading Scale Legend */}
            {gradingScale.length > 0 && (
              <section className="mt-5 pt-3 border-t border-slate-200">
                <p className="text-[10px] font-semibold text-slate-600 mb-1.5">Grading Scale Reference</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-600 font-mono tabular-nums">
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

          {/* Footer: ONLY Principal's Signature (no other staff signatures) */}
          <footer className="mt-10 pt-6 border-t border-slate-200 flex items-end justify-between gap-6">
            <div className="text-[11px] text-slate-500 space-y-0.5">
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

            <div className="text-center min-w-[200px]">
              <div className="h-16 flex items-end justify-center pb-1">
                <ProtectedImage
                  src="/api/media/principal-signature"
                  alt="Principal's Official Signature"
                  hasImage={school.hasPrincipalSignature}
                  version={mediaVersion}
                  variant="signature"
                  className="max-h-14 max-w-[190px] object-contain"
                  placeholderClassName="h-12 flex items-end justify-center"
                  placeholderLabel=" "
                />
              </div>
              <div className="border-t border-slate-800 pt-1.5 px-4">
                <p className="text-xs font-semibold text-slate-900">
                  {school.principalTitle || 'Principal'}&apos;s Signature
                </p>
                <p className="text-[10px] text-slate-500">{school.name || 'BERMA'}</p>
              </div>
            </div>
          </footer>
        </div>
      </div>
    </article>
  );
};
