import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  AppLocale,
  AttendanceEvent,
  AttendancePhotoProof,
  AttendanceReviewStatus,
  DepartmentRecord,
  RoleDefinition,
  UserRecord,
} from '../../types';
import { formatDateTime, t } from '../../i18n';
import { getAttendancePhotoProof, reviewAttendanceAnomaly } from '../../firestoreRepo';
import { resolveEffectivePermissions, resolveRoleAccessTier } from '../../permissions';
import { exportAnomaliesToCsv } from '../../exportCsv';
import { exportAnomaliesToXlsx } from '../../exportReportsXlsx';

interface AnomalyReviewViewProps {
  locale: AppLocale;
  authUid: string;
  actor: UserRecord;
  roles: RoleDefinition[];
  attendance: AttendanceEvent[];
  users: UserRecord[];
  departments: DepartmentRecord[];
  onAttendanceUpdated: (updated: AttendanceEvent) => void;
}

type AnomalyFilterTab =
  | 'ALL_FLAGGED'
  | 'PENDING_REVIEW'
  | 'MOCK_LOCATION'
  | 'CLOCK_SKEW'
  | 'IMPOSSIBLE_TRAVEL'
  | 'LOW_ACCURACY'
  | 'SEVERE_WEATHER'
  | 'REVIEWED';

function isEventAnomalous(ev: AttendanceEvent): boolean {
  return (
    ev.syncState === 'FLAGGED' ||
    ev.isMockLocation ||
    (Array.isArray(ev.anomalyFlags) && ev.anomalyFlags.length > 0) ||
    ev.weather.isSevereAlert ||
    ev.accuracyM > 150 ||
    (typeof ev.clockSkewSec === 'number' && Math.abs(ev.clockSkewSec) > 120) ||
    Boolean(ev.reviewStatus && ev.reviewStatus !== 'PENDING')
  );
}

function getReviewStatusTextClass(status: AttendanceReviewStatus | null | undefined): string {
  switch (status) {
    case 'APPROVED':
      return 'text-[#15803D]';
    case 'NEEDS_EXPLANATION':
      return 'text-[#B45309]';
    case 'REJECTED':
      return 'text-[#B91C1C]';
    default:
      return 'text-slate-600';
  }
}

export function AnomalyReviewView({
  locale,
  authUid,
  actor,
  roles,
  attendance,
  users,
  departments,
  onAttendanceUpdated,
}: AnomalyReviewViewProps) {
  const copy = t(locale);
  const isAr = locale === 'ar';

  const [tab, setTab] = useState<AnomalyFilterTab>('ALL_FLAGGED');
  const [searchQuery, setSearchQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [reviewDecision, setReviewDecision] =
    useState<Exclude<AttendanceReviewStatus, 'PENDING'>>('APPROVED');
  const [reviewNote, setReviewNote] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const photoCacheRef = useRef<Map<string, AttendancePhotoProof>>(new Map());
  const [photoState, setPhotoState] = useState<{
    attendanceId: string | null;
    loading: boolean;
    error: string | null;
    photo: AttendancePhotoProof | null;
  }>({
    attendanceId: null,
    loading: false,
    error: null,
    photo: null,
  });

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const deptMap = useMemo(
    () => new Map(departments.map((d) => [d.code.toUpperCase(), d])),
    [departments]
  );

  const accessTier = resolveRoleAccessTier(actor, roles);
  const effectivePerms = useMemo(
    () => resolveEffectivePermissions(actor, roles, []),
    [actor, roles]
  );

  const allAnomalies = useMemo(
    () => attendance.filter(isEventAnomalous),
    [attendance]
  );

  const filteredAnomalies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allAnomalies.filter((ev) => {
      const emp = userMap.get(ev.userId);
      if (deptFilter !== 'ALL') {
        if ((emp?.departmentCode ?? '').toUpperCase() !== deptFilter.toUpperCase()) {
          return false;
        }
      }

      const flags = ev.anomalyFlags ?? [];
      const currentStatus = ev.reviewStatus ?? 'PENDING';

      switch (tab) {
        case 'PENDING_REVIEW':
          if (currentStatus !== 'PENDING' && currentStatus !== 'NEEDS_EXPLANATION') return false;
          break;
        case 'MOCK_LOCATION':
          if (!ev.isMockLocation && !flags.includes('MOCK_LOCATION')) return false;
          break;
        case 'CLOCK_SKEW':
          if (
            !flags.includes('CLOCK_SKEW') &&
            !(typeof ev.clockSkewSec === 'number' && Math.abs(ev.clockSkewSec) > 120)
          ) {
            return false;
          }
          break;
        case 'IMPOSSIBLE_TRAVEL':
          if (!flags.includes('IMPOSSIBLE_TRAVEL')) return false;
          break;
        case 'LOW_ACCURACY':
          if (!flags.includes('LOW_GPS_ACCURACY') && ev.accuracyM <= 150) return false;
          break;
        case 'SEVERE_WEATHER':
          if (!ev.weather.isSevereAlert) return false;
          break;
        case 'REVIEWED':
          if (!ev.reviewStatus || ev.reviewStatus === 'PENDING') return false;
          break;
        case 'ALL_FLAGGED':
        default:
          break;
      }

      if (q) {
        const hay = [
          ev.id,
          emp?.fullNameEn ?? '',
          emp?.fullNameAr ?? '',
          emp?.employeeCode ?? '',
          ev.addressLabelEn,
          ev.addressLabelAr,
          flags.join(' '),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allAnomalies, deptFilter, tab, searchQuery, userMap]);

  const selectedRecord = useMemo(() => {
    if (filteredAnomalies.length === 0) return null;
    if (selectedId) {
      const exact = filteredAnomalies.find((r) => r.id === selectedId);
      if (exact) return exact;
    }
    return filteredAnomalies[0];
  }, [filteredAnomalies, selectedId]);

  useEffect(() => {
    if (!selectedRecord) {
      setPhotoState({ attendanceId: null, loading: false, error: null, photo: null });
      return;
    }
    setReviewDecision(
      selectedRecord.reviewStatus && selectedRecord.reviewStatus !== 'PENDING'
        ? selectedRecord.reviewStatus
        : 'APPROVED'
    );
    setReviewNote(selectedRecord.reviewNote ?? '');
    setReviewFeedback(null);

    const photoKey = selectedRecord.photoProofId ?? selectedRecord.id;
    const cached = photoCacheRef.current.get(photoKey);
    if (cached) {
      setPhotoState({
        attendanceId: selectedRecord.id,
        loading: false,
        error: null,
        photo: cached,
      });
    } else {
      setPhotoState({
        attendanceId: selectedRecord.id,
        loading: false,
        error: null,
        photo: null,
      });
    }
  }, [selectedRecord]);

  const stats = useMemo(() => {
    let pending = 0;
    let mockGps = 0;
    let severeWeather = 0;
    let verified = 0;
    for (const r of allAnomalies) {
      const st = r.reviewStatus ?? 'PENDING';
      if (st === 'PENDING' || st === 'NEEDS_EXPLANATION') pending++;
      if (r.isMockLocation || r.anomalyFlags?.includes('MOCK_LOCATION')) mockGps++;
      if (r.weather.isSevereAlert) severeWeather++;
      if (st === 'APPROVED' || st === 'REJECTED') verified++;
    }
    return { total: allAnomalies.length, pending, mockGps, severeWeather, verified };
  }, [allAnomalies]);

  const handleLoadPhotoProof = async (record: AttendanceEvent) => {
    const key = record.photoProofId ?? record.id;
    const cached = photoCacheRef.current.get(key);
    if (cached) {
      setPhotoState({ attendanceId: record.id, loading: false, error: null, photo: cached });
      return;
    }
    setPhotoState({ attendanceId: record.id, loading: true, error: null, photo: null });
    try {
      const fetched = await getAttendancePhotoProof(key);
      if (!fetched) {
        setPhotoState({
          attendanceId: record.id,
          loading: false,
          error: isAr ? 'لم يتم العثور على صورة إثبات مخزنة.' : 'No proof photo document stored.',
          photo: null,
        });
        return;
      }
      photoCacheRef.current.set(key, fetched);
      setPhotoState({ attendanceId: record.id, loading: false, error: null, photo: fetched });
    } catch (err) {
      setPhotoState({
        attendanceId: record.id,
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load photo proof.',
        photo: null,
      });
    }
  };

  const canReviewSelected = useMemo(() => {
    if (!selectedRecord) return false;
    if (accessTier === 'GLOBAL_ADMIN') return true;
    if (accessTier === 'TEAM_MANAGER') {
      const managerMatch =
        selectedRecord.managerId === actor.id ||
        userMap.get(selectedRecord.userId)?.managerId === actor.id;
      return managerMatch || effectivePerms.has('ATTENDANCE_REVIEW_FLAGGED');
    }
    return false;
  }, [selectedRecord, accessTier, actor.id, userMap, effectivePerms]);

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecord || !canReviewSelected || submittingReview) return;
    setSubmittingReview(true);
    setReviewFeedback(null);
    try {
      const updated = await reviewAttendanceAnomaly(authUid, actor, selectedRecord, {
        reviewStatus: reviewDecision,
        reviewNote,
      });
      onAttendanceUpdated(updated);
      setReviewFeedback({
        ok: true,
        text: isAr
          ? `تم حفظ قرار المراجعة (${reviewDecision}) وتوثيقه في سجل التدقيق.`
          : `Review decision (${reviewDecision}) saved and logged to audit trail.`,
      });
    } catch (err) {
      setReviewFeedback({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : isAr
              ? 'تعذر حفظ قرار المراجعة.'
              : 'Failed to submit review decision.',
      });
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleExportXlsx = async () => {
    if (filteredAnomalies.length === 0 || exportingXlsx) return;
    setExportError(null);
    setExportingXlsx(true);
    try {
      await exportAnomaliesToXlsx({
        rows: filteredAnomalies,
        locale,
        userMap,
      });
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر تصدير تقرير المخالفات.'
            : 'Failed to export anomalies workbook.'
      );
    } finally {
      setExportingXlsx(false);
    }
  };

  const handleExportCsv = () => {
    if (filteredAnomalies.length === 0) return;
    exportAnomaliesToCsv({
      rows: filteredAnomalies,
      locale,
      userMap,
    });
  };

  const formatReviewLabel = (status: AttendanceReviewStatus | null | undefined): string => {
    switch (status) {
      case 'APPROVED':
        return copy.reviewApproved;
      case 'NEEDS_EXPLANATION':
        return copy.reviewNeedsExplanation;
      case 'REJECTED':
        return copy.reviewRejected;
      default:
        return copy.reviewPending;
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 divide-x divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white rtl:divide-x-reverse lg:grid-cols-4">
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">
            {isAr ? 'إجمالي الأحداث المرصودة' : 'Total Anomaly Queue'}
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {stats.total}
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">
            {isAr ? 'بانتظار مراجعة الإدارة' : 'Pending / Follow-Up'}
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#B45309] tabular-nums">
            {stats.pending}
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">
            {isAr ? 'مواقع GPS وهمية' : 'Mock GPS Signals'}
          </div>
          <div
            className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
              stats.mockGps > 0 ? 'text-[#B91C1C]' : 'text-slate-900'
            }`}
          >
            {stats.mockGps}
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500">
            {isAr ? 'حالات محسومة' : 'Decisions Recorded'}
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#15803D] tabular-nums">
            {stats.verified}
          </div>
        </div>
      </div>

      {/* Filters & Export Bar */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px]">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isAr ? 'بحث بالموظف أو الكود أو الموقع...' : 'Search employee, code, site...'
                }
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
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={filteredAnomalies.length === 0 || exportingXlsx}
              onClick={handleExportXlsx}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F4C81] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0B3A63] disabled:opacity-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {exportingXlsx
                ? isAr
                  ? 'جاري التصدير...'
                  : 'Exporting...'
                : `${copy.exportExcel} (${filteredAnomalies.length})`}
            </button>

            <button
              type="button"
              disabled={filteredAnomalies.length === 0}
              onClick={handleExportCsv}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {copy.exportCsv}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              { id: 'ALL_FLAGGED', label: isAr ? 'جميع المرصود' : 'All Flagged' },
              { id: 'PENDING_REVIEW', label: isAr ? 'بانتظار المراجعة' : 'Pending Review' },
              { id: 'MOCK_LOCATION', label: isAr ? 'GPS وهمي' : 'Mock GPS' },
              { id: 'CLOCK_SKEW', label: isAr ? 'انحراف الساعة' : 'Clock Skew' },
              { id: 'IMPOSSIBLE_TRAVEL', label: isAr ? 'تنقل غير منطقي' : 'Impossible Travel' },
              { id: 'LOW_ACCURACY', label: isAr ? 'دقة ضعيفة' : 'Low Accuracy' },
              { id: 'SEVERE_WEATHER', label: isAr ? 'طقس قاسٍ' : 'Severe Weather' },
              { id: 'REVIEWED', label: isAr ? 'تمت المراجعة' : 'Reviewed' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                tab === item.id
                  ? 'bg-white text-[#0F4C81] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {exportError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-[#B91C1C]">
          {exportError}
        </div>
      )}

      {/* Split Workspace: Queue Table + Inspection/Review Panel */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-7">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
                  <th className="px-3 py-2.5 text-start">{isAr ? 'إشارات الشذوذ' : 'Signals'}</th>
                  <th className="px-3 py-2.5 text-start">{isAr ? 'المراجعة' : 'Review'}</th>
                  <th className="px-4 py-2.5 text-end">{isAr ? 'التوقيت' : 'Recorded'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAnomalies.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-10 text-center text-xs text-slate-500">
                      {copy.noData}
                    </td>
                  </tr>
                ) : (
                  filteredAnomalies.map((ev) => {
                    const emp = userMap.get(ev.userId);
                    const selected = selectedRecord?.id === ev.id;
                    return (
                      <tr
                        key={ev.id}
                        onClick={() => setSelectedId(ev.id)}
                        className={`cursor-pointer transition-colors ${
                          selected ? 'bg-[#EDF4FA]' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">
                            {emp ? (isAr ? emp.fullNameAr : emp.fullNameEn) : ev.userId}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                            {emp?.employeeCode ?? ev.userId} ·{' '}
                            {ev.eventType === 'CHECK_IN'
                              ? isAr
                                ? 'حضور'
                                : 'IN'
                              : isAr
                                ? 'انصراف'
                                : 'OUT'}
                            {ev.photoProofId ? (isAr ? ' · صورة' : ' · Photo') : ''}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-col gap-0.5 text-[11px]">
                            {ev.isMockLocation && (
                              <span className="font-semibold text-[#B91C1C]">
                                {isAr ? 'موقع وهمي GPS' : 'Mock GPS'}
                              </span>
                            )}
                            {Array.isArray(ev.anomalyFlags) && ev.anomalyFlags.length > 0 && (
                              <span className="font-mono text-[10px] text-[#B91C1C]">
                                {ev.anomalyFlags.join(' · ')}
                              </span>
                            )}
                            {ev.weather.isSevereAlert && (
                              <span className="text-[#B45309]">
                                {isAr ? 'طقس قاسٍ' : 'Severe Weather'} ({ev.weather.temperatureC}°C)
                              </span>
                            )}
                            {ev.accuracyM > 150 && (
                              <span className="font-mono text-slate-600 tabular-nums">
                                ±{Math.round(ev.accuracyM)}m
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span
                            className={`text-[11px] font-semibold ${getReviewStatusTextClass(
                              ev.reviewStatus
                            )}`}
                          >
                            {formatReviewLabel(ev.reviewStatus)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-end font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                          {formatDateTime(ev.recordedAtServer, locale)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Panel: Selected Event Forensics, Lazy Photo Proof & Review Decision */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
          {!selectedRecord ? (
            <div className="flex h-64 flex-col items-center justify-center text-center text-xs text-slate-500">
              <ShieldCheck className="mb-2 h-8 w-8 text-slate-300" />
              {isAr
                ? 'اختر حدثاً مرصوداً من القائمة لمراجعة التفاصيل وصورة الإثبات.'
                : 'Select a flagged event from the queue to inspect telemetry and photo proof.'}
            </div>
          ) : (
            (() => {
              const emp = userMap.get(selectedRecord.userId);
              const dept = emp?.departmentCode
                ? deptMap.get(emp.departmentCode.toUpperCase())
                : undefined;
              const reviewer = selectedRecord.reviewedBy
                ? userMap.get(selectedRecord.reviewedBy)
                : undefined;

              return (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-slate-900">
                        {emp
                          ? isAr
                            ? emp.fullNameAr
                            : emp.fullNameEn
                          : selectedRecord.userId}
                      </h3>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {emp?.employeeCode ?? selectedRecord.userId} ·{' '}
                        {dept
                          ? isAr
                            ? dept.nameAr
                            : dept.nameEn
                          : emp?.departmentCode ?? '—'}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-slate-500">
                      {selectedRecord.id}
                    </span>
                  </div>

                  {/* Telemetry Breakdown */}
                  <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                    <div>
                      <div className="text-[11px] text-slate-500">
                        {isAr ? 'مصدر التحقق' : 'Verification'}
                      </div>
                      <div className="mt-0.5 font-mono font-medium text-slate-900">
                        {selectedRecord.verificationSource ?? 'CLIENT_FALLBACK'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">
                        {isAr ? 'انحراف الساعة' : 'Clock Skew'}
                      </div>
                      <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                        {typeof selectedRecord.clockSkewSec === 'number'
                          ? `${selectedRecord.clockSkewSec}s`
                          : '0s'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">
                        {isAr ? 'الإحداثيات والدقة' : 'Coordinates & GPS'}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-900 tabular-nums">
                        {selectedRecord.lat.toFixed(5)}, {selectedRecord.lng.toFixed(5)} (±
                        {Math.round(selectedRecord.accuracyM)}m)
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">
                        {isAr ? 'حالة الطقس' : 'Weather Snapshot'}
                      </div>
                      <div
                        className={`mt-0.5 text-[11px] font-medium tabular-nums ${
                          selectedRecord.weather.isSevereAlert
                            ? 'text-[#B91C1C]'
                            : 'text-slate-900'
                        }`}
                      >
                        {selectedRecord.weather.temperatureC}°C ·{' '}
                        {isAr
                          ? selectedRecord.weather.conditionAr
                          : selectedRecord.weather.conditionEn}
                      </div>
                    </div>
                    <div className="col-span-2">
                      <div className="text-[11px] text-slate-500">
                        {isAr ? 'العنوان المسجل' : 'Recorded Site'}
                      </div>
                      <div className="mt-0.5 text-slate-800">
                        {isAr ? selectedRecord.addressLabelAr : selectedRecord.addressLabelEn}
                      </div>
                    </div>
                  </div>

                  {/* Lazy Proof Photo Section */}
                  <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-slate-800">
                        <Camera className="h-3.5 w-3.5 text-[#0F4C81]" />
                        {isAr ? 'صورة الإثبات الميداني' : 'Photo Proof Inspection'}
                      </span>
                      {(selectedRecord.photoProofId || selectedRecord.photoProofName) &&
                        !photoState.photo && (
                          <button
                            type="button"
                            disabled={photoState.loading}
                            onClick={() => handleLoadPhotoProof(selectedRecord)}
                            className="whitespace-nowrap rounded-md border border-[#0F4C81] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0F4C81] hover:bg-[#EDF4FA] disabled:opacity-50"
                          >
                            {photoState.loading
                              ? isAr
                                ? 'جاري التحميل...'
                                : 'Loading...'
                              : isAr
                                ? 'عرض الصورة (قراءة واحدة)'
                                : 'Load Photo (1 Read)'}
                          </button>
                        )}
                    </div>

                    {photoState.error && (
                      <div className="text-[11px] text-[#B91C1C]">{photoState.error}</div>
                    )}

                    {photoState.photo ? (
                      <div className="space-y-1.5">
                        <img
                          src={photoState.photo.dataUrl}
                          alt={photoState.photo.fileName}
                          className="max-h-56 w-full rounded-lg border border-slate-200 bg-slate-50 object-contain"
                        />
                        <div className="flex items-center justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                          <span className="truncate">{photoState.photo.fileName}</span>
                          <span>{Math.max(1, Math.round(photoState.photo.byteSize / 1024))} KB</span>
                        </div>
                      </div>
                    ) : !selectedRecord.photoProofId ? (
                      <div className="text-[11px] text-slate-500">
                        {selectedRecord.photoProofName
                          ? `${isAr ? 'اسم الملف المسجل:' : 'Filename only:'} ${selectedRecord.photoProofName}`
                          : isAr
                            ? 'لا توجد صورة مرفقة مع هذا الحدث.'
                            : 'No proof photo was attached to this event.'}
                      </div>
                    ) : null}
                  </div>

                  {/* Audit Trail of Existing Decision */}
                  {selectedRecord.reviewedAt && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                      <span className="font-semibold text-slate-800">
                        {formatReviewLabel(selectedRecord.reviewStatus)}
                      </span>{' '}
                      ·{' '}
                      {reviewer
                        ? isAr
                          ? reviewer.fullNameAr
                          : reviewer.fullNameEn
                        : selectedRecord.reviewedBy ?? '—'}{' '}
                      ·{' '}
                      <span className="font-mono tabular-nums">
                        {formatDateTime(selectedRecord.reviewedAt, locale)}
                      </span>
                      {selectedRecord.reviewNote && (
                        <div className="mt-1 text-slate-700">“{selectedRecord.reviewNote}”</div>
                      )}
                    </div>
                  )}

                  {/* Manager / Admin Review Decision Form */}
                  <form onSubmit={handleSubmitReview} className="space-y-3 border-t border-slate-200 pt-3">
                    <div className="text-xs font-semibold text-slate-900">
                      {isAr ? 'قرار المراجعة والتدقيق' : 'Supervisory Review Decision'}
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          {
                            id: 'APPROVED',
                            label: isAr ? 'اعتماد' : 'Approve',
                            icon: CheckCircle2,
                            activeClass: 'border-[#15803D] bg-[#15803D] text-white',
                          },
                          {
                            id: 'NEEDS_EXPLANATION',
                            label: isAr ? 'طلب توضيح' : 'Explain',
                            icon: Clock,
                            activeClass: 'border-[#B45309] bg-[#B45309] text-white',
                          },
                          {
                            id: 'REJECTED',
                            label: isAr ? 'رفض / مخالفة' : 'Reject',
                            icon: XCircle,
                            activeClass: 'border-[#B91C1C] bg-[#B91C1C] text-white',
                          },
                        ] as const
                      ).map((opt) => {
                        const Icon = opt.icon;
                        const active = reviewDecision === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={!canReviewSelected}
                            onClick={() => setReviewDecision(opt.id)}
                            className={`flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                              active
                                ? opt.activeClass
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            } disabled:opacity-50`}
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0" />
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-700">
                        {isAr ? 'ملاحظة المراجعة (تُحفظ في سجل التدقيق)' : 'Review Note (Audit Trail)'}
                      </label>
                      <textarea
                        rows={2}
                        maxLength={500}
                        disabled={!canReviewSelected}
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder={
                          isAr
                            ? 'سبب القبول أو طلب التوضيح من الموظف...'
                            : 'Reason for verification, follow-up request, or violation...'
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-[#0F4C81] focus:outline-none disabled:bg-slate-50"
                      />
                    </div>

                    {reviewFeedback && (
                      <div
                        className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                          reviewFeedback.ok
                            ? 'border-emerald-200 bg-emerald-50 text-[#15803D]'
                            : 'border-red-200 bg-red-50 text-[#B91C1C]'
                        }`}
                      >
                        {reviewFeedback.ok ? (
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{reviewFeedback.text}</span>
                      </div>
                    )}

                    {canReviewSelected ? (
                      <button
                        type="submit"
                        disabled={submittingReview}
                        className="w-full rounded-lg bg-[#0F4C81] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#0B3A63] disabled:opacity-60"
                      >
                        {submittingReview
                          ? isAr
                            ? 'جاري الحفظ...'
                            : 'Saving Decision...'
                          : isAr
                            ? 'حفظ قرار المراجعة'
                            : 'Save Review Decision'}
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                        <ShieldAlert className="h-3.5 w-3.5 text-slate-400" />
                        {copy.restrictedNotice}
                      </div>
                    )}
                  </form>
                </div>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
}
