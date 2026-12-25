import writeXlsxFile from 'write-excel-file/browser';
import type { Cell, Row } from 'write-excel-file/browser';
import type { AppLocale, AttendanceEvent, UserRecord } from './types';
import {
  formatShiftStatusLabel,
  type ShiftComplianceDetailRow,
  type ShiftComplianceSummaryRow,
} from './shiftCompliance';

const HEADER_STYLE = {
  fontWeight: 'bold' as const,
  backgroundColor: '#EDF4FA',
  color: '#0F172A',
  borderColor: '#CBD5E1',
  bottomBorderStyle: 'thin' as const,
};

const ALERT_TEXT_STYLE = {
  color: '#B91C1C',
  fontWeight: 'bold' as const,
};

function hCell(text: string): Cell {
  return { value: text, type: String, ...HEADER_STYLE };
}

function sCell(val: string | null | undefined, isAlert = false): Cell {
  return {
    value: val ?? '',
    type: String,
    ...(isAlert ? ALERT_TEXT_STYLE : {}),
  };
}

function nCell(val: number | null | undefined, format?: string): Cell {
  if (val === null || val === undefined || Number.isNaN(val)) {
    return { value: '', type: String };
  }
  return {
    value: val,
    type: Number,
    ...(format ? { format } : {}),
  };
}

function bCell(val: boolean | null | undefined, locale: AppLocale, flagTrue = false): Cell {
  if (val === null || val === undefined) {
    return { value: '', type: String };
  }
  const label = locale === 'ar' ? (val ? 'نعم' : 'لا') : val ? 'Yes' : 'No';
  return {
    value: label,
    type: String,
    ...(flagTrue && val ? ALERT_TEXT_STYLE : {}),
  };
}

export async function exportShiftComplianceToXlsx(params: {
  summaryRows: ShiftComplianceSummaryRow[];
  detailRows: ShiftComplianceDetailRow[];
  locale: AppLocale;
  dateRangeLabel?: string;
}): Promise<void> {
  const { summaryRows, detailRows, locale, dateRangeLabel } = params;
  const isAr = locale === 'ar';

  const summaryHeaders = isAr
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
        'إجمالي التأخير (د)',
        'انصراف مبكر',
        'إجمالي الانصراف المبكر (د)',
        'مرات الإضافي',
        'إجمالي الإضافي (د)',
        'أحداث مرصودة',
        'الفترة',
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
        'Date Scope',
      ];

  const summaryData: Row[] = [
    summaryHeaders.map(hCell),
    ...summaryRows.map((s): Row => [
      sCell(s.employeeCode),
      sCell(isAr ? s.employeeNameAr : s.employeeNameEn),
      sCell(isAr ? s.departmentNameAr : s.departmentNameEn),
      sCell(isAr ? s.managerNameAr : s.managerNameEn),
      sCell(s.assignedShiftCode ?? (isAr ? 'غير معينة' : 'Unassigned')),
      nCell(s.checkIns, '0'),
      nCell(s.checkOuts, '0'),
      nCell(s.onTimeRatePct, '0'),
      nCell(s.onTimeCount, '0'),
      nCell(s.lateCount, '0'),
      nCell(s.totalLateMinutes, '0'),
      nCell(s.earlyLeaveCount, '0'),
      nCell(s.totalEarlyLeaveMinutes, '0'),
      nCell(s.overtimeCount, '0'),
      nCell(s.totalOvertimeMinutes, '0'),
      nCell(s.flaggedCount, '0'),
      sCell(dateRangeLabel ?? (isAr ? 'النطاق الحالي' : 'Active Filter')),
    ]),
  ];

  const detailHeaders = isAr
    ? [
        'معرف السجل',
        'كود الموظف',
        'اسم الموظف',
        'القسم',
        'نوع الحدث',
        'كود الوردية',
        'حالة الالتزام',
        'تأخير (دقيقة)',
        'انصراف مبكر (دقيقة)',
        'وقت إضافي (دقيقة)',
        'وقت الخادم (ISO)',
        'الموقع',
      ]
    : [
        'Record ID',
        'Employee Code',
        'Employee Name',
        'Department',
        'Event Type',
        'Shift Code',
        'Shift Status',
        'Late (min)',
        'Early Leave (min)',
        'Overtime (min)',
        'Recorded At (ISO)',
        'Location',
      ];

  const detailData: Row[] = [
    detailHeaders.map(hCell),
    ...detailRows.map((d): Row => [
      sCell(d.event.id),
      sCell(d.employeeCode),
      sCell(isAr ? d.employeeNameAr : d.employeeNameEn),
      sCell(isAr ? d.departmentNameAr : d.departmentNameEn),
      sCell(
        d.event.eventType === 'CHECK_IN'
          ? isAr ? 'حضور' : 'Check-In'
          : isAr ? 'انصراف' : 'Check-Out'
      ),
      sCell(d.shiftCode ?? '—'),
      sCell(
        formatShiftStatusLabel(d.shiftStatus, locale),
        d.shiftStatus === 'LATE' || d.shiftStatus === 'EARLY_LEAVE'
      ),
      nCell(d.lateMinutes, '0'),
      nCell(d.earlyLeaveMinutes, '0'),
      nCell(d.overtimeMinutes, '0'),
      sCell(d.event.recordedAtServer),
      sCell(isAr ? d.event.addressLabelAr : d.event.addressLabelEn),
    ]),
  ];

  const dateStamp = new Date().toISOString().slice(0, 10);
  await writeXlsxFile(
    [
      {
        sheet: isAr ? 'ملخص الالتزام والورديات' : 'Shift Compliance Summary',
        data: summaryData,
        rightToLeft: isAr,
        orientation: 'landscape',
        columns: [
          { width: 14 },
          { width: 24 },
          { width: 20 },
          { width: 22 },
          { width: 16 },
          { width: 12 },
          { width: 12 },
          { width: 15 },
          { width: 12 },
          { width: 12 },
          { width: 16 },
          { width: 14 },
          { width: 18 },
          { width: 14 },
          { width: 16 },
          { width: 14 },
          { width: 20 },
        ],
      },
      {
        sheet: isAr ? 'تفاصيل الحضور والانصراف' : 'Shift Event Details',
        data: detailData,
        rightToLeft: isAr,
        orientation: 'landscape',
        columns: [
          { width: 18 },
          { width: 14 },
          { width: 24 },
          { width: 20 },
          { width: 14 },
          { width: 14 },
          { width: 18 },
          { width: 14 },
          { width: 16 },
          { width: 14 },
          { width: 24 },
          { width: 32 },
        ],
      },
    ],
    { fontFamily: 'Calibri', fontSize: 11 }
  ).toFile(`fieldmission_shift_compliance_${dateStamp}.xlsx`);
}

export async function exportAnomaliesToXlsx(params: {
  rows: AttendanceEvent[];
  locale: AppLocale;
  userMap: Map<string, UserRecord>;
}): Promise<void> {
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
        'GPS Accuracy (m)',
        'Within Geofence',
        'Severe Weather',
        'Review Status',
        'Reviewed By',
        'Reviewed At (ISO)',
        'Review Note',
        'Location',
      ];

  const data: Row[] = [
    headers.map(hCell),
    ...rows.map((r): Row => {
      const emp = userMap.get(r.userId);
      const reviewer = r.reviewedBy ? userMap.get(r.reviewedBy) : undefined;
      return [
        sCell(r.id),
        sCell(emp?.employeeCode ?? r.userId),
        sCell(isAr ? emp?.fullNameAr ?? r.userId : emp?.fullNameEn ?? r.userId),
        sCell(
          r.eventType === 'CHECK_IN'
            ? isAr ? 'حضور' : 'Check-In'
            : isAr ? 'انصراف' : 'Check-Out'
        ),
        sCell(r.recordedAtServer),
        sCell(r.syncState, r.syncState === 'FLAGGED'),
        bCell(r.isMockLocation, locale, true),
        sCell(
          Array.isArray(r.anomalyFlags) && r.anomalyFlags.length > 0
            ? r.anomalyFlags.join(', ')
            : '—',
          Array.isArray(r.anomalyFlags) && r.anomalyFlags.length > 0
        ),
        sCell(r.verificationSource ?? 'CLIENT_FALLBACK'),
        nCell(r.clockSkewSec ?? null, '0'),
        nCell(r.accuracyM, '0.0'),
        bCell(r.withinGeofence ?? null, locale),
        bCell(r.weather.isSevereAlert, locale, true),
        sCell(
          r.reviewStatus ?? 'PENDING',
          r.reviewStatus === 'REJECTED' || r.reviewStatus === 'NEEDS_EXPLANATION'
        ),
        sCell(
          reviewer
            ? isAr
              ? reviewer.fullNameAr
              : reviewer.fullNameEn
            : r.reviewedBy ?? '—'
        ),
        sCell(r.reviewedAt ?? '—'),
        sCell(r.reviewNote ?? '—'),
        sCell(isAr ? r.addressLabelAr : r.addressLabelEn),
      ];
    }),
  ];

  const dateStamp = new Date().toISOString().slice(0, 10);
  await writeXlsxFile(
    [
      {
        sheet: isAr ? 'مراجعة المخالفات والشذوذ' : 'Anomaly Review Log',
        data,
        rightToLeft: isAr,
        orientation: 'landscape',
        columns: [
          { width: 18 },
          { width: 14 },
          { width: 24 },
          { width: 12 },
          { width: 24 },
          { width: 14 },
          { width: 12 },
          { width: 28 },
          { width: 18 },
          { width: 14 },
          { width: 14 },
          { width: 14 },
          { width: 15 },
          { width: 18 },
          { width: 22 },
          { width: 24 },
          { width: 32 },
          { width: 32 },
        ],
      },
    ],
    { fontFamily: 'Calibri', fontSize: 11 }
  ).toFile(`fieldmission_anomalies_${dateStamp}.xlsx`);
}
