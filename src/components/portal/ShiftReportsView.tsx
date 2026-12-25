import { useMemo, useState } from 'react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  CalendarRange,
  ChevronRight,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Search,
} from 'lucide-react';
import type {
  AppLocale,
  AttendanceEvent,
  DepartmentRecord,
  RoleAccessTier,
  ShiftComplianceStatus,
  ShiftScheduleRecord,
  UserRecord,
} from '../../types';
import { formatDateTime, t } from '../../i18n';
import { queryAttendanceByDateRange } from '../../firestoreRepo';
import {
  buildShiftComplianceReportData,
  formatShiftStatusLabel,
} from '../../shiftCompliance';
import { exportShiftComplianceToCsv } from '../../exportCsv';
import { exportShiftComplianceToXlsx } from '../../exportReportsXlsx';

interface ShiftReportsViewProps {
  locale: AppLocale;
  actor: Pick<UserRecord, 'id' | 'role'> & { accessTier?: RoleAccessTier };
  attendance: AttendanceEvent[];
  users: UserRecord[];
  departments: DepartmentRecord[];
  shiftSchedules: ShiftScheduleRecord[];
}

type DatePreset = 'ALL' | 'TODAY' | '7D' | '30D' | 'CUSTOM';

const CAIRO_DAY_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function toCairoDayKey(iso: string): string {
  try {
    return CAIRO_DAY_FMT.format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function ShiftReportsView({
  locale,
  actor,
  attendance,
  users,
  departments,
  shiftSchedules,
}: ShiftReportsViewProps) {
  const copy = t(locale);
  const isAr = locale === 'ar';

  const [datePreset, setDatePreset] = useState<DatePreset>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [managerFilter, setManagerFilter] = useState('ALL');
  const [employeeFilter, setEmployeeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ShiftComplianceStatus>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  const [remoteRows, setRemoteRows] = useState<AttendanceEvent[] | null>(null);
  const [remoteCursor, setRemoteCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    null
  );
  const [remoteHasMore, setRemoteHasMore] = useState(false);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);

  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const managerOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const u of users) {
      if (u.managerId) ids.add(u.managerId);
      if (u.role === 'DIRECT_MANAGER' || u.role === 'SUPER_ADMIN') ids.add(u.id);
    }
    return Array.from(ids)
      .map((id) => userMap.get(id))
      .filter((u): u is UserRecord => Boolean(u))
      .sort((a, b) => a.fullNameEn.localeCompare(b.fullNameEn));
  }, [users, userMap]);

  const activeBounds = useMemo((): { fromIso?: string; toIso?: string } => {
    const now = new Date();
    if (datePreset === 'TODAY') {
      const key = CAIRO_DAY_FMT.format(now);
      return { fromIso: `${key}T00:00:00.000Z`, toIso: `${key}T23:59:59.999Z` };
    }
    if (datePreset === '7D') {
      return { fromIso: new Date(now.getTime() - 7 * 86400000).toISOString() };
    }
    if (datePreset === '30D') {
      return { fromIso: new Date(now.getTime() - 30 * 86400000).toISOString() };
    }
    if (datePreset === 'CUSTOM') {
      return {
        fromIso: fromDate ? `${fromDate}T00:00:00.000Z` : undefined,
        toIso: toDate ? `${toDate}T23:59:59.999Z` : undefined,
      };
    }
    return {};
  }, [datePreset, fromDate, toDate]);

  const handleFetchRange = async (append: boolean) => {
    setRemoteLoading(true);
    setRemoteError(null);
    try {
      const res = await queryAttendanceByDateRange(actor, {
        fromIso: activeBounds.fromIso,
        toIso: activeBounds.toIso,
        pageSize: 100,
        cursor: append ? remoteCursor : null,
      });
      setRemoteRows((prev) => {
        if (!append || !prev) return res.items;
        const map = new Map<string, AttendanceEvent>();
        for (const r of prev) map.set(r.id, r);
        for (const r of res.items) map.set(r.id, r);
        return Array.from(map.values()).sort((a, b) =>
          b.recordedAtServer.localeCompare(a.recordedAtServer)
        );
      });
      setRemoteCursor(res.lastCursor);
      setRemoteHasMore(res.hasMore);
    } catch (err) {
      setRemoteError(
        err instanceof Error ? err.message : 'Unable to fetch date range from database.'
      );
    } finally {
      setRemoteLoading(false);
    }
  };

  const sourceEvents = remoteRows ?? attendance;

  const scopedEvents = useMemo(() => {
    const todayKey = datePreset === 'TODAY' ? CAIRO_DAY_FMT.format(new Date()) : null;
    const q = searchQuery.trim().toLowerCase();

    return sourceEvents.filter((ev) => {
      const emp = userMap.get(ev.userId);
      if (deptFilter !== 'ALL' && (emp?.departmentCode ?? '').toUpperCase() !== deptFilter.toUpperCase()) {
        return false;
      }
      if (managerFilter !== 'ALL') {
        const effMgr = ev.managerId ?? emp?.managerId ?? '';
        if (effMgr !== managerFilter) return false;
      }
      if (employeeFilter !== 'ALL' && ev.userId !== employeeFilter) return false;

      if (todayKey) {
        if (toCairoDayKey(ev.recordedAtServer) !== todayKey) return false;
      } else {
        if (activeBounds.fromIso && ev.recordedAtServer < activeBounds.fromIso) return false;
        if (activeBounds.toIso && ev.recordedAtServer > activeBounds.toIso) return false;
      }

      if (q) {
        const hay = [
          emp?.fullNameEn ?? '',
          emp?.fullNameAr ?? '',
          emp?.employeeCode ?? '',
          ev.shiftCode ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [
    sourceEvents,
    userMap,
    deptFilter,
    managerFilter,
    employeeFilter,
    datePreset,
    activeBounds,
    searchQuery,
  ]);

  const report = useMemo(() => {
    const built = buildShiftComplianceReportData({
      attendance: scopedEvents,
      users,
      shiftSchedules,
      departments,
    });
    if (statusFilter === 'ALL') return built;

    const filteredDetails = built.detailRows.filter((d) => d.shiftStatus === statusFilter);
    return buildShiftComplianceReportData({
      attendance: filteredDetails.map((d) => d.event),
      users,
      shiftSchedules,
      departments,
    });
  }, [scopedEvents, users, shiftSchedules, departments, statusFilter]);

  const totals = useMemo(() => {
    let totalEvents = 0;
    let totalLateMin = 0;
    let totalOvertimeMin = 0;
    let totalCompliant = 0;
    let totalScheduled = 0;
    for (const s of report.summaryRows) {
      totalEvents += s.checkIns + s.checkOuts;
      totalLateMin += s.totalLateMinutes;
      totalOvertimeMin += s.totalOvertimeMinutes;
      totalCompliant += s.onTimeCount + s.overtimeCount;
      totalScheduled += s.onTimeCount + s.overtimeCount + s.lateCount + s.earlyLeaveCount;
    }
    const onTimeRatePct =
      totalScheduled > 0 ? Math.round((totalCompliant / totalScheduled) * 100) : 100;
    return { totalEvents, onTimeRatePct, totalLateMin, totalOvertimeMin };
  }, [report.summaryRows]);

  const activeDrilldownUser = useMemo(() => {
    if (report.summaryRows.length === 0) return null;
    if (selectedUserId && report.summaryRows.some((s) => s.userId === selectedUserId)) {
      return selectedUserId;
    }
    return report.summaryRows[0].userId;
  }, [report.summaryRows, selectedUserId]);

  const drilldownRows = useMemo(
    () =>
      activeDrilldownUser
        ? report.detailRows.filter((d) => d.event.userId === activeDrilldownUser)
        : [],
    [report.detailRows, activeDrilldownUser]
  );

  const handleExportXlsx = async () => {
    if (report.summaryRows.length === 0 || exportingXlsx) return;
    setExportError(null);
    setExportingXlsx(true);
    try {
      await exportShiftComplianceToXlsx({
        summaryRows: report.summaryRows,
        detailRows: report.detailRows,
        locale,
        dateRangeLabel: datePreset,
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExportingXlsx(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 divide-x divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white rtl:divide-x-reverse lg:grid-cols-4">
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">
            {isAr ? 'أحداث الورديات المقيمة' : 'Evaluated Events'}
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {totals.totalEvents}
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">
            {isAr ? 'نسبة الالتزام الإجمالية' : 'On-Time Compliance Rate'}
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#15803D] tabular-nums">
            {totals.onTimeRatePct}%
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">
            {isAr ? 'إجمالي دقائق التأخير' : 'Total Late Minutes'}
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#B45309] tabular-nums">
            {totals.totalLateMin}m
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">
            {isAr ? 'إجمالي العمل الإضافي' : 'Total Overtime Minutes'}
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#0F4C81] tabular-nums">
            {totals.totalOvertimeMin}m
          </div>
        </div>
      </div>

      {/* Filters & Export Bar */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'ALL', label: isAr ? 'الكل' : 'All' },
                  { id: 'TODAY', label: isAr ? 'اليوم' : 'Today' },
                  { id: '7D', label: isAr ? '7 أيام' : '7d' },
                  { id: '30D', label: isAr ? '30 يوماً' : '30d' },
                  { id: 'CUSTOM', label: isAr ? 'مخصص' : 'Custom' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDatePreset(opt.id)}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    datePreset === opt.id
                      ? 'bg-white text-[#0F4C81] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {datePreset === 'CUSTOM' && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                <CalendarRange className="h-3.5 w-3.5 text-slate-400" />
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                />
                <span>–</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                />
              </div>
            )}

            <button
              type="button"
              disabled={remoteLoading}
              onClick={() => handleFetchRange(false)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F4C81] hover:bg-[#EDF4FA] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${remoteLoading ? 'animate-spin' : ''}`} />
              {isAr ? 'جلب النطاق من السحابة' : 'Fetch Range'}
            </button>

            {remoteRows !== null && (
              <button
                type="button"
                onClick={() => {
                  setRemoteRows(null);
                  setRemoteCursor(null);
                  setRemoteHasMore(false);
                }}
                className="text-xs font-medium text-slate-500 hover:underline"
              >
                {isAr ? 'البيانات المحمّلة' : 'Use Synced'}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={report.summaryRows.length === 0 || exportingXlsx}
              onClick={handleExportXlsx}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F4C81] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0B3A63] disabled:opacity-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {exportingXlsx
                ? isAr
                  ? 'جاري التصدير...'
                  : 'Exporting...'
                : `${copy.exportExcel} (${report.summaryRows.length})`}
            </button>

            <button
              type="button"
              disabled={report.summaryRows.length === 0}
              onClick={() =>
                exportShiftComplianceToCsv({
                  summaryRows: report.summaryRows,
                  detailRows: report.detailRows,
                  locale,
                })
              }
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {isAr ? 'CSV الملخص' : 'CSV Summary'}
            </button>

            <button
              type="button"
              disabled={report.detailRows.length === 0}
              onClick={() =>
                exportShiftComplianceToCsv({
                  summaryRows: report.summaryRows,
                  detailRows: report.detailRows,
                  locale,
                  includeDetail: true,
                })
              }
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {isAr ? 'CSV التفاصيل' : 'CSV Detail'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5">
          <div className="relative min-w-[200px]">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isAr ? 'بحث بالموظف أو كود الوردية...' : 'Search employee or shift...'}
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pe-3 ps-8 text-xs focus:border-[#0F4C81] focus:outline-none"
            />
          </div>

          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="ALL">{isAr ? 'كل الأقسام' : 'All Departments'}</option>
            {departments.map((d) => (
              <option key={d.id} value={d.code}>
                {isAr ? d.nameAr : d.nameEn}
              </option>
            ))}
          </select>

          <select
            value={managerFilter}
            onChange={(e) => setManagerFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="ALL">{isAr ? 'كل المديرين' : 'All Managers'}</option>
            {managerOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {isAr ? m.fullNameAr : m.fullNameEn}
              </option>
            ))}
          </select>

          <select
            value={employeeFilter}
            onChange={(e) => setEmployeeFilter(e.target.value)}
            className="max-w-[200px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="ALL">{isAr ? 'كل الموظفين' : 'All Employees'}</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {isAr ? u.fullNameAr : u.fullNameEn} ({u.employeeCode})
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ShiftComplianceStatus)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="ALL">{isAr ? 'كل حالات الوردية' : 'All Shift Statuses'}</option>
            <option value="ON_TIME">{isAr ? 'في الموعد' : 'On Time'}</option>
            <option value="LATE">{isAr ? 'متأخر' : 'Late'}</option>
            <option value="EARLY_LEAVE">{isAr ? 'انصراف مبكر' : 'Early Leave'}</option>
            <option value="OVERTIME">{isAr ? 'عمل إضافي' : 'Overtime'}</option>
            <option value="OFF_DAY">{isAr ? 'يوم عطلة' : 'Off Day'}</option>
            <option value="UNSCHEDULED">{isAr ? 'بدون وردية' : 'No Shift'}</option>
          </select>
        </div>
      </div>

      {(remoteError || exportError) && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-[#B91C1C]">
          {remoteError ?? exportError}
        </div>
      )}

      {/* Summary Table + Employee Drill-Down */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {isAr ? 'ملخص الالتزام والورديات لكل موظف' : 'Per-Employee Shift Compliance'}
              </h2>
              <p className="text-[11px] text-slate-500">
                {isAr
                  ? 'انقر على أي صف لعرض سجل الحضور والانصراف الزمني (Africa/Cairo)'
                  : 'Select an employee row to inspect chronological events (Africa/Cairo)'}
              </p>
            </div>
            {remoteHasMore && (
              <button
                type="button"
                disabled={remoteLoading}
                onClick={() => handleFetchRange(true)}
                className="rounded-md border border-[#0F4C81] px-2.5 py-1 text-xs font-medium text-[#0F4C81] hover:bg-[#EDF4FA]"
              >
                {isAr ? 'تحميل المزيد' : 'Load More'}
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                  <th className="px-3 py-2.5 text-start">{isAr ? 'الوردية' : 'Shift'}</th>
                  <th className="px-3 py-2.5 text-end">{isAr ? 'حضور/انصراف' : 'In / Out'}</th>
                  <th className="px-3 py-2.5 text-end">{isAr ? 'التأخير' : 'Late'}</th>
                  <th className="px-3 py-2.5 text-end">{isAr ? 'الإضافي' : 'Overtime'}</th>
                  <th className="px-4 py-2.5 text-end">{isAr ? 'الالتزام' : 'Rate'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {report.summaryRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-500">
                      {copy.noData}
                    </td>
                  </tr>
                ) : (
                  report.summaryRows.map((row) => {
                    const active = activeDrilldownUser === row.userId;
                    return (
                      <tr
                        key={row.userId}
                        onClick={() => setSelectedUserId(row.userId)}
                        className={`cursor-pointer transition-colors ${
                          active ? 'bg-[#EDF4FA]' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1 font-medium text-slate-900">
                            <span>{isAr ? row.employeeNameAr : row.employeeNameEn}</span>
                            <ChevronRight className="h-3 w-3 text-slate-400 rtl:rotate-180" />
                          </div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {row.employeeCode} · {isAr ? row.departmentNameAr : row.departmentNameEn}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">
                          {row.assignedShiftCode ?? '—'}
                        </td>
                        <td className="px-3 py-2.5 text-end font-mono text-slate-700">
                          {row.checkIns} / {row.checkOuts}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-end font-mono ${
                            row.totalLateMinutes > 0
                              ? 'font-semibold text-[#B45309]'
                              : 'text-slate-400'
                          }`}
                        >
                          {row.totalLateMinutes > 0
                            ? `${row.totalLateMinutes}m (${row.lateCount})`
                            : '0m'}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-end font-mono ${
                            row.totalOvertimeMinutes > 0
                              ? 'font-semibold text-[#0F4C81]'
                              : 'text-slate-400'
                          }`}
                        >
                          {row.totalOvertimeMinutes > 0
                            ? `${row.totalOvertimeMinutes}m (${row.overtimeCount})`
                            : '0m'}
                        </td>
                        <td className="px-4 py-2.5 text-end font-mono font-semibold">
                          <span
                            className={
                              row.onTimeRatePct >= 85
                                ? 'text-[#15803D]'
                                : row.onTimeRatePct >= 65
                                  ? 'text-[#B45309]'
                                  : 'text-[#B91C1C]'
                            }
                          >
                            {row.onTimeRatePct}%
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Drilldown Chronological Event Timeline */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-5">
          <div className="border-b border-slate-200 px-4 py-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr ? 'التفاصيل الزمنية للورديات' : 'Shift Event Timeline'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {drilldownRows.length > 0
                ? isAr
                  ? `${drilldownRows[0].employeeNameAr} (${drilldownRows.length})`
                  : `${drilldownRows[0].employeeNameEn} (${drilldownRows.length})`
                : isAr
                  ? 'لا توجد أحداث مختارة'
                  : 'No employee events selected'}
            </p>
          </div>
          <div className="max-h-[540px] divide-y divide-slate-100 overflow-y-auto">
            {drilldownRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">{copy.noData}</div>
            ) : (
              drilldownRows.map((d) => (
                <div key={d.event.id} className="px-4 py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">
                      {d.event.eventType === 'CHECK_IN'
                        ? isAr
                          ? 'تسجيل حضور'
                          : 'Check-In'
                        : isAr
                          ? 'تسجيل انصراف'
                          : 'Check-Out'}
                      {d.shiftCode ? ` · ${d.shiftCode}` : ''}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {formatDateTime(d.event.recordedAtServer, locale)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span
                      className={`font-semibold ${
                        d.shiftStatus === 'LATE' || d.shiftStatus === 'EARLY_LEAVE'
                          ? 'text-[#B45309]'
                          : d.shiftStatus === 'OVERTIME' || d.shiftStatus === 'ON_TIME'
                            ? 'text-[#15803D]'
                            : 'text-slate-600'
                      }`}
                    >
                      {formatShiftStatusLabel(d.shiftStatus, locale, d)}
                    </span>
                    <span className="truncate text-slate-500">
                      {isAr ? d.event.addressLabelAr : d.event.addressLabelEn}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
