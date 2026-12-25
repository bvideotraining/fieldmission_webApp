import { useEffect, useMemo, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  ArrowLeftRight,
  Briefcase,
  ClipboardList,
  Clock,
  Download,
  Info,
  Languages,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  TableProperties,
  Users,
  X,
} from 'lucide-react';
import type {
  AppBrandingConfig,
  AppLocale,
  AttendanceEvent,
  BootstrapPayload,
  CairoSitePreset,
  DirectorySyncSnapshot,
  MissionRecord,
  UserRecord,
  WorkerCategoryPolicy,
} from '../types';
import { getBrandDisplayName, getBrandSlogan } from '../branding';
import { getRoleLabel, t } from '../i18n';
import {
  canAccessManagementPortal,
  canAccessPortalNavView,
  hasPermission,
  resolveEffectivePermissions,
  resolveRoleAccessTier,
  type NavViewId,
  type PortalNavViewId,
} from '../permissions';
import { AuthScreen, type AuthScreenGateState } from './AuthScreen';
import { ExecutiveDashboardView } from './ExecutiveDashboardView';
import { LiveMapView } from './LiveMapView';
import { MissionsView } from './MissionsView';
import { MissionsRegisteredView } from './MissionsRegisteredView';
import { AttendanceLedgerView } from './AttendanceLedgerView';
import { TeamPoliciesView } from './TeamPoliciesView';
import { AdminSectionView } from './AdminSectionView';
import { AuditSecurityView } from './AuditSecurityView';
import { AboutView } from './AboutView';
import { PWAInstallButton } from './PWAInstallButton';
import { OfflineIndicator } from './OfflineIndicator';
import { AnomalyReviewView } from './portal/AnomalyReviewView';
import { ShiftReportsView } from './portal/ShiftReportsView';
import { ExportCenterView } from './portal/ExportCenterView';

interface PortalAppProps {
  locale: AppLocale;
  onToggleLocale: () => void;
  branding: AppBrandingConfig;
  onBrandingChange: (next: AppBrandingConfig) => void;
  firebaseUser: FirebaseUser | null;
  authReady: boolean;
  systemInitialized: boolean;
  registrationEnabled: boolean;
  sessionUser: UserRecord | null;
  authState: AuthScreenGateState;
  authError: string | null;
  data: BootstrapPayload | null;
  sites: CairoSitePreset[];
  loading: boolean;
  loadError: string | null;
  syncingDirectory: boolean;
  syncingOfflineQueue: boolean;
  lastSyncedAt: string | null;
  telemetryRunning: boolean;
  pageVisible: boolean;
  onToggleTelemetry: () => void;
  onRefreshBootstrap: () => void | Promise<void>;
  onSyncDirectory: () => Promise<DirectorySyncSnapshot>;
  onSyncOfflineQueue: () => void | Promise<void>;
  onAuthBusyChange: (busy: boolean) => void;
  onInitialized: (adminUser: UserRecord) => void | Promise<void>;
  onRegistered: (user: UserRecord) => void;
  onLogout: () => void | Promise<void>;
  onMissionsUpdated: (nextMissions: MissionRecord[]) => void;
  onAttendanceUpdated: (updated: AttendanceEvent) => void;
  onNavigateApp: (path: string) => void;
}

export function PortalApp({
  locale,
  onToggleLocale,
  branding,
  onBrandingChange,
  firebaseUser,
  authReady,
  systemInitialized,
  registrationEnabled,
  sessionUser,
  authState,
  authError,
  data,
  sites,
  loading,
  loadError,
  syncingDirectory,
  syncingOfflineQueue,
  lastSyncedAt,
  telemetryRunning,
  pageVisible,
  onToggleTelemetry,
  onRefreshBootstrap,
  onSyncDirectory,
  onSyncOfflineQueue,
  onAuthBusyChange,
  onInitialized,
  onRegistered,
  onLogout,
  onMissionsUpdated,
  onAttendanceUpdated,
  onNavigateApp,
}: PortalAppProps) {
  const copy = t(locale);
  const brandName = getBrandDisplayName(branding, locale);
  const brandSlogan = getBrandSlogan(branding, locale);

  const [activeView, setActiveView] = useState<PortalNavViewId>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [showCreateMissionModal, setShowCreateMissionModal] = useState(false);

  const actor: UserRecord | null = data?.actor ?? sessionUser;
  const roles = data?.roles ?? [];
  const permissions = data?.permissions ?? [];
  const categories: WorkerCategoryPolicy[] = data?.categories ?? [];

  const accessTier = useMemo(
    () => resolveRoleAccessTier(actor, roles),
    [actor, roles]
  );

  const effectivePerms = useMemo(
    () => resolveEffectivePermissions(actor, roles, permissions),
    [actor, roles, permissions]
  );

  const portalAllowed = useMemo(() => {
    if (!actor || actor.status !== 'ACTIVE') return false;
    return canAccessManagementPortal(actor, roles);
  }, [actor, roles]);

  const unreadCount = useMemo(
    () => (data?.notifications ?? []).filter((n) => !n.readAt).length,
    [data?.notifications]
  );

  const pendingAnomaliesCount = useMemo(
    () =>
      (data?.attendance ?? []).filter(
        (ev) =>
          (ev.syncState === 'FLAGGED' ||
            ev.isMockLocation ||
            (Array.isArray(ev.anomalyFlags) && ev.anomalyFlags.length > 0)) &&
          (!ev.reviewStatus ||
            ev.reviewStatus === 'PENDING' ||
            ev.reviewStatus === 'NEEDS_EXPLANATION')
      ).length,
    [data?.attendance]
  );

  const metrics = useMemo(() => {
    const activeStaff = data?.livePositions.length ?? 0;
    const activeMissions = (data?.missions ?? []).filter((m) =>
      ['APPROVED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS'].includes(m.status)
    ).length;
    const weatherAlerts = (data?.attendance ?? []).filter(
      (a) => a.weather.isSevereAlert
    ).length;
    const pendingApprovals =
      (data?.users ?? []).filter((u) => u.status === 'PENDING_APPROVAL').length +
      (data?.missions ?? []).filter((m) => m.status === 'PENDING_APPROVAL').length;
    return { activeStaff, activeMissions, weatherAlerts, pendingApprovals };
  }, [data]);

  const navItems: Array<{
    id: PortalNavViewId;
    label: string;
    icon: typeof MapIcon;
    badge?: number;
  }> = useMemo(() => {
    const all: Array<{
      id: PortalNavViewId;
      label: string;
      icon: typeof MapIcon;
      badge?: number;
    }> = [
      { id: 'dashboard', label: copy.navDashboard, icon: LayoutDashboard },
      { id: 'map', label: copy.navLiveMap, icon: MapIcon },
      { id: 'missions', label: copy.navMissions, icon: Briefcase },
      { id: 'missionsRegistered', label: copy.navMissionsRegistered, icon: TableProperties },
      { id: 'attendance', label: copy.navAttendance, icon: ClipboardList },
      {
        id: 'anomalies',
        label: copy.navAnomalies,
        icon: ShieldAlert,
        badge: pendingAnomaliesCount,
      },
      { id: 'shiftReports', label: copy.navShiftReports, icon: Clock },
      { id: 'exports', label: copy.navExportCenter, icon: Download },
      { id: 'team', label: copy.navTeam, icon: Users },
      { id: 'admin', label: copy.navAdmin, icon: Settings2 },
      { id: 'audit', label: copy.navAudit, icon: ShieldCheck, badge: unreadCount },
      { id: 'about', label: copy.navAbout, icon: Info },
    ];
    if (!actor || actor.status !== 'ACTIVE' || !data) return all;
    return all.filter((item) =>
      canAccessPortalNavView(item.id, actor, effectivePerms, roles)
    );
  }, [actor, data, effectivePerms, roles, copy, pendingAnomaliesCount, unreadCount]);

  useEffect(() => {
    if (!actor || actor.status !== 'ACTIVE' || !data) return;
    if (!canAccessPortalNavView(activeView, actor, effectivePerms, roles)) {
      setActiveView('dashboard');
    }
  }, [actor, data, activeView, effectivePerms, roles]);

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F8FA]">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-[#0F4C81]" />
      </div>
    );
  }

  if (
    !firebaseUser ||
    !sessionUser ||
    sessionUser.status !== 'ACTIVE' ||
    authState !== 'SIGNED_OUT'
  ) {
    return (
      <>
        <AuthScreen
          mode="portal"
          locale={locale}
          branding={branding}
          onToggleLocale={onToggleLocale}
          systemInitialized={systemInitialized}
          registrationEnabled={registrationEnabled}
          firebaseUser={firebaseUser}
          authState={authState}
          profile={sessionUser}
          authError={authError}
          onNavigateFieldApp={() => onNavigateApp('/')}
          onAuthBusyChange={onAuthBusyChange}
          onInitialized={onInitialized}
          onRegistered={onRegistered}
        />
        <OfflineIndicator locale={locale} />
      </>
    );
  }

  // Wait for roles/bootstrap before evaluating custom role portal eligibility
  if (loading && !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F8FA]">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-[#0F4C81]" />
      </div>
    );
  }

  // Enforce Super Admin / Direct Manager / Authorized Custom Admin & Manager gate
  if (!portalAllowed) {
    return (
      <>
        <AuthScreen
          mode="portal"
          locale={locale}
          branding={branding}
          onToggleLocale={onToggleLocale}
          systemInitialized={systemInitialized}
          registrationEnabled={registrationEnabled}
          firebaseUser={firebaseUser}
          authState="PORTAL_ACCESS_DENIED"
          profile={actor}
          authError={null}
          onNavigateFieldApp={() => onNavigateApp('/')}
          onAuthBusyChange={onAuthBusyChange}
          onInitialized={onInitialized}
          onRegistered={onRegistered}
        />
        <OfflineIndicator locale={locale} />
      </>
    );
  }

  const currentNavLabel =
    navItems.find((n) => n.id === activeView)?.label ?? copy.portalBrandSuffix;
  const canCreateMission = hasPermission(effectivePerms, 'MISSIONS_CREATE');
  const canOpenExports = canAccessPortalNavView('exports', actor, effectivePerms, roles);

  const handleDashboardNavigate = (view: NavViewId) => {
    if (view === 'checkin') {
      setActiveView('attendance');
      return;
    }
    if (view === 'settings' || view === 'blueprint') {
      setActiveView('dashboard');
      return;
    }
    setActiveView(view as PortalNavViewId);
  };

  return (
    <div className="flex min-h-screen bg-[#F6F8FA] text-[#0F172A]">
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/35 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 start-0 z-50 flex w-[252px] flex-col border-e border-slate-200 bg-white transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileNavOpen
            ? 'translate-x-0'
            : locale === 'ar'
              ? 'translate-x-full'
              : '-translate-x-full'
        }`}
      >
        <div className="flex min-h-14 items-center justify-between gap-2 border-b border-slate-200 px-4 py-2">
          <div className="flex min-w-0 items-center gap-2.5">
            {branding.logoDataUrl ? (
              <img
                src={branding.logoDataUrl}
                alt={brandName}
                className="h-8 w-8 shrink-0 rounded-lg object-contain"
              />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0F4C81] text-xs font-bold text-white">
                {(brandName || 'F').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <span className="block truncate text-sm font-bold tracking-tight text-slate-900">
                {brandName}
              </span>
              <span className="block truncate text-[10px] font-medium text-[#0F4C81]">
                {copy.portalBrandSuffix}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveView(item.id);
                  setMobileNavOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-start text-sm transition-colors ${
                  active
                    ? 'bg-[#EDF4FA] font-semibold text-[#0F4C81]'
                    : 'font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge && item.badge > 0 ? (
                  <span className="font-mono text-[11px] font-semibold text-[#B91C1C] tabular-nums">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* User & Portal Session Controls */}
        <div className="space-y-2.5 border-t border-slate-200 p-4">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-slate-900">
              {locale === 'ar' ? actor?.fullNameAr : actor?.fullNameEn}
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
              @{actor?.username} · {getRoleLabel(actor?.role ?? '', locale, roles)}
            </div>
          </div>

          <PWAInstallButton locale={locale} />

          <button
            type="button"
            onClick={() => onNavigateApp('/')}
            className="flex w-full items-center justify-between rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
          >
            <span className="flex items-center gap-1.5">
              <ArrowLeftRight className="h-3.5 w-3.5 text-[#0F4C81]" />
              {copy.openFieldApp}
            </span>
            <span className="font-mono text-[10px] text-slate-400">/</span>
          </button>

          <button
            type="button"
            onClick={onToggleLocale}
            className="flex w-full items-center justify-between rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50"
          >
            <span className="flex items-center gap-1.5">
              <Languages className="h-3.5 w-3.5 text-[#0F4C81]" />
              {copy.language}
            </span>
            <span className="font-semibold text-[#0F4C81]">
              {locale === 'en' ? copy.arabic : copy.english}
            </span>
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-[#B91C1C] transition-colors hover:bg-red-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            {locale === 'ar' ? 'تسجيل الخروج' : 'Sign Out'}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-5">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="whitespace-nowrap font-semibold text-slate-900">
                {currentNavLabel}
              </span>
              {actor && (
                <>
                  <span className="text-slate-300" aria-hidden="true">
                    /
                  </span>
                  <span className="truncate text-xs text-slate-500">
                    {getRoleLabel(actor.role, locale, roles)}
                  </span>
                </>
              )}
              {brandSlogan && (
                <span className="hidden truncate text-xs text-slate-400 md:inline">
                  · {brandSlogan}
                </span>
              )}
            </div>
          </div>

          {activeView === 'missions' && canCreateMission ? (
            <button
              type="button"
              onClick={() => setShowCreateMissionModal(true)}
              className="shrink-0 whitespace-nowrap rounded-lg bg-[#0F4C81] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#0B3A63]"
            >
              {copy.newMission}
            </button>
          ) : (
            canOpenExports &&
            activeView !== 'exports' && (
              <button
                type="button"
                onClick={() => setActiveView('exports')}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F4C81] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#0B3A63]"
              >
                <Download className="h-3.5 w-3.5" />
                {copy.navExportCenter}
              </button>
            )
          )}
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-5 p-5">
          {activeView !== 'dashboard' &&
            activeView !== 'anomalies' &&
            activeView !== 'shiftReports' &&
            activeView !== 'about' && (
              <div className="grid grid-cols-2 divide-x divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white rtl:divide-x-reverse lg:grid-cols-4">
                <div className="px-5 py-3.5">
                  <div className="text-xs text-slate-500">{copy.activeFieldStaff}</div>
                  <div className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                    {metrics.activeStaff}
                  </div>
                </div>
                <div className="px-5 py-3.5">
                  <div className="text-xs text-slate-500">{copy.activeMissions}</div>
                  <div className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                    {metrics.activeMissions}
                  </div>
                </div>
                <div className="px-5 py-3.5">
                  <div className="text-xs text-slate-500">{copy.severeWeatherAlerts}</div>
                  <div
                    className={`mt-1 text-2xl font-semibold tracking-tight tabular-nums ${
                      metrics.weatherAlerts > 0 ? 'text-[#B91C1C]' : 'text-slate-900'
                    }`}
                  >
                    {metrics.weatherAlerts}
                  </div>
                </div>
                <div className="px-5 py-3.5">
                  <div className="text-xs text-slate-500">{copy.pendingApprovals}</div>
                  <div className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                    {metrics.pendingApprovals}
                  </div>
                </div>
              </div>
            )}

          {loading ? (
            <div className="h-[460px] animate-pulse rounded-xl border border-slate-200 bg-white" />
          ) : loadError || !data || !actor ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-[#B91C1C]">
              {loadError ?? 'Unable to initialize management portal.'}
            </div>
          ) : (
            <>
              {activeView === 'dashboard' && (
                <ExecutiveDashboardView
                  locale={locale}
                  users={data.users}
                  departments={data.departments}
                  branches={data.branches}
                  categories={categories}
                  shiftSchedules={data.shiftSchedules}
                  missions={data.missions}
                  attendance={data.attendance}
                  livePositions={data.livePositions}
                  telemetryRunning={telemetryRunning && pageVisible}
                  onToggleTelemetry={onToggleTelemetry}
                  onNavigate={handleDashboardNavigate}
                />
              )}

              {activeView === 'map' && (
                <LiveMapView
                  locale={locale}
                  actor={actor}
                  categories={categories}
                  users={data.users}
                  missions={data.missions}
                  attendance={data.attendance}
                  livePositions={data.livePositions}
                  wsConnected={telemetryRunning && pageVisible}
                  telemetryRunning={telemetryRunning}
                  onToggleTelemetry={onToggleTelemetry}
                />
              )}

              {activeView === 'missions' && (
                <MissionsView
                  locale={locale}
                  authUid={firebaseUser.uid}
                  actor={actor}
                  users={data.users}
                  roles={data.roles}
                  categories={categories}
                  branches={data.branches}
                  missions={data.missions}
                  sites={sites}
                  onRefresh={telemetryRunning ? () => undefined : onRefreshBootstrap}
                  showCreateModal={showCreateMissionModal}
                  setShowCreateModal={setShowCreateMissionModal}
                />
              )}

              {activeView === 'missionsRegistered' && (
                <MissionsRegisteredView
                  locale={locale}
                  authUid={firebaseUser.uid}
                  actor={actor}
                  missions={data.missions}
                  users={data.users}
                  roles={data.roles}
                  categories={categories}
                  livePositions={data.livePositions}
                  onMissionsUpdated={onMissionsUpdated}
                />
              )}

              {activeView === 'attendance' && (
                <AttendanceLedgerView
                  locale={locale}
                  actor={{ id: actor.id, role: actor.role, accessTier }}
                  users={data.users}
                  categories={categories}
                  attendance={data.attendance}
                />
              )}

              {activeView === 'anomalies' && (
                <AnomalyReviewView
                  locale={locale}
                  authUid={firebaseUser.uid}
                  actor={actor}
                  roles={data.roles}
                  attendance={data.attendance}
                  users={data.users}
                  departments={data.departments}
                  onAttendanceUpdated={onAttendanceUpdated}
                />
              )}

              {activeView === 'shiftReports' && (
                <ShiftReportsView
                  locale={locale}
                  actor={{ id: actor.id, role: actor.role, accessTier }}
                  attendance={data.attendance}
                  users={data.users}
                  departments={data.departments}
                  shiftSchedules={data.shiftSchedules}
                />
              )}

              {activeView === 'exports' && (
                <ExportCenterView
                  locale={locale}
                  actor={{ id: actor.id, role: actor.role, accessTier }}
                  attendance={data.attendance}
                  missions={data.missions}
                  users={data.users}
                  categories={categories}
                  departments={data.departments}
                  shiftSchedules={data.shiftSchedules}
                />
              )}

              {activeView === 'team' && (
                <TeamPoliciesView
                  locale={locale}
                  authUid={firebaseUser.uid}
                  actor={actor}
                  users={data.users}
                  roles={data.roles}
                  categories={categories}
                  onRefresh={onRefreshBootstrap}
                />
              )}

              {activeView === 'admin' && (
                <AdminSectionView
                  locale={locale}
                  authUid={firebaseUser.uid}
                  actor={actor}
                  users={data.users}
                  roles={data.roles}
                  permissions={data.permissions}
                  categories={categories}
                  branches={data.branches}
                  departments={data.departments}
                  jobTitles={data.jobTitles}
                  shiftSchedules={data.shiftSchedules}
                  branding={branding}
                  onBrandingChange={onBrandingChange}
                  registrationEnabled={data.registrationEnabled}
                  onRefresh={onRefreshBootstrap}
                  onSyncDirectory={onSyncDirectory}
                  syncingDirectory={syncingDirectory}
                  lastSyncedAt={lastSyncedAt}
                />
              )}

              {activeView === 'audit' && (
                <AuditSecurityView
                  locale={locale}
                  actor={actor}
                  roles={data.roles}
                  permissions={data.permissions}
                  auditLogs={data.auditLogs}
                  notifications={data.notifications}
                  onRefresh={telemetryRunning ? () => undefined : onRefreshBootstrap}
                />
              )}

              {activeView === 'about' && (
                <AboutView locale={locale} authUid={firebaseUser.uid} actor={actor} />
              )}
            </>
          )}
        </main>
      </div>

      <OfflineIndicator
        locale={locale}
        syncing={syncingOfflineQueue}
        onSyncNow={onSyncOfflineQueue}
      />
    </div>
  );
}
