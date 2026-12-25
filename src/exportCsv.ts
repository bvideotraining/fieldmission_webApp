import type {
  AppLocale,
  AttendanceEvent,
  MissionRecord,
  UserRecord,
  WorkerCategoryCode,
  WorkerCategoryPolicy,
} from './types';
import { PRIORITY_LABELS, STATUS_LABELS } from './i18n';
import { isInsideEgypt } from './egyptGeo';
import type {
  ShiftComplianceDetailRow,
  ShiftComplianceSummaryRow,
} from './shiftCompliance';
import { formatShiftStatusLabel } from './shiftCompliance';

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  // Neutralize spreadsheet formula injection while preserving exact RFC-4180 quoting
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function downloadCsvFile(
  fileName: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): void {
  const lines: string[] = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const csvContent = `\uFEFF${lines.join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportAttendanceToCsv(params: {
  rows: AttendanceEvent[];
  locale: AppLocale;
  userMap: Map<string, UserRecord>;
  catMap: Map<string, WorkerCategoryPolicy>;
}): void {
  const { rows, locale, userMap, catMap } = params;
  const isAr = locale === 'ar';

  const headers = isAr
    ? [
        'معرف السجل',
        'نوع الحدث',
        'كود الموظف',
        'اسم الموظف',
        'القسم',
        'الفئة الميدانية',
        'معرف المهمة',
        'الموقع',
        'خط العرض',
        'خط الطول',
        'داخل مصر',
        'داخل السياج',
        'المسافة عن الهدف (م)',
        'دقة GPS (م)',
        'كود الوردية',
        'حالة الوردية',
        'تأخير (دقيقة)',
        'انصراف مبكر (دقيقة)',
        'وقت إضافي (دقيقة)',
        'وقت الخادم (ISO)',
        'وقت الجهاز (ISO)',
        'حالة المزامنة',
        'موقع وهمي',
        'مصدر التحقق',
        'فرق الساعة (ث)',
        'ملاحظات الشذوذ',
        'حالة المراجعة',
        'ملاحظة المراجعة',
        'تنبيه طقس قاسٍ',
        'الحرارة (°م)',
        'صورة الإثبات',
        'ملاحظات',
      ]
    : [
        'Record ID',
        'Event Type',
        'Employee Code',
        'Employee Name',
        'Department',
        'Worker Category',
        'Mission ID',
        'Location',
        'Latitude',
        'Longitude',
        'Inside Egypt',
        'Within Geofence',
        'Distance (m)',
        'GPS Accuracy (m)',
        'Shift Code',
        'Shift Status',
        'Late (min)',
        'Early Leave (min)',
        'Overtime (min)',
        'Server Time (ISO)',
        'Client Time (ISO)',
        'Sync State',
        'Mock GPS Flagged',
        'Verification Source',
        'Clock Skew (s)',
        'Anomaly Flags',
        'Review Status',
        'Review Note',
        'Severe Weather',
        'Temperature (C)',
        'Photo Proof',
        'Notes',
      ];

  const dataRows = rows.map((r) => {
    const emp = userMap.get(r.userId);
    const cat = catMap.get(r.workerCategory);
    const yes = isAr ? 'نعم' : 'Yes';
    const no = isAr ? 'لا' : 'No';

    return [
      r.id,
      r.eventType === 'CHECK_IN'
        ? isAr ? 'تسجيل حضور' : 'Check-In'
        : isAr ? 'تسجيل انصراف' : 'Check-Out',
      emp?.employeeCode ?? r.userId,
      isAr ? emp?.fullNameAr ?? r.userId : emp?.fullNameEn ?? r.userId,
      isAr ? emp?.departmentNameAr ?? emp?.departmentCode ?? '' : emp?.departmentNameEn ?? emp?.departmentCode ?? '',
      isAr ? cat?.nameAr ?? r.workerCategory : cat?.nameEn ?? r.workerCategory,
      r.missionId ?? '',
      isAr ? r.addressLabelAr : r.addressLabelEn,
      r.lat.toFixed(5),
      r.lng.toFixed(5),
      isInsideEgypt(r.lat, r.lng) ? yes : no,
      r.withinGeofence === true ? yes : r.withinGeofence === false ? no : '',
      r.distanceFromTargetM ?? '',
      r.accuracyM,
      r.shiftCode ?? '',
      formatShiftStatusLabel(r.shiftStatus, locale),
      r.lateMinutes ?? 0,
      r.earlyLeaveMinutes ?? 0,
      r.overtimeMinutes ?? 0,
      r.recordedAtServer,
      r.capturedAtClient,
      r.syncState,
      r.isMockLocation ? yes : no,
      r.verificationSource ?? 'CLIENT_FALLBACK',
      r.clockSkewSec ?? '',
      Array.isArray(r.anomalyFlags) ? r.anomalyFlags.join(' | ') : '',
      r.reviewStatus ?? (r.syncState === 'FLAGGED' ? 'PENDING' : ''),
      r.reviewNote ?? '',
      r.weather.isSevereAlert ? yes : no,
      r.weather.temperatureC,
      r.photoProofName ?? '',
      r.notes ?? '',
    ];
  });

  const dateStamp = new Date().toISOString().slice(0, 10);
  downloadCsvFile(`fieldmission_attendance_${dateStamp}.csv`, headers, dataRows);
}

export function exportMissionsToCsv(params: {
  rows: MissionRecord[];
  locale: AppLocale;
  userMap: Map<string, UserRecord>;
  catMap: Map<WorkerCategoryCode, WorkerCategoryPolicy>;
}): void {
  const { rows, locale, userMap, catMap } = params;
  const isAr = locale === 'ar';

  const headers = isAr
    ? [
        'كود المرجع',
        'العنوان',
        'الحالة',
        'الأولوية',
        'كود الموظف',
        'الموظف المكلف',
        'القسم',
        'الفئة الميدانية',
        'المدير المباشر',
        'الوجهة',
        'خط العرض',
        'خط الطول',
        'نطاق السياج (م)',
        'بداية الجدولة',
        'نهاية الجدولة',
        'البدء الفعلي',
        'الإكمال',
        'عدد الانتقالات',
      ]
    : [
        'Reference Code',
        'Mission Title',
        'Status',
        'Priority',
        'Employee Code',
        'Assigned Employee',
        'Department',
        'Worker Category',
        'Direct Manager',
        'Destination Address',
        'Latitude',
        'Longitude',
        'Geofence (m)',
        'Scheduled Start',
        'Scheduled End',
        'Started At',
        'Completed At',
        'Transitions',
      ];

  const dataRows = rows.map((m) => {
    const emp = userMap.get(m.employeeId);
    const mgr = userMap.get(m.managerId);
    const cat = emp ? catMap.get(emp.workerCategory) : undefined;
    return [
      m.referenceCode,
      isAr ? m.titleAr : m.titleEn,
      STATUS_LABELS[m.status]?.[locale] ?? m.status,
      PRIORITY_LABELS[m.priority]?.[locale] ?? m.priority,
      emp?.employeeCode ?? m.employeeId,
      isAr ? emp?.fullNameAr ?? m.employeeId : emp?.fullNameEn ?? m.employeeId,
      isAr ? emp?.departmentNameAr ?? emp?.departmentCode ?? '' : emp?.departmentNameEn ?? emp?.departmentCode ?? '',
      cat ? (isAr ? cat.nameAr : cat.nameEn) : emp?.workerCategory ?? '',
      isAr ? mgr?.fullNameAr ?? m.managerId : mgr?.fullNameEn ?? m.managerId,
      isAr ? m.destinationAddressAr : m.destinationAddressEn,
      m.destinationLat.toFixed(5),
      m.destinationLng.toFixed(5),
      m.geofenceRadiusM,
      m.scheduledStartAt,
      m.scheduledEndAt,
      m.startedAt ?? '',
      m.completedAt ?? '',
      m.history.length,
    ];
  });

  const dateStamp = new Date().toISOString().slice(0, 10);
  downloadCsvFile(`fieldmission_missions_${dateStamp}.csv`, headers, dataRows);
}

export function exportShiftComplianceToCsv(params: {
  summaryRows: ShiftComplianceSummaryRow[];
  detailRows?: ShiftComplianceDetailRow[];
  locale: AppLocale;
  includeDetail?: boolean;
}): void {
  const { summaryRows, detailRows = [], locale, includeDetail = false } = params;
  const isAr = locale === 'ar';
  const dateStamp = new Date().toISOString().slice(0, 10);

  if (includeDetail && detailRows.length > 0) {
    const detailHeaders = isAr
      ? [
          'معرف السجل',
          'كود الموظف',
          'اسم الموظف',
          'القسم',
          'المدير المباشر',
          'نوع الحدث',
          'كود الوردية',
          'حالة الوردية',
          'تأخير (دقيقة)',
          'انصراف مبكر (دقيقة)',
          'وقت إضافي (دقيقة)',
          'وقت التسجيل (ISO)',
          'الموقع',
        ]
      : [
          'Record ID',
          'Employee Code',
          'Employee Name',
          'Department',
          'Direct Manager',
          'Event Type',
          'Shift Code',
          'Shift Status',
          'Late (min)',
          'Early Leave (min)',
          'Overtime (min)',
          'Recorded At (ISO)',
          'Location',
        ];

    downloadCsvFile(
      `fieldmission_shift_detail_${dateStamp}.csv`,
      detailHeaders,
      detailRows.map((d) => [
        d.event.id,
        d.employeeCode,
        isAr ? d.employeeNameAr : d.employeeNameEn,
        isAr ? d.departmentNameAr : d.departmentNameEn,
        isAr ? d.managerNameAr : d.managerNameEn,
        d.event.eventType,
        d.shiftCode ?? '',
        formatShiftStatusLabel(d.shiftStatus, locale),
        d.lateMinutes,
        d.earlyLeaveMinutes,
        d.overtimeMinutes,
        d.event.recordedAtServer,
        isAr ? d.event.addressLabelAr : d.event.addressLabelEn,
      ])
    );
    return;
  }

  const headers = isAr
    ? [
        'كود الموظف',
        'اسم الموظف',
        'القسم',
        'المدير المباشر',
        'الوردية المعينة',
        'تسجيلات الحضور',
        'تسجيلات الانصراف',
        'نسبة الالتزام (%)',
        'في الموعد',
        'مرات التأخير',
        'إجمالي التأخير (دقيقة)',
        'انصراف مبكر',
        'إجمالي الانصراف المبكر (دقيقة)',
        'مرات الإضافي',
        'إجمالي الإضافي (دقيقة)',
        'أحداث مرصودة',
      ]
    : [
        'Employee Code',
        'Employee Name',
        'Department',
        'Direct Manager',
        'Assigned Shift',
        'Check-Ins',
        'Check-Outs',
        'On-Time Rate (%)',
        'On Time',
        'Late Count',
        'Total Late (min)',
        'Early Leave Count',
        'Total Early Leave (min)',
        'Overtime Count',
        'Total Overtime (min)',
        'Flagged Count',
      ];

  downloadCsvFile(
    `fieldmission_shift_compliance_${dateStamp}.csv`,
    headers,
    summaryRows.map((s) => [
      s.employeeCode,
      isAr ? s.employeeNameAr : s.employeeNameEn,
      isAr ? s.departmentNameAr : s.departmentNameEn,
      isAr ? s.managerNameAr : s.managerNameEn,
      s.assignedShiftCode ?? (isAr ? 'غير معينة' : 'Unassigned'),
      s.checkIns,
      s.checkOuts,
      s.onTimeRatePct,
      s.onTimeCount,
      s.lateCount,
      s.totalLateMinutes,
      s.earlyLeaveCount,
      s.totalEarlyLeaveMinutes,
      s.overtimeCount,
      s.totalOvertimeMinutes,
      s.flaggedCount,
    ])
  );
}

export function exportAnomaliesToCsv(params: {
  rows: AttendanceEvent[];
  locale: AppLocale;
  userMap: Map<string, UserRecord>;
}): void {
  const { rows, locale, userMap } = params;
  const isAr = locale === 'ar';

  const headers = isAr
    ? [
        'معرف السجل',
        'كود الموظف',
        'اسم الموظف',
        'نوع الحدث',
        'وقت التسجيل (ISO)',
        'حالة المزامنة',
        'موقع وهمي',
        'مؤشرات الشذوذ',
        'مصدر التحقق',
        'فرق الساعة (ث)',
        'دقة GPS (م)',
        'داخل النطاق',
        'تنبيه طقس قاسٍ',
        'حالة المراجعة',
        'تمت المراجعة بواسطة',
        'وقت المراجعة (ISO)',
        'ملاحظة المراجعة',
        'الموقع',
      ]
    : [
        'Record ID',
        'Employee Code',
        'Employee Name',
        'Event Type',
        'Recorded At (ISO)',
        'Sync State',
        'Mock GPS',
        'Anomaly Flags',
        'Verification Source',
        'Clock Skew (s)',
        'Accuracy (m)',
        'Within Geofence',
        'Severe Weather',
        'Review Status',
        'Reviewed By',
        'Reviewed At (ISO)',
        'Review Note',
        'Location',
      ];

  const dataRows = rows.map((r) => {
    const emp = userMap.get(r.userId);
    const reviewer = r.reviewedBy ? userMap.get(r.reviewedBy) : undefined;
    const yes = isAr ? 'نعم' : 'Yes';
    const no = isAr ? 'لا' : 'No';

    return [
      r.id,
      emp?.employeeCode ?? r.userId,
      isAr ? emp?.fullNameAr ?? r.userId : emp?.fullNameEn ?? r.userId,
      r.eventType,
      r.recordedAtServer,
      r.syncState,
      r.isMockLocation ? yes : no,
      Array.isArray(r.anomalyFlags) ? r.anomalyFlags.join(' | ') : '',
      r.verificationSource ?? 'CLIENT_FALLBACK',
      r.clockSkewSec ?? '',
      r.accuracyM,
      r.withinGeofence === true ? yes : r.withinGeofence === false ? no : '',
      r.weather.isSevereAlert ? yes : no,
      r.reviewStatus ?? 'PENDING',
      reviewer ? (isAr ? reviewer.fullNameAr : reviewer.fullNameEn) : r.reviewedBy ?? '',
      r.reviewedAt ?? '',
      r.reviewNote ?? '',
      isAr ? r.addressLabelAr : r.addressLabelEn,
    ];
  });

  const dateStamp = new Date().toISOString().slice(0, 10);
  downloadCsvFile(`fieldmission_anomalies_${dateStamp}.csv`, headers, dataRows);
}
