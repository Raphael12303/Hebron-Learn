import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { CalendarClock, CheckCircle2, LockKeyhole, RotateCcw, Trash2, Upload } from 'lucide-react';
import {
  DAYS_OF_WEEK,
  HALLS,
  HOURLY_SLOTS,
  MAX_HOURLY_RATE,
  type AppointmentItem,
  type CourseItem,
  type TutorApplicationItem,
  type UserProfile,
  type WeeklyAvailability,
} from '../shared/constants.ts';
import { apiRequest, setAuthToken } from '../lib/api.ts';
import { StatusPill } from './StatusPill.tsx';
import { CourseCatalogSelector } from './CourseCatalogSelector.tsx';

interface TutorHubViewProps {
  currentUser: UserProfile | null;
  courses: CourseItem[];
  mode: 'apply' | 'hub';
  onRefreshUser: () => void;
  onStudentVerified: (user: UserProfile) => void;
  onOpenRegister: () => void;
  onDataMutated?: () => void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

function createEmptyGrid(): WeeklyAvailability {
  return {
    Mon: ['15:00', '16:00'],
    Tue: ['15:00', '16:00'],
    Wed: ['15:00', '16:00'],
    Thu: ['15:00', '16:00'],
    Fri: ['14:00', '15:00'],
    Sat: ['10:00', '11:00'],
    Sun: [],
  };
}

export function TutorHubView({
  currentUser,
  courses,
  mode,
  onRefreshUser,
  onStudentVerified,
  onOpenRegister,
  onDataMutated,
  onToast,
}: TutorHubViewProps) {
  const [application, setApplication] = useState<TutorApplicationItem | null>(null);
  const [loading, setLoading] = useState(true);

  // Student credential gate state for Become a Tutor
  const [credentialsConfirmed, setCredentialsConfirmed] = useState(false);
  const [studentIdentifier, setStudentIdentifier] = useState(currentUser?.email || '');
  const [studentPassword, setStudentPassword] = useState('');
  const [verifyingStudent, setVerifyingStudent] = useState(false);
  const [verifyError, setVerifyError] = useState('');

  // Application / Settings form state
  const [catalogCourses, setCatalogCourses] = useState<CourseItem[]>(courses);
  const [bio, setBio] = useState('');
  const [hourlyRate, setHourlyRate] = useState<number>(2000);
  const [savingRate, setSavingRate] = useState(false);
  const [hall, setHall] = useState<string>(currentUser?.hall || HALLS[0]);
  const [selectedCourses, setSelectedCourses] = useState<string[]>([]);
  const [weeklyGrid, setWeeklyGrid] = useState<WeeklyAvailability>(createEmptyGrid);
  const [photoData, setPhotoData] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Tutor Hub state
  const [hubAppointments, setHubAppointments] = useState<AppointmentItem[]>([]);
  const [overrides, setOverrides] = useState<
    Array<{ id: number; overrideDate: string; slots: string[]; note: string | null }>
  >([]);
  const [overrideDate, setOverrideDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [overrideSlots, setOverrideSlots] = useState<string[]>([]);
  const [overrideNote, setOverrideNote] = useState('');
  const [saveAsDefault, setSaveAsDefault] = useState(true);

  useEffect(() => {
    if (currentUser?.email && !studentIdentifier) {
      setStudentIdentifier(currentUser.email);
    }
    if (currentUser?.hall) {
      setHall(currentUser.hall);
    }
    if (!currentUser) {
      setCredentialsConfirmed(false);
      setApplication(null);
    }
  }, [currentUser?.id, currentUser?.email, currentUser?.hall]);

  useEffect(() => {
    setCatalogCourses(courses);
  }, [courses]);

  async function loadData() {
    setLoading(true);
    try {
      const coursesRes = await apiRequest<{ courses: CourseItem[] }>('/api/courses').catch(() => null);
      if (coursesRes?.courses) {
        setCatalogCourses(coursesRes.courses);
      }

      if (!currentUser) {
        setLoading(false);
        return;
      }
      if (currentUser.hasTutorProfile && mode === 'hub') {
        const res = await apiRequest<{
          tutorProfile: {
            bio: string;
            hourlyRate: number;
            hall: string;
            courses: string[];
            weeklyAvailability: WeeklyAvailability;
          };
          appointments: AppointmentItem[];
          overrides: Array<{ id: number; overrideDate: string; slots: string[]; note: string | null }>;
        }>('/api/tutor/hub');
        setBio(res.tutorProfile.bio);
        setHourlyRate(res.tutorProfile.hourlyRate);
        setHall(res.tutorProfile.hall);
        setSelectedCourses(res.tutorProfile.courses);
        setWeeklyGrid(res.tutorProfile.weeklyAvailability);
        setHubAppointments(res.appointments);
        setOverrides(res.overrides);
      } else {
        const res = await apiRequest<{ application: TutorApplicationItem | null }>(
          '/api/tutor-applications/me'
        );
        setApplication(res.application);
      }
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [currentUser?.id, currentUser?.hasTutorProfile, mode]);

  async function handleConfirmStudentCredentials(e: FormEvent) {
    e.preventDefault();
    setVerifyError('');
    setVerifyingStudent(true);
    try {
      const res = await apiRequest<{ verified: boolean; token: string; user: UserProfile }>(
        '/api/auth/verify-student-credentials',
        {
          method: 'POST',
          body: JSON.stringify({
            identifier: studentIdentifier,
            password: studentPassword,
          }),
        }
      );
      setAuthToken(res.token);
      onStudentVerified(res.user);
      setCredentialsConfirmed(true);
      setStudentPassword('');
      setHall(res.user.hall || HALLS[0]);
      onToast(`Student credentials confirmed for ${res.user.fullName}.`);
      const appRes = await apiRequest<{ application: TutorApplicationItem | null }>(
        '/api/tutor-applications/me'
      );
      setApplication(appRes.application);
    } catch (err: any) {
      setVerifyError(err.message);
    } finally {
      setVerifyingStudent(false);
    }
  }

  function handlePhotoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      onToast('Profile photo must be 1MB or smaller.', 'error');
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      onToast('Photo must be PNG, JPG, or WebP.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhotoData(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  function toggleGridSlot(day: string, slot: string) {
    setWeeklyGrid((prev) => {
      const current = prev[day] || [];
      const next = current.includes(slot)
        ? current.filter((s) => s !== slot)
        : [...current, slot].sort();
      return { ...prev, [day]: next };
    });
  }

  function toggleCourse(code: string) {
    setSelectedCourses((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  }

  async function handleSubmitApplication(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/tutor-applications', {
        method: 'POST',
        body: JSON.stringify({
          bio,
          hourlyRate,
          hall,
          courses: selectedCourses,
          weeklyAvailability: weeklyGrid,
          photoData,
        }),
      });
      onToast(res.message);
      loadData();
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRespondBooking(id: number, action: 'accept' | 'decline') {
    try {
      const res = await apiRequest<{ message: string }>(`/api/tutor/appointments/${id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onToast(res.message);
      loadData();
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  }

  async function handleUpdateRate(e: FormEvent) {
    e.preventDefault();
    if (!Number.isInteger(hourlyRate) || hourlyRate < 500 || hourlyRate > MAX_HOURLY_RATE) {
      onToast(`Hourly fee must be between ₦500 and ₦${MAX_HOURLY_RATE.toLocaleString()}/hr.`, 'error');
      return;
    }
    setSavingRate(true);
    try {
      const res = await apiRequest<{ hourlyRate: number; message: string }>('/api/tutor/rate', {
        method: 'PUT',
        body: JSON.stringify({ hourlyRate }),
      });
      setHourlyRate(res.hourlyRate);
      onToast(res.message);
      onDataMutated?.();
      loadData();
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setSavingRate(false);
    }
  }

  async function handleUpdateAvailability(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/tutor/availability', {
        method: 'PUT',
        body: JSON.stringify({
          bio,
          hourlyRate,
          hall,
          courses: selectedCourses,
          weeklyAvailability: weeklyGrid,
          saveAsDefault,
        }),
      });
      onToast(res.message);
      onDataMutated?.();
      loadData();
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveOverride(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest<{ message: string }>('/api/tutor/availability/override', {
        method: 'PUT',
        body: JSON.stringify({
          overrideDate,
          slots: overrideSlots,
          note: overrideNote,
        }),
      });
      onToast(res.message);
      setOverrideNote('');
      loadData();
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  }

  async function handleDeleteOverride(date: string) {
    try {
      await apiRequest(`/api/tutor/availability/override/${encodeURIComponent(date)}`, {
        method: 'DELETE',
      });
      onToast('Date override removed.');
      loadData();
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  }

  async function handleResetWeekly() {
    try {
      const res = await apiRequest<{ message: string }>('/api/tutor/availability/reset-weekly', {
        method: 'POST',
      });
      onToast(res.message);
      loadData();
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  }

  if (loading) {
    return <div className="h-64 rounded-2xl border border-slate-200 bg-white animate-pulse" />;
  }

  // ==========================================
  // VIEW A: BECOME A TUTOR APPLICATION FLOW
  // ==========================================
  if (!currentUser?.hasTutorProfile || mode === 'apply') {
    if (currentUser?.hasTutorProfile) {
      return (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-6 w-6 text-emerald-600" />
            <div>
              <h2 className="text-lg font-bold text-emerald-950">You are a Verified Campus Tutor</h2>
              <p className="text-sm text-emerald-800">
                Open the Tutor Hub in the sidebar to accept requests and adjust your weekly schedule.
              </p>
            </div>
          </div>
        </div>
      );
    }

    if (!credentialsConfirmed) {
      return (
        <div className="max-w-lg space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Become a Campus Peer Tutor</h1>
            <p className="text-sm text-slate-600 mt-1">
              Every tutor must first be a verified student. Confirm your student credentials against our campus database to unlock the tutor application and weekly availability form.
            </p>
          </div>

          <form
            onSubmit={handleConfirmStudentCredentials}
            className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-xs"
          >
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-blue-50 p-2.5 text-blue-700">
                <LockKeyhole className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">Step 1: Confirm Student Credentials</h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Enter your verified <span className="font-mono">@stu.cu.edu.ng</span> email (or username) and student password.
                </p>
              </div>
            </div>

            {verifyError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
                {verifyError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Student Email or Username
              </label>
              <input
                type="text"
                required
                value={studentIdentifier}
                onChange={(e) => setStudentIdentifier(e.target.value)}
                placeholder="jane.doe@stu.cu.edu.ng"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Student Password
              </label>
              <input
                type="password"
                required
                value={studentPassword}
                onChange={(e) => setStudentPassword(e.target.value)}
                placeholder="Enter your student account password"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={verifyingStudent}
              className="w-full rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors"
            >
              {verifyingStudent ? 'Confirming with Database...' : 'Confirm Student Account & Continue'}
            </button>

            <div className="pt-2 border-t border-slate-100 text-center text-xs text-slate-600">
              Don&apos;t have a student account yet?{' '}
              <button
                type="button"
                onClick={onOpenRegister}
                className="font-semibold text-blue-700 hover:underline"
              >
                Create Student Account first
              </button>
            </div>
          </form>
        </div>
      );
    }

    if (application && application.status === 'pending') {
      return (
        <div className="rounded-2xl border border-amber-200 bg-white p-6 max-w-2xl">
          <h2 className="text-xl font-bold text-slate-900">Tutor Application Under Review</h2>
          <p className="mt-1 text-sm text-slate-600">
            Submitted on {application.createdAt.slice(0, 10)}. An administrator will verify your courses and activate your tutor profile shortly.
          </p>
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
            <div>
              <span className="font-semibold text-slate-700">Courses:</span>{' '}
              <span className="font-mono text-blue-800">{application.courses.join(', ')}</span>
            </div>
            <div>
              <span className="font-semibold text-slate-700">Hourly Rate:</span>{' '}
              <span className="font-mono font-bold">₦{application.hourlyRate.toLocaleString()}/hr</span>
            </div>
            <div>
              <span className="font-semibold text-slate-700">Hall:</span> {application.hall} Hall
            </div>
            <p className="text-slate-600 pt-1">{application.bio}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              onRefreshUser();
              loadData();
            }}
            className="mt-4 rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Check Approval Status
          </button>
        </div>
      );
    }

    return (
      <div className="max-w-4xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Step 2: Tutor Application &amp; Weekly Availability</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Student identity confirmed for <span className="font-semibold text-slate-900">{currentUser?.fullName}</span>. Set your hourly rate (capped at ₦{MAX_HOURLY_RATE.toLocaleString()}/hr), select courses you excel in, and publish your weekly availability.
          </p>
        </div>

        {application?.status === 'rejected' && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
            Your previous application was not approved
            {application.reviewerNote ? `: ${application.reviewerNote}` : '.'} You may update and resubmit below.
          </div>
        )}

        <form
          onSubmit={handleSubmitApplication}
          className="rounded-2xl border border-slate-200 bg-white p-6 space-y-6"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Tutor Bio & Academic Strengths
                </label>
                <textarea
                  required
                  minLength={20}
                  rows={3}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Describe your CGPA/course grades, teaching style, and past question prep..."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Hourly Rate (₦500 – ₦{MAX_HOURLY_RATE.toLocaleString()})
                  </label>
                  <input
                    type="number"
                    required
                    min={500}
                    max={MAX_HOURLY_RATE}
                    step={100}
                    value={hourlyRate}
                    onChange={(e) => setHourlyRate(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Hall of Residence
                  </label>
                  <select
                    value={hall}
                    onChange={(e) => setHall(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  >
                    {HALLS.map((h) => (
                      <option key={h} value={h}>
                        {h} Hall
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Profile Photo (≤ 1MB)
              </label>
              <label className="flex flex-col items-center justify-center h-36 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 cursor-pointer p-3 text-center">
                {photoData ? (
                  <img
                    src={photoData}
                    alt="Preview"
                    className="h-24 w-24 rounded-xl object-cover border border-slate-200"
                  />
                ) : (
                  <>
                    <Upload className="h-5 w-5 text-slate-500 mb-1.5" />
                    <span className="text-xs font-medium text-slate-700">Upload PNG/JPG</span>
                    <span className="text-[11px] text-slate-400">Max 1MB</span>
                  </>
                )}
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handlePhotoUpload} className="hidden" />
              </label>
            </div>
          </div>

          <CourseCatalogSelector
            courses={catalogCourses}
            selectedCourses={selectedCourses}
            onToggleCourse={toggleCourse}
            title="Courses Taught"
          />

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">
              Weekly Availability Grid
            </label>
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="p-2 text-left font-semibold text-slate-600">Hour</th>
                    {DAYS_OF_WEEK.map((d) => (
                      <th key={d} className="p-2 text-center font-semibold text-slate-700">
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {HOURLY_SLOTS.map((slot) => (
                    <tr key={slot}>
                      <td className="p-2 font-mono text-slate-600 whitespace-nowrap">{slot}</td>
                      {DAYS_OF_WEEK.map((day) => {
                        const active = (weeklyGrid[day] || []).includes(slot);
                        return (
                          <td key={day} className="p-1 text-center">
                            <button
                              type="button"
                              onClick={() => toggleGridSlot(day, slot)}
                              className={`w-full rounded-md py-1 font-mono text-[11px] transition-colors ${
                                active
                                  ? 'bg-blue-700 text-white font-semibold'
                                  : 'bg-slate-50 text-slate-400 hover:bg-slate-100'
                              }`}
                            >
                              {active ? 'Open' : '—'}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || selectedCourses.length === 0}
            className="rounded-xl bg-blue-700 px-6 py-3 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {submitting ? 'Submitting Application...' : 'Submit Tutor Application'}
          </button>
        </form>
      </div>
    );
  }

  // ==========================================
  // VIEW B: TUTOR HUB (APPROVED TUTORS)
  // ==========================================
  const incomingRequests = hubAppointments.filter((a) => a.status === 'awaiting_tutor');
  const activeOrPast = hubAppointments.filter((a) => a.status !== 'awaiting_tutor');
  const confirmedEarnings = hubAppointments
    .filter((a) => a.status === 'confirmed')
    .reduce((sum, a) => sum + a.totalCost, 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Tutor Hub & Availability</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Accept student booking requests to open Access Bank transfer instructions, adjust your hourly fee, and manage weekly slots.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-right">
            <span className="block text-[11px] text-slate-500">Confirmed Earnings</span>
            <span className="font-mono text-base font-bold text-emerald-700 tabular-nums">
              ₦{confirmedEarnings.toLocaleString()}
            </span>
          </div>
          <button
            type="button"
            onClick={handleResetWeekly}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Saturday Reset
          </button>
        </div>
      </div>

      {/* Quick Hourly Fee Editor (Within Platform Limits) */}
      <form
        onSubmit={handleUpdateRate}
        className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div>
          <h2 className="text-sm font-bold text-slate-900">Your Hourly Tutoring Fee</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Adjust your session fee anytime within campus platform limits (
            <span className="font-mono font-semibold text-slate-900">
              ₦500 – ₦{MAX_HOURLY_RATE.toLocaleString()}/hr
            </span>
            ). New bookings use your updated rate immediately.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="relative">
            <span className="absolute left-3 top-2 text-xs font-mono font-bold text-slate-500">₦</span>
            <input
              type="number"
              required
              min={500}
              max={MAX_HOURLY_RATE}
              step={100}
              value={hourlyRate}
              onChange={(e) => setHourlyRate(Number(e.target.value))}
              aria-label="Hourly fee in Naira"
              className="w-32 rounded-xl border border-slate-300 pl-7 pr-3 py-2 text-sm font-mono font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={savingRate}
            className="rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
          >
            {savingRate ? 'Updating...' : 'Update Fee'}
          </button>
        </div>
      </form>

      {/* Incoming Requests */}
      <section className="space-y-3">
        <h2 className="text-base font-bold text-slate-900">
          Incoming Requests ({incomingRequests.length})
        </h2>
        {incomingRequests.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
            No pending student requests right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {incomingRequests.map((req) => (
              <div key={req.id} className="rounded-2xl border border-amber-200 bg-white p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="font-mono text-xs font-bold text-blue-800">{req.courseCode}</span>
                    <h3 className="text-base font-bold text-slate-900">{req.studentName}</h3>
                    <p className="text-xs text-slate-500">
                      {req.studentDepartment} · {req.studentHall} Hall ({req.studentRoom})
                    </p>
                  </div>
                  <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                    ₦{req.totalCost.toLocaleString()}
                  </span>
                </div>
                <p className="text-xs text-slate-700">
                  {req.sessionDate} · {req.timeSlots.join(', ')} ({req.durationHours}h) · {req.venue}
                  {req.customVenueDetail ? ` (${req.customVenueDetail})` : ''}
                </p>
                {req.notes && (
                  <p className="text-xs text-slate-600 bg-slate-50 rounded-lg p-2.5">{req.notes}</p>
                )}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleRespondBooking(req.id, 'accept')}
                    className="flex-1 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Accept & Send Payment Details
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRespondBooking(req.id, 'decline')}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Active & Confirmed Sessions */}
      <section className="space-y-3">
        <h2 className="text-base font-bold text-slate-900">Session History ({activeOrPast.length})</h2>
        {activeOrPast.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
            Accepted and confirmed student bookings appear here.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Student</th>
                  <th className="px-4 py-3 font-semibold">Course & Venue</th>
                  <th className="px-4 py-3 font-semibold">Date & Slots</th>
                  <th className="px-4 py-3 font-semibold text-right">Amount</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeOrPast.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{a.studentName}</div>
                      <div className="text-[11px] text-slate-500">{a.studentHall} Hall</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-mono font-bold text-blue-800">{a.courseCode}</span>
                      <span className="text-slate-400"> · </span>
                      <span>{a.venue}</span>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700">
                      {a.sessionDate} ({a.timeSlots.join(', ')})
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                      ₦{a.totalCost.toLocaleString()}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill status={a.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Date-Specific Overrides & Weekly Schedule Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSaveOverride}
          className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 space-y-4 h-fit"
        >
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-blue-700" />
            <h3 className="text-base font-bold text-slate-900">Date-Specific Override</h3>
          </div>
          <p className="text-xs text-slate-600">
            Block off an exam day or customize open hours for a specific calendar date without changing your weekly default.
          </p>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Target Date</label>
            <input
              type="date"
              required
              value={overrideDate}
              onChange={(e) => setOverrideDate(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Open Slots on {overrideDate} (leave empty to block whole day)
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {HOURLY_SLOTS.map((slot) => {
                const active = overrideSlots.includes(slot);
                return (
                  <button
                    key={slot}
                    type="button"
                    onClick={() =>
                      setOverrideSlots((prev) =>
                        prev.includes(slot) ? prev.filter((s) => s !== slot) : [...prev, slot].sort()
                      )
                    }
                    className={`rounded-lg border py-1.5 text-[11px] font-mono ${
                      active
                        ? 'border-blue-700 bg-blue-700 text-white font-semibold'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {slot}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Note (Optional)</label>
            <input
              type="text"
              value={overrideNote}
              onChange={(e) => setOverrideNote(e.target.value)}
              placeholder="e.g. Lab practical afternoon"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <button
            type="submit"
            className="w-full rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Save Date Override
          </button>

          {overrides.length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <p className="text-xs font-semibold text-slate-700">Active Overrides</p>
              {overrides.map((o) => (
                <div
                  key={o.id}
                  className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-mono font-bold text-slate-900">{o.overrideDate}</span>
                    <span className="text-slate-500 ml-2">
                      {o.slots.length === 0 ? 'Blocked' : o.slots.join(', ')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteOverride(o.overrideDate)}
                    className="text-slate-400 hover:text-red-600"
                    aria-label="Remove override"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </form>

        <form
          onSubmit={handleUpdateAvailability}
          className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 space-y-4"
        >
          <h3 className="text-base font-bold text-slate-900">Courses Taught &amp; Weekly Schedule</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Hourly Rate (≤ ₦3,000)</label>
              <input
                type="number"
                min={500}
                max={MAX_HOURLY_RATE}
                step={100}
                value={hourlyRate}
                onChange={(e) => setHourlyRate(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Hall</label>
              <select
                value={hall}
                onChange={(e) => setHall(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {HALLS.map((h) => (
                  <option key={h} value={h}>
                    {h} Hall
                  </option>
                ))}
              </select>
            </div>
          </div>

          <CourseCatalogSelector
            courses={catalogCourses}
            selectedCourses={selectedCourses}
            onToggleCourse={toggleCourse}
            title="Courses You Teach"
          />

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="p-2 text-left text-slate-600">Hour</th>
                  {DAYS_OF_WEEK.map((d) => (
                    <th key={d} className="p-2 text-center text-slate-700">
                      {d}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {HOURLY_SLOTS.map((slot) => (
                  <tr key={slot}>
                    <td className="p-1.5 font-mono text-slate-600">{slot}</td>
                    {DAYS_OF_WEEK.map((day) => {
                      const active = (weeklyGrid[day] || []).includes(slot);
                      return (
                        <td key={day} className="p-0.5 text-center">
                          <button
                            type="button"
                            onClick={() => toggleGridSlot(day, slot)}
                            className={`w-full rounded py-1 font-mono ${
                              active ? 'bg-blue-700 text-white font-semibold' : 'bg-slate-50 text-slate-400'
                            }`}
                          >
                            {active ? '✓' : '·'}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={saveAsDefault}
              onChange={(e) => setSaveAsDefault(e.target.checked)}
              className="rounded border-slate-300"
            />
            Also save as Saturday weekly reset default template
          </label>

          <button
            type="submit"
            disabled={submitting || selectedCourses.length === 0}
            className="rounded-xl bg-blue-700 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
          >
            {submitting ? 'Saving...' : 'Save Courses & Weekly Availability'}
          </button>
        </form>
      </div>
    </div>
  );
}
