import React, { useCallback, useEffect, useState } from 'react';
import { Search, RefreshCw } from 'lucide-react';
import { apiRequest, formatDateTime } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { EmptyState, PageHeader, inputClass, secondaryBtnClass } from '../UiPrimitives';

interface LogRow {
  id: number;
  actor_username: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  ip_address: string | null;
  created_at: string;
}

export const ActivityLogsModule: React.FC = () => {
  const { notify } = useAuth();
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (role) qs.set('role', role);
      qs.set('limit', '200');
      const res = await apiRequest<{ logs: LogRow[] }>(`/api/admin/activity-logs?${qs.toString()}`);
      setLogs(res.logs);
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Failed to load activity logs.');
    } finally {
      setLoading(false);
    }
  }, [search, role, notify]);

  useEffect(() => {
    const t = setTimeout(load, 150);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div>
      <PageHeader
        title="Activity Logs"
        description="Chronological audit trail of logins, academic edits, marks approvals, promotions, and exports."
        actions={
          <button type="button" onClick={load} className={secondaryBtnClass}>
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        }
      />

      <div className="bg-white border border-slate-200 rounded-lg p-3.5 mb-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by username, action, or summary..."
            className={`${inputClass} pl-9 py-1.5 text-xs`}
          />
        </div>
        <select
          value={role}
          onChange={(e) => setRole(e.target.value)}
          className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
          aria-label="Filter by role"
        >
          <option value="">All Roles</option>
          <option value="SUPER_ADMIN">Super Admin</option>
          <option value="TEACHER">Teacher</option>
          <option value="STUDENT">Student</option>
          <option value="ANONYMOUS">Anonymous (Failed logins)</option>
        </select>
      </div>

      {loading ? (
        <div className="h-40 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : logs.length === 0 ? (
        <EmptyState
          title="No audit events match"
          description="Try clearing the search query or role filter."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">Timestamp</th>
                  <th className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">Actor</th>
                  <th className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">Action</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTime(l.created_at)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="font-mono text-slate-800">{l.actor_username}</span>
                      <span className="text-slate-300 mx-1.5">·</span>
                      <span className="text-slate-500">{l.actor_role}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                      {l.action}
                    </td>
                    <td className="px-4 py-2.5 text-slate-800">{l.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
