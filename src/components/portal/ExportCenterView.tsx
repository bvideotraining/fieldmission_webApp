import { useMemo, useState } from 'react';
import {
  Briefcase,
  CalendarRange,
  ClipboardList,
  Clock,
  Download,
  FileSpreadsheet,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type {
  AppLocale,
  AttendanceEvent,
  DepartmentRecord,
  MissionRecord,
  MissionStatus,
  RoleAccessTier,
  ShiftScheduleRecord,
  UserRecord,
  WorkerCategoryCode,
  WorkerCategoryPolicy,
} from '../../types';
import { STATUS_LABELS, t } from '../../i18n';
import { queryAttendanceByDateRange } from '../../firestoreRepo';
import { buildShiftComplianceReportData } from '../../shiftCompliance';
import { exportAttendanceLedgerToXlsx } from '../../exportAttendanceXlsx';
import { exportMissionsRegisteredToXlsx } from '../../exportMissionsXlsx';
import {
  exportAnomaliesToXlsx,
  exportShiftComplianceToXlsx,
} from '../../exportReportsXlsx';
import {
  exportAnomaliesToCsv,
  exportAttendanceToCsv,
  exportMissionsToCsv,
  exportShiftComplianceToCsv,
} from '../../exportCsv';

interface ExportCenterViewProps {
  locale: AppLocale;
  actor: Pick<UserRecord, 'id' | 'role'> & { accessTier?: RoleAccessTier };
  attendance: AttendanceEvent[];
  missions: MissionRecord[];
  users: UserRecord[];
  categories: WorkerCategoryPolicy[];
  departments: DepartmentRecord[];
  shiftSchedules: ShiftScheduleRecord[];
}

export function ExportCenterView({
  locale,
  actor,
  attendance,
  missions,
  users,
  categories,
  departments,
  shiftSchedules,
}: ExportCenterViewProps) {
  const copy = t(locale);
  const isAr = locale === 'ar';

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [managerFilter, setManagerFilter] = useState('ALL');
  const [employeeFilter, setEmployeeFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | WorkerCategoryCode>('ALL');
  const [missionStatusFilter, setMissionStatusFilter] = useState<'ALL' | MissionStatus>('ALL');

  const [remoteAttendance, setRemoteAttendance] = useState<AttendanceEvent[] | null>(null);
  const [loadingRange, setLoadingRange] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.code, c])), [categories]);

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

  const fromIso = fromDate ? `${fromDate}T00:00:00.000Z` : undefined;
  const toIso = toDate ? `${toDate}T23:59:59.999Z` : undefined;

  const handleFetchRange = async () => {
    setLoadingRange(true);
    setFeedback(null);
    try {
      const res = await queryAttendanceByDateRange(actor, {
        fromIso,
        toIso,
        pageSize: 200,
      });
      setRemoteAttendance(res.items);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Unable to fetch date range from database.'
      );
    } finally {
      setLoadingRange(false);
    }
  };

  const activeAttendanceSource = remoteAttendance ?? attendance;

  const filteredAttendance = useMemo(() => {
    return activeAttendanceSource.filter((ev) => {
      const emp = userMap.get(ev.userId);
      if (deptFilter !== 'ALL' && (emp?.departmentCode ?? '').toUpperCase() !== deptFilter.toUpperCase()) {
        return false;
      }
      if (managerFilter !== 'ALL') {
        const effMgr = ev.managerId ?? emp?.managerId ?? '';
        if (effMgr !== managerFilter) return false;
      }
      if (employeeFilter !== 'ALL' && ev.userId !== employeeFilter) return false;
      if (categoryFilter !== 'ALL' && ev.workerCategory !== categoryFilter) return false;
      if (fromIso && ev.recordedAtServer < fromIso) return false;
      if (toIso && ev.recordedAtServer > toIso) return false;
      return true;
    });
  }, [
    activeAttendanceSource,
    userMap,
    deptFilter,
    managerFilter,
    employeeFilter,
    categoryFilter,
    fromIso,
    toIso,
  ]);

  const filteredMissions = useMemo(() => {
    return missions.filter((m) => {
      const emp = userMap.get(m.employeeId);
      if (deptFilter !== 'ALL' && (emp?.departmentCode ?? '').toUpperCase() !== deptFilter.toUpperCase()) {
        return false;
      }
      if (managerFilter !== 'ALL' && m.managerId !== managerFilter) return false;
      if (employeeFilter !== 'ALL' && m.employeeId !== employeeFilter) return false;
      if (categoryFilter !== 'ALL' && emp?.workerCategory !== categoryFilter) return false;
      if (missionStatusFilter !== 'ALL' && m.status !== missionStatusFilter) return false;
      if (fromIso && m.scheduledStartAt < fromIso) return false;
      if (toIso && m.scheduledStartAt > toIso) return false;
      return true;
    });
  }, [
    missions,
    userMap,
    deptFilter,
    managerFilter,
    employeeFilter,
    categoryFilter,
    missionStatusFilter,
    fromIso,
    toIso,
  ]);

  const filteredAnomalies = useMemo(
    () =>
      filteredAttendance.filter(
        (ev) =>
          ev.syncState === 'FLAGGED' ||
          ev.isMockLocation ||
          (Array.isArray(ev.anomalyFlags) && ev.anomalyFlags.length > 0) ||
          ev.weather.isSevereAlert ||
          ev.accuracyM > 150
      ),
    [filteredAttendance]
  );

  const shiftReport = useMemo(
    () =>
      buildShiftComplianceReportData({
        attendance: filteredAttendance,
        users,
        shiftSchedules,
        departments,
      }),
    [filteredAttendance, users, shiftSchedules, departments]
  );

  const runXlsxExport = async (key: string, fn: () => Promise<void>) => {
    if (busyKey) return;
    setFeedback(null);
    setBusyKey(key);
    try {
      await fn();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const datasets = [
    {
      id: 'attendance',
      icon: ClipboardList,
      title: isAr ? 'سجل الحضور والطقس الموثق' : 'Attendance & Weather Ledger',
      description: isAr
        ? 'يتضمن تفاصيل الحضور والانصراف، الإحداثيات داخل مصر، حالات الطقس، الورديات، وقرارات المراجعة.'
        : 'Includes GPS check-ins/outs, Egypt geofence verification, verified weather cells, shift deltas, and review statuses.',
      count: filteredAttendance.length,
      unit: isAr ? 'سجل' : 'events',
      onXlsx: () =>
        runXlsxExport('att-xlsx', () =>
          exportAttendanceLedgerToXlsx({
            rows: filteredAttendance,
            locale,
            userMap,
            catMap,
          })
        ),
      onCsv: () =>
        exportAttendanceToCsv({
          rows: filteredAttendance,
          locale,
          userMap,
          catMap,
        }),
    },
    {
      id: 'missions',
      icon: Briefcase,
      title: isAr ? 'سجل المهام الميدانية' : 'Registered Field Missions',
      description: isAr
        ? 'المهام المعينة للموظفين مع الأولوية والوجهة وسجل انتقالات الحالة (Sheet 1 + Transition Log).'
        : 'Assigned field missions with geofence radius, status lifecycle, manager ownership, and transition audit trail.',
      count: filteredMissions.length,
      unit: isAr ? 'مهمة' : 'missions',
      onXlsx: () =>
        runXlsxExport('msn-xlsx', () =>
          exportMissionsRegisteredToXlsx({
            rows: filteredMissions,
            locale,
            userMap,
            catMap,
          })
        ),
      onCsv: () =>
        exportMissionsToCsv({
          rows: filteredMissions,
          locale,
          userMap,
          catMap,
        }),
    },
    {
      id: 'shifts',
      icon: Clock,
      title: isAr ? 'تقرير الالتزام بالورديات والإضافي' : 'Shift Compliance & Overtime Report',
      description: isAr
        ? 'ملخص نسب الالتزام وإجمالي دقائق التأخير والإضافي لكل موظف بتوقيت القاهرة.'
        : 'Per-employee compliance rates, total late/early-leave minutes, and overtime totals in Africa/Cairo.',
      count: shiftReport.summaryRows.length,
      unit: isAr ? 'موظف' : 'staff rows',
      onXlsx: () =>
        runXlsxExport('shift-xlsx', () =>
          exportShiftComplianceToXlsx({
            summaryRows: shiftReport.summaryRows,
            detailRows: shiftReport.detailRows,
            locale,
            dateRangeLabel: fromDate || toDate ? `${fromDate || '…'} → ${toDate || '…'}` : 'ALL',
          })
        ),
      onCsv: () =>
        exportShiftComplianceToCsv({
          summaryRows: shiftReport.summaryRows,
          detailRows: shiftReport.detailRows,
          locale,
        }),
    },
    {
      id: 'anomalies',
      icon: ShieldAlert,
      title: isAr ? 'تدقيق الشذوذ والمواقع الوهمية' : 'Flagged Anomaly & Spoofing Audit',
      description: isAr
        ? 'الأحداث المرصودة لموقع GPS وهمي، انحراف الساعة، التنقل غير المنطقي، والطقس القاسي مع حالة المراجعة.'
        : 'Events flagged for mock GPS, clock skew, impossible travel, low GPS accuracy, or severe weather plus review notes.',
      count: filteredAnomalies.length,
      unit: isAr ? 'حدث مرصود' : 'flagged',
      onXlsx: () =>
        runXlsxExport('anom-xlsx', () =>
          exportAnomaliesToXlsx({
            rows: filteredAnomalies,
            locale,
            userMap,
          })
        ),
      onCsv: () =>
        exportAnomaliesToCsv({
          rows: filteredAnomalies,
          locale,
          userMap,
        }),
    },
  ];

  return (
    <div className="space-y-5">
      {/* Shared Scope Filters */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {isAr ? 'نطاق البيانات الموحد للتصدير' : 'Unified Export Scope Filters'}
            </h2>
            <p className="text-xs text-slate-500">
              {isAr
                ? 'تُصدر ملفات Excel و CSV بترميز UTF-8 ودعم كامل للعربية (RTL).'
                : 'Workbooks and RFC-4180 CSVs export with UTF-8 BOM and RTL/LTR localization.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loadingRange}
              onClick={handleFetchRange}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#0F4C81] hover:bg-[#EDF4FA] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingRange ? 'animate-spin' : ''}`} />
              {isAr ? 'جلب النطاق من السحابة' : 'Fetch Date Range from DB'}
            </button>
            {remoteAttendance !== null && (
              <button
                type="button"
                onClick={() => setRemoteAttendance(null)}
                className="text-xs font-medium text-slate-500 hover:underline"
              >
                {isAr ? 'البيانات المحمّلة' : 'Use Synced'}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
            <CalendarRange className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full bg-transparent text-xs focus:outline-none"
              aria-label={isAr ? 'من تاريخ' : 'From date'}
            />
          </div>

          <div className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
            <CalendarRange className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full bg-transparent text-xs focus:outline-none"
              aria-label={isAr ? 'إلى تاريخ' : 'To date'}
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
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="ALL">{isAr ? 'كل الموظفين' : 'All Employees'}</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {isAr ? u.fullNameAr : u.fullNameEn} ({u.employeeCode})
              </option>
            ))}
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | WorkerCategoryCode)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="ALL">{copy.allCategories}</option>
            {categories.map((c) => (
              <option key={c.code} value={c.code}>
                {isAr ? c.nameAr : c.nameEn}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs">
          <div className="flex items-center gap-2">
            <label className="text-slate-500">
              {isAr ? 'حالة المهام:' : 'Mission Status:'}
            </label>
            <select
              value={missionStatusFilter}
              onChange={(e) => setMissionStatusFilter(e.target.value as 'ALL' | MissionStatus)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
            >
              <option value="ALL">{isAr ? 'الكل' : 'All'}</option>
              {(Object.keys(STATUS_LABELS) as Array<keyof typeof STATUS_LABELS>)
                .filter((s) => s !== 'STANDBY')
                .map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s][locale]}
                  </option>
                ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => {
              setFromDate('');
              setToDate('');
              setDeptFilter('ALL');
              setManagerFilter('ALL');
              setEmployeeFilter('ALL');
              setCategoryFilter('ALL');
              setMissionStatusFilter('ALL');
            }}
            className="text-xs font-medium text-[#0F4C81] hover:underline"
          >
            {isAr ? 'إعادة ضبط الفلاتر' : 'Reset Filters'}
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-[#B91C1C]">
          {feedback}
        </div>
      )}

      {/* 4 Dataset Export Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {datasets.map((ds) => {
          const Icon = ds.icon;
          const isBusy = Boolean(busyKey && busyKey.startsWith(ds.id.slice(0, 3)));
          return (
            <div
              key={ds.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EDF4FA] text-[#0F4C81]">
                      <Icon className="h-4 w-4" />
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900">{ds.title}</h3>
                  </div>
                  <span className="shrink-0 font-mono text-xs font-semibold text-slate-700 tabular-nums">
                    {ds.count} {ds.unit}
                  </span>
                </div>
                <p className="mt-2.5 text-xs leading-relaxed text-slate-500">{ds.description}</p>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3.5">
                <button
                  type="button"
                  disabled={ds.count === 0 || Boolean(busyKey)}
                  onClick={ds.onXlsx}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F4C81] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0B3A63] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  {isBusy ? (isAr ? 'جاري التصدير...' : 'Exporting...') : copy.exportExcel}
                </button>
                <button
                  type="button"
                  disabled={ds.count === 0}
                  onClick={ds.onCsv}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  {copy.exportCsv}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
