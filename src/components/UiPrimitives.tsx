import React, { useEffect, useState } from 'react';
import { X, AlertTriangle, CheckCircle2, Info, AlertCircle } from 'lucide-react';
import type { ToastMessage } from '../types';

export const DEFAULT_CREST_URL = '/assets/aistudio/1000070230_305b42ef.jpg';
export const CAMPUS_HERO_URL = '/assets/aistudio/1000122166_4c255888.png';
export const DEFAULT_SCHOOL_ADDRESS = 'Raza Nagar, Berma, Babhandih, Palamu, Jharkhand, 822110';

export const SchoolLogo: React.FC<{
  hasCustomLogo?: boolean;
  logoVersion?: number;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'print';
  className?: string;
}> = ({ hasCustomLogo, logoVersion = 1, size = 'md', className = '' }) => {
  const [customFailed, setCustomFailed] = useState(false);
  const [defaultFailed, setDefaultFailed] = useState(false);

  useEffect(() => {
    setCustomFailed(false);
  }, [hasCustomLogo, logoVersion]);

  const sizeClass =
    size === 'sm'
      ? 'w-9 h-9'
      : size === 'lg'
      ? 'w-16 h-16'
      : size === 'xl'
      ? 'w-28 h-28'
      : size === 'print'
      ? 'w-[74px] h-[74px]'
      : 'w-11 h-11';

  const imgSrc =
    hasCustomLogo && !customFailed
      ? `/api/media/school-logo?v=${logoVersion}`
      : DEFAULT_CREST_URL;

  if (defaultFailed) {
    return (
      <div
        className={`${sizeClass} rounded-full bg-[#0F2438] text-[#D8B467] flex items-center justify-center font-display font-bold text-sm border border-[#1C4770] shrink-0 ${className}`}
        aria-label="KGN Academy BERMA logo"
      >
        KGN
      </div>
    );
  }

  return (
    <img
      src={imgSrc}
      alt="KGN Academy Official School Logo"
      referrerPolicy="no-referrer"
      className={`${sizeClass} rounded-full object-contain bg-white border border-slate-200 p-0.5 shrink-0 select-none ${className}`}
      onError={() => {
        if (hasCustomLogo && !customFailed) {
          setCustomFailed(true);
        } else {
          setDefaultFailed(true);
        }
      }}
    />
  );
};

/**
 * Zero-pill semantic status text (clean, unboxed typography with accessible contrast).
 */
export const StatusText: React.FC<{ status: string; className?: string }> = ({
  status,
  className = '',
}) => {
  const normalized = (status || '').toUpperCase();
  const styles: Record<string, { label: string; color: string }> = {
    ACTIVE: { label: 'Active', color: 'text-emerald-700' },
    ENROLLED: { label: 'Enrolled', color: 'text-emerald-700' },
    PROMOTED: { label: 'Promoted', color: 'text-sky-700' },
    INACTIVE: { label: 'Inactive', color: 'text-slate-500' },
    REMOVED: { label: 'Removed', color: 'text-red-700' },
    ALUMNI: { label: 'Alumni', color: 'text-slate-600' },
    WITHDRAWN: { label: 'Withdrawn', color: 'text-slate-500' },
    PASS: { label: 'Pass', color: 'text-emerald-700 font-semibold' },
    FAIL: { label: 'Fail', color: 'text-red-700 font-semibold' },
    ABSENT: { label: 'Absent', color: 'text-amber-700 font-semibold' },
    DRAFT: { label: 'Draft', color: 'text-slate-600' },
    SUBMITTED: { label: 'Submitted', color: 'text-amber-700' },
    APPROVED: { label: 'Approved', color: 'text-blue-700' },
    PUBLISHED: { label: 'Published', color: 'text-emerald-700 font-semibold' },
    NOT_ENTERED: { label: 'Pending', color: 'text-slate-400' },
    OPEN: { label: 'Open', color: 'text-blue-700' },
    LOCKED: { label: 'Locked', color: 'text-slate-600' },
    ARCHIVED: { label: 'Archived', color: 'text-slate-500' },
    HALF_YEARLY: { label: 'Half-Yearly Exam', color: 'text-[#0B2239]' },
    SECOND_EXAM: { label: 'Second Exam', color: 'text-[#15803D]' },
    ANNUAL: { label: 'Annual Exam', color: 'text-slate-900 font-semibold' },
  };
  const cfg = styles[normalized] ?? { label: status, color: 'text-slate-600' };
  return (
    <span className={`text-xs font-medium whitespace-nowrap ${cfg.color} ${className}`}>
      {cfg.label}
    </span>
  );
};

export function formatExamTypeLabel(examType: string, full = false): string {
  switch (examType) {
    case 'HALF_YEARLY':
      return full ? 'Half-Yearly Examination' : 'Half-Yearly Exam';
    case 'SECOND_EXAM':
      return full ? 'Second Examination' : 'Second Exam';
    case 'ANNUAL':
      return full ? 'Annual Examination' : 'Annual Exam';
    default:
      return examType;
  }
}

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, maxWidthClass = 'max-w-2xl', children }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-2.5 sm:p-4 overflow-y-auto no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="berma-modal-title"
    >
      <div
        className={`w-full ${maxWidthClass} bg-white border border-slate-200 rounded-lg shadow-xl my-auto max-h-[92vh] sm:max-h-[90vh] flex flex-col`}
      >
        <div className="flex items-start justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-200 shrink-0">
          <div className="min-w-0">
            <h2 id="berma-modal-title" className="text-sm sm:text-base font-semibold text-slate-900 truncate">
              {title}
            </h2>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-md hover:bg-slate-100 transition-colors shrink-0"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-4 py-4 sm:px-6 sm:py-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  warning?: string;
  confirmLabel?: string;
  secondaryAction?: { label: string; onClick: () => void };
  tone?: 'danger' | 'primary';
  loading?: boolean;
}> = ({
  open,
  onClose,
  onConfirm,
  title,
  message,
  warning,
  confirmLabel = 'Confirm',
  secondaryAction,
  tone = 'primary',
  loading = false,
}) => {
  if (!open) return null;
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidthClass="max-w-md">
      <div className="space-y-4">
        <p className="text-sm text-slate-600 leading-relaxed">{message}</p>
        {warning && (
          <div className="flex items-start gap-2.5 p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 leading-relaxed">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{warning}</span>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
          {secondaryAction && (
            <button
              type="button"
              onClick={secondaryAction.onClick}
              disabled={loading}
              className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 transition-colors whitespace-nowrap"
            >
              {secondaryAction.label}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`px-4 py-2 text-xs font-medium text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-50 ${
              tone === 'danger'
                ? 'bg-red-700 hover:bg-red-800'
                : 'bg-[#143554] hover:bg-[#0F2438]'
            }`}
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
};

export const EmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div className="py-12 px-6 text-center bg-white border border-slate-200 rounded-lg">
    <p className="text-sm font-semibold text-slate-900">{title}</p>
    <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">{description}</p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#143554] rounded-md hover:bg-[#0F2438] transition-colors whitespace-nowrap"
      >
        {actionLabel}
      </button>
    )}
  </div>
);

export const PageHeader: React.FC<{
  title: string;
  description?: string;
  actions?: React.ReactNode;
}> = ({ title, description, actions }) => (
  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4 pb-4 sm:pb-5 mb-4 sm:mb-6 border-b border-slate-200 no-print">
    <div className="min-w-0">
      <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
      {description && <p className="text-xs sm:text-sm text-slate-500 mt-1">{description}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">{actions}</div>}
  </div>
);

export const ToastContainer: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <div
      className="fixed bottom-3 left-3 right-3 sm:bottom-5 sm:left-auto sm:right-5 z-[60] flex flex-col gap-2 sm:max-w-sm sm:w-full pointer-events-none no-print"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-md border shadow-md text-xs leading-relaxed ${
            t.type === 'success'
              ? 'bg-white border-emerald-200 text-slate-900'
              : t.type === 'error'
              ? 'bg-white border-red-200 text-slate-900'
              : 'bg-white border-slate-200 text-slate-900'
          }`}
        >
          {t.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : t.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          ) : (
            <Info className="w-4 h-4 text-[#143554] shrink-0 mt-0.5" />
          )}
          <span className="flex-1">{t.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="text-slate-400 hover:text-slate-700 shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};

export const inputClass =
  'w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#143554]/20 focus:border-[#143554] transition-colors disabled:bg-slate-50 disabled:text-slate-500';

export const labelClass = 'block text-xs font-medium text-slate-700 mb-1.5';

export const primaryBtnClass =
  'inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] sm:min-h-0 text-xs font-medium text-white bg-[#0B2239] rounded-md hover:bg-[#123557] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D] focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50';

export const greenBtnClass =
  'inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] sm:min-h-0 text-xs font-semibold text-white bg-[#15803D] rounded-md hover:bg-[#166534] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D] focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50';

export const secondaryBtnClass =
  'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] sm:min-h-0 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B2239]/30 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50';
