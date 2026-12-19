import React, { useState } from 'react';
import { Database, Check, Copy } from 'lucide-react';

export const AttendanceSetupBanner: React.FC<{
  message: string;
  onRetry: () => void;
}> = ({ message, onRetry }) => {
  const [copied, setCopied] = useState(false);

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText('supabase/attendance_migration.sql');
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-lg p-5 text-amber-950 space-y-3">
      <div className="flex items-start gap-3">
        <Database className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">One-Time Database Setup Required</h3>
          <p className="text-xs leading-relaxed text-amber-900">{message}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-8">
        <button
          type="button"
          onClick={handleCopyPath}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-amber-300 rounded-md hover:bg-amber-100/60 cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copied filename' : 'Copy supabase/attendance_migration.sql'}</span>
        </button>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center px-3 py-1.5 text-xs font-semibold text-white bg-[#0B2239] rounded-md hover:bg-[#123557] cursor-pointer"
        >
          Retry Connection
        </button>
      </div>
    </div>
  );
};
