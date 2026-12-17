import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import {
  BANK_TRANSFER_DETAILS,
  COLLEGES_AND_DEPARTMENTS,
  DEPARTMENTS,
  HALLS,
  LEVELS,
  MAX_HOURLY_RATE,
  type AdminTier,
  type CourseItem,
  type TutorApplicationItem,
  type UserProfile,
  type WeeklyAvailability,
} from '../shared/constants.ts';
import { apiRequest } from '../lib/api.ts';
import { TutorAvatar } from './StatusPill.tsx';
import { CourseCatalogSelector } from './CourseCatalogSelector.tsx';

interface AdminOverview {
  adminTier: AdminTier;
  paystackLiveConfigured: boolean;
  metrics: {
    totalStudents: number;
    activeTutors: number;
    confirmedSessions: number;
    totalRevenue: number;
    pendingApplications: number;
  };
  transactions: Array<{
    id: number;
    appointmentId: number;
    bookingRef: string;
    courseCode: string;
    appointmentStatus: string;
    studentName: string;
    tutorName: string;
    reference: string;
    virtualAccountNumber: string;
    virtualBankName: string;
    expectedAmount: number;
    paidAmount: number;
    status: string;
    webhookSignatureValid: boolean;
    webhookPayloadJson: string | null;
    studentPaidAt: string | null;
    verifiedAt: string | null;
    createdAt: string;
  }>;
  courses: CourseItem[];
}

interface ManagedAdmin {
  id: number;
  username: string;
  fullName: string;
  email: string;
  adminTier: AdminTier;
  createdAt: string;
}

interface AdminDashboardViewProps {
  currentUser: UserProfile;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
  onDataMutated: () => void;
}

const DEFAULT_ADMIN_WEEKLY: WeeklyAvailability = {
  Mon: ['15:00', '16:00', '17:00'],
  Tue: ['15:00', '16:00', '17:00'],
  Wed: ['15:00', '16:00', '17:00'],
  Thu: ['15:00', '16:00', '17:00'],
  Fri: ['14:00', '15:00', '16:00'],
  Sat: ['10:00', '11:00', '12:00'],
  Sun: [],
};

export function AdminDashboardView({ currentUser, onToast, onDataMutated }: AdminDashboardViewProps) {
  const isInitialMain = currentUser.adminTier === 'main';
  const [tab, setTab] = useState<'applications' | 'tutors' | 'payments' | 'courses' | 'admins'>(
    isInitialMain ? 'applications' : 'tutors'
  );
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [applications, setApplications] = useState<TutorApplicationItem[]>([]);
  const [managedTutors, setManagedTutors] = useState<
    Array<{
      tutorProfileId: number;
      userId: number;
      username: string;
      fullName: string;
      email: string;
      department: string;
      hall: string;
      hourlyRate: number;
      hasPassword: boolean;
      pendingRequestsCount: number;
    }>
  >([]);
  const [managedAdmins, setManagedAdmins] = useState<ManagedAdmin[]>([]);
  const [loading, setLoading] = useState(true);
  const [passwordTarget, setPasswordTarget] = useState<{
    userId: number;
    fullName: string;
    email: string;
  } | null>(null);
  const [newTutorLoginPassword, setNewTutorLoginPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  // Add Sub-Admin form (Main Admin only)
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [savingAdmin, setSavingAdmin] = useState(false);

  // Confirmation modal for removing an Admin or Tutor
  const [removeTarget, setRemoveTarget] = useState<{
    kind: 'admin' | 'tutor';
    userId: number;
    fullName: string;
    email: string;
  } | null>(null);
  const [removingTarget, setRemovingTarget] = useState(false);

  // Change Admin Password modal
  const [showChangeAdminPw, setShowChangeAdminPw] = useState(false);
  const [currentAdminPw, setCurrentAdminPw] = useState('');
  const [nextAdminPw, setNextAdminPw] = useState('');
  const [changingAdminPw, setChangingAdminPw] = useState(false);

  // Add New Tutor Modal state
  const [showAddTutor, setShowAddTutor] = useState(false);
  const [tutorMode, setTutorMode] = useState<'promote' | 'create'>('promote');
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    Array<{
      id: number;
      username: string;
      fullName: string;
      email: string;
      role: string;
      department: string;
      hall: string;
    }>
  >([]);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRegNumber, setNewRegNumber] = useState('');
  const [newDepartment, setNewDepartment] = useState<string>(DEPARTMENTS[2] || DEPARTMENTS[0]);
  const [newLevel, setNewLevel] = useState<number>(300);
  const [newRoom, setNewRoom] = useState('A101');
  const [tutorHall, setTutorHall] = useState<string>(HALLS[0]);
  const [tutorRate, setTutorRate] = useState<number>(2000);
  const [tutorSelectedCourses, setTutorSelectedCourses] = useState<string[]>(['GET220', 'EIE221']);
  const [tutorBio, setTutorBio] = useState('');
  const [savingTutor, setSavingTutor] = useState(false);

  // Add course form (Level -> General or College -> Department -> Code & Name)
  const [courseLevel, setCourseLevel] = useState<number>(200);
  const [courseScope, setCourseScope] = useState<string>(COLLEGES_AND_DEPARTMENTS[0].college);
  const [courseDept, setCourseDept] = useState<string>(COLLEGES_AND_DEPARTMENTS[0].departments[0]);
  const [courseCode, setCourseCode] = useState('');
  const [courseTitle, setCourseTitle] = useState('');
  const [catalogFilterLevel, setCatalogFilterLevel] = useState<'all' | number>('all');
  const [catalogFilterScope, setCatalogFilterScope] = useState<string>('all');

  // Inspect webhook log payload
  const [inspectedWebhook, setInspectedWebhook] = useState<string | null>(null);

  async function loadAdminData() {
    setLoading(true);
    try {
      const [ov, tuts] = await Promise.all([
        apiRequest<AdminOverview>('/api/admin/overview'),
        apiRequest<{ tutors: any[] }>('/api/admin/tutors'),
      ]);
      setOverview(ov);
      setManagedTutors(tuts.tutors);

      if (ov.adminTier === 'main') {
        const [apps, adminsRes] = await Promise.all([
          apiRequest<{ applications: TutorApplicationItem[] }>('/api/admin/applications'),
          apiRequest<{ admins: ManagedAdmin[] }>('/api/admin/admins'),
        ]);
        setApplications(apps.applications);
        setManagedAdmins(adminsRes.admins);
      } else {
        setApplications([]);
        setManagedAdmins([]);
        if (!['tutors', 'payments', 'courses'].includes(tab)) {
          setTab('tutors');
        }
      }
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function handleSetTutorPassword(e: FormEvent) {
    e.preventDefault();
    if (!passwordTarget) return;
    setSavingPassword(true);
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/admin/tutors/${passwordTarget.userId}/set-password`,
        {
          method: 'POST',
          body: JSON.stringify({ password: newTutorLoginPassword }),
        }
      );
      onToast(res.message);
      setPasswordTarget(null);
      setNewTutorLoginPassword('');
      loadAdminData();
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleChangeAdminPassword(e: FormEvent) {
    e.preventDefault();
    setChangingAdminPw(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/admin/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: currentAdminPw,
          newPassword: nextAdminPw,
        }),
      });
      onToast(res.message);
      setShowChangeAdminPw(false);
      setCurrentAdminPw('');
      setNextAdminPw('');
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setChangingAdminPw(false);
    }
  }

  async function handleAddAdmin(e: FormEvent) {
    e.preventDefault();
    setSavingAdmin(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/admin/admins', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newAdminName,
          email: newAdminEmail,
          password: newAdminPassword,
        }),
      });
      onToast(res.message);
      setNewAdminName('');
      setNewAdminEmail('');
      setNewAdminPassword('');
      loadAdminData();
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setSavingAdmin(false);
    }
  }

  async function handleConfirmRemove() {
    if (!removeTarget) return;
    setRemovingTarget(true);
    try {
      const endpoint =
        removeTarget.kind === 'admin'
          ? `/api/admin/admins/${removeTarget.userId}`
          : `/api/admin/tutors/${removeTarget.userId}`;
      const res = await apiRequest<{ message: string }>(endpoint, { method: 'DELETE' });
      onToast(res.message);
      setRemoveTarget(null);
      loadAdminData();
      onDataMutated();
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setRemovingTarget(false);
    }
  }

  useEffect(() => {
    loadAdminData();
  }, []);

  useEffect(() => {
    if (!showAddTutor || tutorMode !== 'promote') return;
    apiRequest<{ users: any[] }>(`/api/admin/users/search?q=${encodeURIComponent(userSearchQuery)}`)
      .then((res) => setSearchResults(res.users))
      .catch(() => {});
  }, [showAddTutor, tutorMode, userSearchQuery]);

  async function handleReviewApplication(id: number, action: 'approve' | 'reject') {
    try {
      const res = await apiRequest<{ message: string }>(`/api/admin/applications/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onToast(res.message);
      loadAdminData();
      onDataMutated();
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  }

  function toggleAdminTutorCourse(code: string) {
    setTutorSelectedCourses((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  }

  async function handleAddTutorSubmit(e: FormEvent) {
    e.preventDefault();
    if (tutorSelectedCourses.length === 0) {
      onToast('Select at least one course this tutor can teach.', 'error');
      return;
    }

    setSavingTutor(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/admin/tutors', {
        method: 'POST',
        body: JSON.stringify({
          mode: tutorMode,
          existingUserId: selectedUserId,
          username: newUsername,
          fullName: newFullName,
          email: newEmail,
          password: newPassword,
          regNumber: newRegNumber,
          department: newDepartment,
          level: newLevel,
          roomNumber: newRoom,
          hall: tutorHall,
          bio: tutorBio,
          hourlyRate: tutorRate,
          courses: tutorSelectedCourses,
          weeklyAvailability: DEFAULT_ADMIN_WEEKLY,
        }),
      });
      onToast(res.message);
      setShowAddTutor(false);
      setSelectedUserId(null);
      setTutorBio('');
      loadAdminData();
      onDataMutated();
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setSavingTutor(false);
    }
  }

  async function handleManualVerifyTxn(txnId: number) {
    try {
      const res = await apiRequest<{ message: string }>(`/api/admin/transactions/${txnId}/manual-verify`, {
        method: 'POST',
      });
      onToast(res.message);
      loadAdminData();
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  }

  function handleCourseScopeChange(nextScope: string) {
    setCourseScope(nextScope);
    if (nextScope === 'General') {
      setCourseDept('General');
    } else {
      const found = COLLEGES_AND_DEPARTMENTS.find((c) => c.college === nextScope);
      if (found) {
        setCourseDept(found.departments[0]);
      }
    }
  }

  async function handleAddCourse(e: FormEvent) {
    e.preventDefault();
    try {
      const isGeneral = courseScope === 'General';
      const res = await apiRequest<{ message: string }>('/api/admin/courses', {
        method: 'POST',
        body: JSON.stringify({
          level: courseLevel,
          scope: isGeneral ? 'General' : 'College',
          college: courseScope,
          department: isGeneral ? 'General' : courseDept,
          courseCode,
          courseTitle,
        }),
      });
      onToast(res.message);
      setCourseCode('');
      setCourseTitle('');
      loadAdminData();
      onDataMutated();
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  }

  async function handleDeleteCourse(id: number) {
    try {
      await apiRequest(`/api/admin/courses/${id}`, { method: 'DELETE' });
      onToast('Course removed.');
      loadAdminData();
      onDataMutated();
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  }

  async function handleGlobalSaturdayReset() {
    try {
      const res = await apiRequest<{ message: string }>('/api/admin/saturday-reset', {
        method: 'POST',
      });
      onToast(res.message);
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  }

  if (loading || !overview) {
    return <div className="h-64 rounded-2xl border border-slate-200 bg-white animate-pulse" />;
  }

  const isMainAdmin = overview.adminTier === 'main';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-violet-800" />
            <h1 className="text-2xl font-bold text-slate-900">
              {isMainAdmin ? 'Main Admin Console' : 'Sub-Admin Console'}
            </h1>
          </div>
          <p className="text-sm text-slate-600 mt-0.5">
            {isMainAdmin
              ? 'Full authority: manage admins, review tutor applications, add or remove tutors, verify payments, and add or remove courses.'
              : 'Sub-Admin permissions: add new tutors, approve pending transactions, and add or remove courses.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowChangeAdminPw(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Change Admin Password
          </button>
          {isMainAdmin && (
            <button
              type="button"
              onClick={handleGlobalSaturdayReset}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Run Saturday Reset
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAddTutor(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-950 whitespace-nowrap"
          >
            <UserPlus className="h-4 w-4" />
            + Add New Tutor
          </button>
        </div>
      </div>

      {/* Live Metrics Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <span className="text-xs font-medium text-slate-500">Verified Students</span>
          <p className="mt-1 text-2xl font-bold font-mono text-slate-900 tabular-nums">
            {overview.metrics.totalStudents}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <span className="text-xs font-medium text-slate-500">Active Tutors</span>
          <p className="mt-1 text-2xl font-bold font-mono text-blue-800 tabular-nums">
            {overview.metrics.activeTutors}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <span className="text-xs font-medium text-slate-500">Confirmed Sessions</span>
          <p className="mt-1 text-2xl font-bold font-mono text-emerald-700 tabular-nums">
            {overview.metrics.confirmedSessions}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <span className="text-xs font-medium text-slate-500">Settled Revenue</span>
          <p className="mt-1 text-2xl font-bold font-mono text-slate-900 tabular-nums">
            ₦{overview.metrics.totalRevenue.toLocaleString()}
          </p>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 w-full sm:w-fit overflow-x-auto">
        {isMainAdmin && (
          <button
            type="button"
            onClick={() => setTab('applications')}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${
              tab === 'applications' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Tutor Applications ({overview.metrics.pendingApplications} pending)
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab('tutors')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${
            tab === 'tutors' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          {isMainAdmin ? `Manage Tutors (${managedTutors.length})` : `Tutors (${managedTutors.length})`}
        </button>
        <button
          type="button"
          onClick={() => setTab('payments')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${
            tab === 'payments' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          Approve Transactions ({overview.transactions.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('courses')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${
            tab === 'courses' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          Courses ({overview.courses.length})
        </button>
        {isMainAdmin && (
          <button
            type="button"
            onClick={() => setTab('admins')}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${
              tab === 'admins' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Manage Admins ({managedAdmins.length})
          </button>
        )}
      </div>

      {/* TAB: MANAGE ADMINS (MAIN ADMIN ONLY) */}
      {isMainAdmin && tab === 'admins' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddAdmin}
            className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-5 space-y-4 h-fit"
          >
            <div>
              <h3 className="text-base font-bold text-slate-900">Add New Sub-Admin</h3>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Added administrators can sign in at <span className="font-mono">/admin</span> and can only{' '}
                <span className="font-semibold text-slate-800">add new tutors</span> or{' '}
                <span className="font-semibold text-slate-800">approve transactions</span>.
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Full Name (Optional)
              </label>
              <input
                type="text"
                value={newAdminName}
                onChange={(e) => setNewAdminName(e.target.value)}
                placeholder="e.g. Tunde Bakare"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-violet-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Admin Email (@stu.cu.edu.ng)
              </label>
              <input
                type="email"
                required
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                placeholder="subadmin@stu.cu.edu.ng"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono focus:border-violet-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Password (min 8 characters)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newAdminPassword}
                onChange={(e) => setNewAdminPassword(e.target.value)}
                placeholder="Assign login password"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-violet-700 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={savingAdmin}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-violet-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-950 disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" />
              {savingAdmin ? 'Adding Admin...' : 'Add Sub-Admin'}
            </button>
          </form>

          <div className="lg:col-span-8 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Administrator</th>
                  <th className="px-4 py-3 font-semibold">Access Tier</th>
                  <th className="px-4 py-3 font-semibold">Allowed Scope</th>
                  <th className="px-4 py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {managedAdmins.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{a.fullName}</div>
                      <div className="font-mono text-[11px] text-slate-500">{a.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          a.adminTier === 'main'
                            ? 'bg-violet-50 text-violet-900 border border-violet-200'
                            : 'bg-blue-50 text-blue-800 border border-blue-200'
                        }`}
                      >
                        {a.adminTier === 'main' ? 'Main Admin' : 'Sub-Admin'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {a.adminTier === 'main'
                        ? 'Full Platform Authority'
                        : 'Add Tutors & Approve Transactions'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {a.adminTier === 'main' ? (
                        <span className="text-[11px] font-medium text-slate-400">Primary</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setRemoveTarget({
                              kind: 'admin',
                              userId: a.id,
                              fullName: a.fullName,
                              email: a.email,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                        >
                          <Trash2 className="h-3 w-3" />
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: MANAGE TUTORS & LOGIN ACCESS */}
      {tab === 'tutors' && (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">Tutor & Email</th>
                <th className="px-4 py-3 font-semibold">Department & Hall</th>
                <th className="px-4 py-3 font-semibold text-right">Rate</th>
                <th className="px-4 py-3 font-semibold">Incoming Requests</th>
                <th className="px-4 py-3 font-semibold">Login Status</th>
                {isMainAdmin && <th className="px-4 py-3 font-semibold text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {managedTutors.map((t) => (
                <tr key={t.userId} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{t.fullName}</div>
                    <div className="font-mono text-[11px] text-slate-500">{t.email}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {t.department} · {t.hall} Hall
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                    ₦{t.hourlyRate.toLocaleString()}/hr
                  </td>
                  <td className="px-4 py-3 font-mono font-semibold text-amber-700 tabular-nums">
                    {t.pendingRequestsCount} awaiting tutor
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        t.hasPassword
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {t.hasPassword ? 'Password Set' : 'Seeded (No Password)'}
                    </span>
                  </td>
                  {isMainAdmin && (
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setPasswordTarget({ userId: t.userId, fullName: t.fullName, email: t.email });
                          setNewTutorLoginPassword('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <KeyRound className="h-3 w-3" />
                        {t.hasPassword ? 'Reset Password' : 'Set Password'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRemoveTarget({
                            kind: 'tutor',
                            userId: t.userId,
                            fullName: t.fullName,
                            email: t.email,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="h-3 w-3" />
                        Remove
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 1: APPLICATIONS */}
      {isMainAdmin && tab === 'applications' && (
        <div className="space-y-4">
          {applications.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No tutor applications submitted yet.
            </div>
          ) : (
            applications.map((app) => (
              <div
                key={app.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-4">
                  <TutorAvatar name={app.fullName} photoData={app.photoData} size="md" />
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">{app.fullName}</h3>
                      <span className="font-mono text-xs text-slate-500">{app.email}</span>
                    </div>
                    <p className="text-xs text-slate-600">
                      {app.department} · {app.level}L · {app.hall} Hall ·{' '}
                      <span className="font-mono font-bold text-slate-900">
                        ₦{app.hourlyRate.toLocaleString()}/hr
                      </span>
                    </p>
                    <p className="text-xs font-mono font-semibold text-blue-800">
                      Courses: {app.courses.join(', ')}
                    </p>
                    <p className="text-xs text-slate-700 max-w-2xl">{app.bio}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {app.status === 'pending' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleReviewApplication(app.id, 'approve')}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReviewApplication(app.id, 'reject')}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-800 hover:bg-red-100"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </>
                  ) : (
                    <span
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${
                        app.status === 'approved'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-red-50 text-red-800 border border-red-200'
                      }`}
                    >
                      {app.status}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 2: APPROVE TRANSACTIONS (ACCESS BANK MANUAL VERIFICATION) */}
      {tab === 'payments' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="font-bold text-slate-900">
                Collection Account:{' '}
                <span className="font-mono text-blue-900">
                  {BANK_TRANSFER_DETAILS.bankName} · {BANK_TRANSFER_DETAILS.accountNumber}
                </span>
              </div>
              <p className="text-slate-700">
                Students transfer to <span className="font-semibold">{BANK_TRANSFER_DETAILS.bankName} ({BANK_TRANSFER_DETAILS.accountNumber})</span> and click{' '}
                <span className="font-semibold">&ldquo;I Have Paid&rdquo;</span>. Check the bank account for matching credit, then click{' '}
                <span className="font-semibold text-emerald-800">Approve Transaction</span> (available to any approved admin) to confirm the appointment.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">Reference & Booking</th>
                <th className="px-4 py-3 font-semibold">Student / Tutor</th>
                <th className="px-4 py-3 font-semibold">Bank Account</th>
                <th className="px-4 py-3 font-semibold text-right">Amount</th>
                <th className="px-4 py-3 font-semibold">Payment Status</th>
                <th className="px-4 py-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.transactions.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3">
                    <div className="font-mono font-bold text-slate-900">{t.reference}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {t.bookingRef} · {t.courseCode}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{t.studentName}</div>
                    <div className="text-[11px] text-slate-500">to {t.tutorName}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700">
                    <div>{t.virtualAccountNumber}</div>
                    <div className="text-[11px] text-slate-500">{t.virtualBankName}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                    ₦{t.expectedAmount.toLocaleString()}
                  </td>
                  <td className="px-4 py-3 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${
                          t.status === 'success'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : t.status === 'pending' && t.studentPaidAt
                              ? 'bg-amber-50 text-amber-900 border border-amber-200'
                              : t.status === 'pending'
                                ? 'bg-blue-50 text-blue-800 border border-blue-200'
                                : 'bg-red-50 text-red-800 border border-red-200'
                        }`}
                      >
                        {t.status === 'success'
                          ? 'Confirmed'
                          : t.status === 'pending' && t.studentPaidAt
                            ? 'I Have Paid Submitted'
                            : t.status}
                      </span>
                    </div>
                    {t.studentPaidAt && t.status === 'pending' && (
                      <div className="text-[11px] text-amber-800 font-medium">
                        Marked paid {t.studentPaidAt.slice(0, 16).replace('T', ' ')} UTC
                      </div>
                    )}
                    {t.verifiedAt && t.status === 'success' && (
                      <div className="text-[11px] text-emerald-700 font-medium">
                        Approved {t.verifiedAt.slice(0, 16).replace('T', ' ')} UTC
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    {t.webhookPayloadJson && (
                      <button
                        type="button"
                        onClick={() => setInspectedWebhook(t.webhookPayloadJson)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Audit Log
                      </button>
                    )}
                    {t.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => handleManualVerifyTxn(t.id)}
                        className="rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-800"
                      >
                        Approve Transaction
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* TAB 3: COURSES CATALOG (MAIN & SUB ADMIN) */}
      {tab === 'courses' && (() => {
        const selectedCollegeObj = COLLEGES_AND_DEPARTMENTS.find((c) => c.college === courseScope);
        const filteredCatalog = overview.courses.filter((c) => {
          if (catalogFilterLevel !== 'all' && c.level !== catalogFilterLevel) return false;
          if (catalogFilterScope === 'General') return c.college === 'General';
          if (catalogFilterScope !== 'all' && c.college !== catalogFilterScope) return false;
          return true;
        });

        return (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleAddCourse}
              className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-5 space-y-4 h-fit"
            >
              <div>
                <h3 className="text-base font-bold text-slate-900">Add Course to Catalog</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Added courses immediately become selectable by campus tutors.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">1. Level</label>
                <select
                  value={courseLevel}
                  onChange={(e) => setCourseLevel(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                >
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {l} Level
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  2. General or College
                </label>
                <select
                  value={courseScope}
                  onChange={(e) => handleCourseScopeChange(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                >
                  <option value="General">General (University-wide Course)</option>
                  {COLLEGES_AND_DEPARTMENTS.map((c) => (
                    <option key={c.college} value={c.college}>
                      {c.college}
                    </option>
                  ))}
                </select>
              </div>

              {selectedCollegeObj && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    3. Department ({selectedCollegeObj.college})
                  </label>
                  <select
                    value={courseDept}
                    onChange={(e) => setCourseDept(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                  >
                    {selectedCollegeObj.departments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {selectedCollegeObj ? '4. Course Code' : '3. Course Code'}
                </label>
                <input
                  type="text"
                  required
                  value={courseCode}
                  onChange={(e) => setCourseCode(e.target.value.toUpperCase())}
                  placeholder={courseScope === 'General' ? 'e.g. GST111' : 'e.g. GET220'}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono uppercase focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {selectedCollegeObj ? '5. Course Name / Title' : '4. Course Name / Title'}
                </label>
                <input
                  type="text"
                  required
                  value={courseTitle}
                  onChange={(e) => setCourseTitle(e.target.value)}
                  placeholder="e.g. Engineering Mechanics"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Course
              </button>
            </form>

            <div className="lg:col-span-8 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3">
                <span className="text-xs font-semibold text-slate-700">
                  Catalog Courses ({filteredCatalog.length})
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={catalogFilterLevel}
                    onChange={(e) =>
                      setCatalogFilterLevel(
                        e.target.value === 'all' ? 'all' : Number(e.target.value)
                      )
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="all">All Levels</option>
                    {LEVELS.map((l) => (
                      <option key={l} value={l}>
                        {l}L
                      </option>
                    ))}
                  </select>
                  <select
                    value={catalogFilterScope}
                    onChange={(e) => setCatalogFilterScope(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs max-w-[240px]"
                  >
                    <option value="all">All Colleges & General</option>
                    <option value="General">General</option>
                    {COLLEGES_AND_DEPARTMENTS.map((c) => (
                      <option key={c.college} value={c.college}>
                        {c.college}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Code & Level</th>
                      <th className="px-4 py-3 font-semibold">Course Name</th>
                      <th className="px-4 py-3 font-semibold">College & Department</th>
                      <th className="px-4 py-3 font-semibold text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCatalog.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                          No courses match this filter.
                        </td>
                      </tr>
                    ) : (
                      filteredCatalog.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <span className="font-mono font-bold text-blue-800">{c.courseCode}</span>
                            <span className="ml-2 font-mono text-[11px] text-slate-500 tabular-nums">
                              {c.level}L
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-medium text-slate-900">{c.courseTitle}</td>
                          <td className="px-4 py-2.5 text-slate-600">
                            {c.college === 'General' ? (
                              <span className="font-medium text-slate-800">General (University-wide)</span>
                            ) : (
                              <div>
                                <div className="font-medium text-slate-800">{c.department}</div>
                                <div className="text-[11px] text-slate-500">{c.college}</div>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteCourse(c.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                              aria-label={`Remove ${c.courseCode}`}
                            >
                              <Trash2 className="h-3 w-3" />
                              Remove
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* + ADD NEW TUTOR MODAL */}
      {showAddTutor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 className="text-lg font-bold text-slate-900">+ Add / Promote Campus Tutor</h2>
              <button
                type="button"
                onClick={() => setShowAddTutor(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setTutorMode('promote')}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold ${
                    tutorMode === 'promote' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Promote Existing Student
                </button>
                <button
                  type="button"
                  onClick={() => setTutorMode('create')}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold ${
                    tutorMode === 'create' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Create New Tutor Account
                </button>
              </div>

              <form onSubmit={handleAddTutorSubmit} className="space-y-4">
                {tutorMode === 'promote' ? (
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Search Student by Username or @stu.cu.edu.ng Email
                    </label>
                    <div className="relative">
                      <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        value={userSearchQuery}
                        onChange={(e) => setUserSearchQuery(e.target.value)}
                        placeholder="Search username, full name, or email..."
                        className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-xs"
                      />
                    </div>
                    <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                      {searchResults.map((u) => {
                        const selected = selectedUserId === u.id;
                        return (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => {
                              setSelectedUserId(u.id);
                              setTutorHall(u.hall);
                            }}
                            className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between ${
                              selected ? 'bg-violet-50 text-violet-950 font-semibold' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div>
                              <div>{u.fullName} (@{u.username})</div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {u.email} · {u.department}
                              </div>
                            </div>
                            <span className="text-[11px] uppercase font-mono text-slate-500">{u.role}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                      <input
                        type="text"
                        required
                        value={newFullName}
                        onChange={(e) => setNewFullName(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Username</label>
                      <input
                        type="text"
                        required
                        value={newUsername}
                        onChange={(e) => setNewUsername(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        @stu.cu.edu.ng Email
                      </label>
                      <input
                        type="email"
                        required
                        value={newEmail}
                        onChange={(e) => setNewEmail(e.target.value)}
                        placeholder="tutor.name@stu.cu.edu.ng"
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Department</label>
                      <select
                        value={newDepartment}
                        onChange={(e) => setNewDepartment(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                      >
                        {COLLEGES_AND_DEPARTMENTS.map((c) => (
                          <optgroup key={c.college} label={c.college}>
                            {c.departments.map((d) => (
                              <option key={d} value={d}>
                                {d}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Level</label>
                        <select
                          value={newLevel}
                          onChange={(e) => setNewLevel(Number(e.target.value))}
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                        >
                          {LEVELS.map((l) => (
                            <option key={l} value={l}>
                              {l}L
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Room</label>
                        <input
                          type="text"
                          value={newRoom}
                          onChange={(e) => setNewRoom(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Reg Number</label>
                      <input
                        type="text"
                        value={newRegNumber}
                        onChange={(e) => setNewRegNumber(e.target.value)}
                        placeholder="22CH031200"
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Initial Password
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Hall of Residence
                    </label>
                    <select
                      value={tutorHall}
                      onChange={(e) => setTutorHall(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      {HALLS.map((h) => (
                        <option key={h} value={h}>
                          {h} Hall
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Hourly Rate (≤ ₦3,000)
                    </label>
                    <input
                      type="number"
                      required
                      min={500}
                      max={MAX_HOURLY_RATE}
                      step={100}
                      value={tutorRate}
                      onChange={(e) => setTutorRate(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <CourseCatalogSelector
                      courses={overview.courses}
                      selectedCourses={tutorSelectedCourses}
                      onToggleCourse={toggleAdminTutorCourse}
                      title="Courses Taught by Tutor"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tutor Bio</label>
                    <textarea
                      required
                      minLength={15}
                      rows={2}
                      value={tutorBio}
                      onChange={(e) => setTutorBio(e.target.value)}
                      placeholder="Academic standing and courses mentored..."
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingTutor || (tutorMode === 'promote' && !selectedUserId)}
                  className="w-full rounded-xl bg-violet-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-950 disabled:opacity-50"
                >
                  {savingTutor ? 'Assigning Tutor Profile...' : 'Confirm & Activate Tutor'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Webhook Payload Modal */}
      {inspectedWebhook && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Verified Payment Webhook Payload</h3>
              <button
                type="button"
                onClick={() => setInspectedWebhook(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="max-h-72 overflow-auto rounded-xl bg-slate-950 p-4 text-[11px] font-mono text-emerald-300">
              {JSON.stringify(JSON.parse(inspectedWebhook), null, 2)}
            </pre>
          </div>
        </div>
      )}

      {/* Set Tutor Login Password Modal */}
      {passwordTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSetTutorPassword}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Set Tutor Login Password</h3>
              <button
                type="button"
                onClick={() => setPasswordTarget(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Assign a password for <span className="font-semibold text-slate-900">{passwordTarget.fullName}</span> (
              <span className="font-mono">{passwordTarget.email}</span>) so you can sign in to their Tutor Hub.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                New Password (min 8 characters)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newTutorLoginPassword}
                onChange={(e) => setNewTutorLoginPassword(e.target.value)}
                placeholder="Enter password for this tutor"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-violet-700 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={savingPassword}
              className="w-full rounded-xl bg-violet-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-950 disabled:opacity-60"
            >
              {savingPassword ? 'Saving...' : 'Save Password & Enable Login'}
            </button>
          </form>
        </div>
      )}

      {/* Change Admin Password Modal */}
      {showChangeAdminPw && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleChangeAdminPassword}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Change Admin Password</h3>
              <button
                type="button"
                onClick={() => setShowChangeAdminPw(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Current Admin Password
              </label>
              <input
                type="password"
                required
                value={currentAdminPw}
                onChange={(e) => setCurrentAdminPw(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-violet-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                New Admin Password (min 8 characters)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={nextAdminPw}
                onChange={(e) => setNextAdminPw(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-violet-700 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={changingAdminPw}
              className="w-full rounded-xl bg-violet-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-950 disabled:opacity-60"
            >
              {changingAdminPw ? 'Updating...' : 'Update Admin Password'}
            </button>
          </form>
        </div>
      )}

      {/* Confirm Removal Modal (Admins & Tutors) */}
      {removeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {removeTarget.kind === 'admin' ? 'Remove Sub-Admin' : 'Remove Campus Tutor'}
              </h3>
              <button
                type="button"
                onClick={() => setRemoveTarget(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-sm font-medium text-slate-800">
              Are you sure you want to remove &ldquo;{removeTarget.fullName}&rdquo;?
            </p>
            <p className="text-xs text-slate-500">
              {removeTarget.kind === 'admin'
                ? `${removeTarget.email} will immediately lose Sub-Admin access to /admin.`
                : `${removeTarget.email} will be removed from the campus tutor directory and Tutor Hub.`}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRemoveTarget(null)}
                disabled={removingTarget}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRemove}
                disabled={removingTarget}
                className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {removingTarget ? 'Removing...' : 'Yes, Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
