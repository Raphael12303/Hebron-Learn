import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Award,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  Compass,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  SlidersHorizontal,
  Star,
  User,
} from 'lucide-react';
import {
  COLLEGES_AND_DEPARTMENTS,
  HALLS,
  LEVELS,
  MAX_HOURLY_RATE,
  type AppointmentItem,
  type CourseItem,
  type TutorCardData,
  type UserProfile,
} from './shared/constants.ts';
import {
  fetchCourses as fetchCoursesFromSupabase,
  fetchCurrentUser as fetchCurrentUserFromSupabase,
  fetchStudentAppointments as fetchAppointmentsFromSupabase,
  fetchTutors as fetchTutorsFromSupabase,
  setActiveSessionUserId,
  updateStudentProfile,
} from './lib/supabaseService.ts';
import { TutorAvatar } from './components/StatusPill.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { TutorBookingModal } from './components/TutorBookingModal.tsx';
import { AppointmentsView } from './components/AppointmentsView.tsx';
import { TutorHubView } from './components/TutorHubView.tsx';
import { AdminDashboardView } from './components/AdminDashboardView.tsx';
import { AdminGate } from './components/AdminGate.tsx';

type NavTab = 'dashboard' | 'explore' | 'appointments' | 'apply' | 'hub' | 'profile';

function isAdminPath(pathname: string = window.location.pathname): boolean {
  const normalized = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  return normalized === '/admin' || normalized.startsWith('/admin/');
}

export default function App() {
  const [isAdminRoute, setIsAdminRoute] = useState(() => isAdminPath());
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');

  // Marketplace state
  const [tutors, setTutors] = useState<TutorCardData[]>([]);
  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [loadingTutors, setLoadingTutors] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('All');
  const [levelFilter, setLevelFilter] = useState('All');
  const [hallFilter, setHallFilter] = useState('All');
  const [maxRateFilter, setMaxRateFilter] = useState<number>(MAX_HOURLY_RATE);
  const [availableDateFilter, setAvailableDateFilter] = useState('');
  const [sortBy, setSortBy] = useState('rating');

  // Booking & Appointments
  const [selectedTutorId, setSelectedTutorId] = useState<number | null>(null);
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [loadingAppointments, setLoadingAppointments] = useState(false);

  // Profile editor state
  const [profileName, setProfileName] = useState('');
  const [profileHall, setProfileHall] = useState<string>(HALLS[0]);
  const [profileRoom, setProfileRoom] = useState('');
  const [profileLevel, setProfileLevel] = useState<number>(200);
  const [savingProfile, setSavingProfile] = useState(false);

  // Toast feedback
  const [toast, setToast] = useState<{ msg: string; tone: 'success' | 'error' } | null>(null);

  function showToast(msg: string, tone: 'success' | 'error' = 'success') {
    setToast({ msg, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 4500);
  }

  async function fetchCourses() {
    try {
      const res = await fetchCoursesFromSupabase();
      setCourses(res.courses);
    } catch {
      // ignore
    }
  }

  async function fetchTutors() {
    setLoadingTutors(true);
    try {
      const res = await fetchTutorsFromSupabase({
        department: departmentFilter !== 'All' ? departmentFilter : undefined,
        level: levelFilter !== 'All' ? levelFilter : undefined,
        hall: hallFilter !== 'All' ? hallFilter : undefined,
        maxRate: maxRateFilter < MAX_HOURLY_RATE ? maxRateFilter : undefined,
        search: searchQuery.trim() || undefined,
        availableOn: availableDateFilter || undefined,
        sort: sortBy,
      });
      setTutors(res.tutors);
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setLoadingTutors(false);
    }
  }

  async function fetchAppointments() {
    if (!currentUser) {
      setAppointments([]);
      return;
    }
    setLoadingAppointments(true);
    try {
      const res = await fetchAppointmentsFromSupabase();
      setAppointments(res.appointments);
    } catch {
      // ignore
    } finally {
      setLoadingAppointments(false);
    }
  }

  async function refreshCurrentUser() {
    try {
      const res = await fetchCurrentUserFromSupabase();
      setCurrentUser(res.user);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    fetchCourses();
  }, []);

  useEffect(() => {
    fetchTutors();
  }, [departmentFilter, levelFilter, hallFilter, maxRateFilter, searchQuery, availableDateFilter, sortBy]);

  useEffect(() => {
    if (currentUser) {
      fetchAppointments();
      setProfileName(currentUser.fullName);
      setProfileHall(currentUser.hall);
      setProfileRoom(currentUser.roomNumber);
      setProfileLevel(currentUser.level);
    } else {
      setAppointments([]);
    }
  }, [currentUser]);

  // Sync /admin URL navigation cleanly
  useEffect(() => {
    const onPopState = () => {
      setIsAdminRoute(isAdminPath());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function exitAdminRoute() {
    window.history.pushState({}, '', '/');
    setIsAdminRoute(false);
    setActiveTab('dashboard');
  }

  function handleLogout() {
    setActiveSessionUserId(null);
    setCurrentUser(null);
    setActiveTab('dashboard');
    showToast('Signed out cleanly.');
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await updateStudentProfile({
        fullName: profileName,
        hall: profileHall,
        roomNumber: profileRoom,
        level: profileLevel,
      });
      setCurrentUser(res.user);
      showToast('Campus profile updated.');
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setSavingProfile(false);
    }
  }

  const departmentTopTutors = useMemo(() => {
    if (!currentUser) return tutors.slice(0, 4);
    const matches = tutors.filter((t) => t.department === currentUser.department);
    return matches.length > 0 ? matches.slice(0, 4) : tutors.slice(0, 4);
  }, [tutors, currentUser]);

  const autocompleteMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || q.length < 2) return [];
    return tutors
      .filter(
        (t) =>
          t.fullName.toLowerCase().includes(q) ||
          t.courses.some((c) => c.toLowerCase().includes(q))
      )
      .slice(0, 5);
  }, [searchQuery, tutors]);

  const navItems: Array<{ id: NavTab; label: string; icon: any; show: boolean }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, show: true },
    { id: 'explore', label: 'Find Tutors', icon: Compass, show: true },
    { id: 'appointments', label: 'My Appointments', icon: CalendarCheck, show: true },
    {
      id: 'apply',
      label: 'Become a Tutor',
      icon: GraduationCap,
      show: !currentUser?.hasTutorProfile,
    },
    {
      id: 'hub',
      label: 'Tutor Hub',
      icon: BookOpen,
      show: Boolean(currentUser?.hasTutorProfile),
    },
  ];

  function handleNavClick(tab: NavTab) {
    if (['appointments', 'hub', 'profile'].includes(tab) && !currentUser) {
      setAuthModalMode('login');
      setAuthModalOpen(true);
      return;
    }
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  // Dedicated /admin-only view (not shown anywhere in main app)
  if (isAdminRoute) {
    if (!currentUser || currentUser.role !== 'admin') {
      return (
        <>
          <AdminGate
            onAuthenticated={(user) => setCurrentUser(user)}
            onExitAdminRoute={exitAdminRoute}
            onToast={showToast}
          />
          {toast && (
            <div
              role="status"
              className={`fixed bottom-6 right-6 z-50 max-w-sm rounded-xl border px-4 py-3 text-xs font-semibold shadow-lg ${
                toast.tone === 'error'
                  ? 'border-red-200 bg-red-50 text-red-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-950'
              }`}
            >
              {toast.msg}
            </div>
          )}
        </>
      );
    }

    return (
      <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
        <header className="border-b border-slate-200 bg-white px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <img
              src="/assets/aistudio/hebron_learn_logo.png"
              alt="Hebron Learn"
              className="h-9 sm:h-10 w-auto object-contain"
            />
            <span className="text-xs font-semibold text-violet-900">Admin Console (/admin)</span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={exitAdminRoute}
              className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Back to Marketplace
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Sign Out
            </button>
          </div>
        </header>
        <main className="max-w-[1440px] mx-auto p-4 sm:p-6 lg:p-8">
          <AdminDashboardView
            currentUser={currentUser}
            onToast={showToast}
            onDataMutated={() => {
              fetchTutors();
              fetchCourses();
            }}
          />
        </main>
        {toast && (
          <div
            role="status"
            className={`fixed bottom-6 right-6 z-50 max-w-sm rounded-xl border px-4 py-3 text-xs font-semibold shadow-lg ${
              toast.tone === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-950'
            }`}
          >
            {toast.msg}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col md:flex-row">
      {/* Desktop / Laptop Collapsible Left Sidebar */}
      <aside
        className={`hidden md:flex flex-col border-r border-slate-200 bg-white transition-all duration-200 shrink-0 sticky top-0 h-screen ${
          sidebarCollapsed ? 'w-20' : 'w-64'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 h-16">
          {!sidebarCollapsed ? (
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className="flex items-center text-left focus:outline-none"
            >
              <img
                src="/assets/aistudio/hebron_learn_logo.png"
                alt="Hebron Learn"
                className="h-9 w-auto max-w-[165px] object-contain"
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl bg-blue-700 text-white font-display font-bold text-sm"
            >
              HL
            </button>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems
            .filter((item) => item.show)
            .map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-blue-50 text-blue-800 font-semibold'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
        </nav>

        {/* Student Hall & Department Summary in Sidebar */}
        <div className="border-t border-slate-200 p-3">
          {currentUser ? (
            <div className="space-y-2">
              {!sidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => handleNavClick('profile')}
                  className="w-full text-left rounded-xl border border-slate-200 bg-slate-50 p-3 hover:bg-slate-100 transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 truncate">
                      {currentUser.fullName}
                    </span>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                  </div>
                  <p className="text-[11px] text-slate-600 truncate mt-0.5">
                    {currentUser.department}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                    {currentUser.hall} Hall · {currentUser.roomNumber} · {currentUser.level}L
                  </p>
                </button>
              )}
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              >
                <LogOut className="h-3.5 w-3.5" />
                {!sidebarCollapsed && <span>Sign Out</span>}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setAuthModalMode('login');
                setAuthModalOpen(true);
              }}
              className="w-full rounded-xl bg-blue-700 px-3 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
            >
              {sidebarCollapsed ? 'Sign In' : 'Sign In / Register'}
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 pb-20 md:pb-0">
        {/* Clean 3-Zone Top Header */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 sm:gap-4 border-b border-slate-200 bg-white/95 backdrop-blur-xs px-3 sm:px-6 h-16">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden shrink-0 rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
              aria-label="Toggle navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <img
              src="/assets/aistudio/hebron_learn_logo.png"
              alt="Hebron Learn"
              className="h-8 sm:h-10 w-auto max-w-[145px] sm:max-w-[190px] object-contain object-left md:hidden"
            />
            <span className="hidden md:inline-block text-sm font-semibold text-slate-900 whitespace-nowrap">
              {navItems.find((n) => n.id === activeTab)?.label || 'Student Profile'}
            </span>
          </div>

          <div className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => handleNavClick('explore')}
              className="hover:text-slate-900 whitespace-nowrap"
            >
              Browse Tutors
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('appointments')}
              className="hover:text-slate-900 whitespace-nowrap"
            >
              Bookings
            </button>
            <button
              type="button"
              onClick={() => handleNavClick(currentUser?.hasTutorProfile ? 'hub' : 'apply')}
              className="hover:text-slate-900 whitespace-nowrap"
            >
              {currentUser?.hasTutorProfile ? 'Tutor Hub' : 'Teach on Hebron'}
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {currentUser ? (
              <button
                type="button"
                onClick={() => handleNavClick('profile')}
                className="inline-flex items-center gap-1.5 sm:gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 whitespace-nowrap"
              >
                <User className="h-3.5 w-3.5 text-blue-700 shrink-0" />
                <span className="max-w-[95px] sm:max-w-[140px] truncate">{currentUser.username}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAuthModalMode('register');
                  setAuthModalOpen(true);
                }}
                className="rounded-xl bg-blue-700 px-3 sm:px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
              >
                <span className="sm:hidden">Sign In / Join</span>
                <span className="hidden sm:inline">Join with @stu.cu.edu.ng</span>
              </button>
            )}
          </div>
        </header>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-b border-slate-200 bg-white px-4 py-3 space-y-1">
            {navItems
              .filter((i) => i.show)
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className="block w-full text-left rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  {item.label}
                </button>
              ))}
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {/* ========================================== */}
          {/* DASHBOARD & FIND TUTORS VIEW */}
          {/* ========================================== */}
          {(activeTab === 'dashboard' || activeTab === 'explore') && (
            <div className="space-y-8">
              {activeTab === 'dashboard' && (
                <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                  <div className="grid grid-cols-1 lg:grid-cols-12 items-center">
                    <div className="lg:col-span-7 p-6 sm:p-8 space-y-4">
                      <p className="text-xs font-semibold text-blue-800">
                        Verified @stu.cu.edu.ng Peer Tutoring Marketplace
                      </p>
                      <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-slate-900 text-balance">
                        Book trusted campus peer tutors in your hall or department.
                      </h1>
                      <p className="text-sm sm:text-base text-slate-600 max-w-2xl leading-relaxed">
                        Search verified student tutors by course code like{' '}
                        <span className="font-mono font-semibold text-slate-900">GET220</span>,{' '}
                        <span className="font-mono font-semibold text-slate-900">EIE221</span>, or{' '}
                        <span className="font-mono font-semibold text-slate-900">CIT220</span>. Lock conflict-free hourly slots capped at ₦3,000/hr and confirm via Access Bank transfer verification.
                      </p>

                      {/* Quick Course Search */}
                      <div className="relative max-w-xl pt-1">
                        <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-4.5" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search course code (GET220, EIE221) or tutor name..."
                          className="w-full rounded-xl border border-slate-300 bg-slate-50 pl-10 pr-4 py-3 text-sm focus:bg-white focus:border-blue-600 focus:outline-none"
                        />
                        {autocompleteMatches.length > 0 && (
                          <div className="absolute left-0 right-0 top-full mt-1 z-20 rounded-xl border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
                            {autocompleteMatches.map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => {
                                  setSelectedTutorId(m.id);
                                  setSearchQuery('');
                                }}
                                className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center justify-between text-xs"
                              >
                                <div>
                                  <span className="font-bold text-slate-900">{m.fullName}</span>
                                  <span className="text-slate-500 ml-2">
                                    {m.department} · {m.hall} Hall
                                  </span>
                                </div>
                                <span className="font-mono font-semibold text-blue-800">
                                  ₦{m.hourlyRate.toLocaleString()}/hr
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => setActiveTab('explore')}
                          className="rounded-xl bg-blue-700 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
                        >
                          Explore All Tutors
                        </button>
                        {!currentUser && (
                          <button
                            type="button"
                            onClick={() => {
                              setAuthModalMode('register');
                              setAuthModalOpen(true);
                            }}
                            className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                          >
                            Verify @stu.cu.edu.ng Account
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="lg:col-span-5 bg-white border-t lg:border-t-0 lg:border-l border-slate-100 p-6 sm:p-8 flex flex-col items-center justify-center">
                      <img
                        src="/assets/aistudio/hebron_learn_logo.png"
                        alt="Hebron Learn Official Banner"
                        className="w-full max-w-xs sm:max-w-sm h-auto object-contain py-4"
                      />
                      <div className="mt-4 grid grid-cols-3 gap-4 w-full text-center border-t border-slate-100 pt-4">
                        <div>
                          <span className="block text-lg font-bold font-mono text-slate-900 tabular-nums">
                            {tutors.length}
                          </span>
                          <span className="text-[11px] text-slate-500">Active Tutors</span>
                        </div>
                        <div>
                          <span className="block text-lg font-bold font-mono text-blue-800 tabular-nums">
                            ₦3,000
                          </span>
                          <span className="text-[11px] text-slate-500">Max Rate/hr</span>
                        </div>
                        <div>
                          <span className="block text-lg font-bold font-mono text-emerald-700 tabular-nums">
                            {courses.length}
                          </span>
                          <span className="text-[11px] text-slate-500">Courses</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {/* Top Rated in Department (on Dashboard) */}
              {activeTab === 'dashboard' && departmentTopTutors.length > 0 && (
                <section className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Award className="h-4 w-4 text-amber-600" />
                      <h2 className="text-lg font-bold text-slate-900">
                        {currentUser
                          ? `Top Rated in ${currentUser.department}`
                          : 'Top-Rated Campus Tutors'}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('explore')}
                      className="text-xs font-semibold text-blue-700 hover:underline"
                    >
                      View directory →
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {departmentTopTutors.map((t) => (
                      <article
                        key={t.id}
                        className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between hover:border-blue-300 transition-colors"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <TutorAvatar name={t.fullName} photoData={t.photoData} size="md" />
                            <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                              ₦{t.hourlyRate.toLocaleString()}
                              <span className="text-[11px] font-sans font-normal text-slate-500">/hr</span>
                            </span>
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5">
                              <h3 className="text-base font-bold text-slate-900 truncate">{t.fullName}</h3>
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                            </div>
                            <p className="text-xs text-slate-500 truncate mt-0.5">
                              {t.department} · {t.level}L · {t.hall} Hall
                            </p>
                          </div>
                          <p className="text-xs font-mono font-semibold text-blue-800 truncate">
                            {t.courses.join(' · ')}
                          </p>
                          <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">{t.bio}</p>
                        </div>

                        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-800 tabular-nums">
                            <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                            {t.avgRating > 0 ? t.avgRating.toFixed(1) : 'New'}
                            <span className="text-slate-400 font-normal">({t.reviewCount})</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedTutorId(t.id)}
                            className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
                          >
                            View & Book
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              {/* Full Filterable Campus Tutor Directory */}
              <section className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="h-4 w-4 text-blue-700" />
                    <h2 className="text-lg font-bold text-slate-900">
                      Campus Tutor Directory ({tutors.length})
                    </h2>
                  </div>
                  {(departmentFilter !== 'All' ||
                    levelFilter !== 'All' ||
                    hallFilter !== 'All' ||
                    maxRateFilter < MAX_HOURLY_RATE ||
                    availableDateFilter ||
                    searchQuery) && (
                    <button
                      type="button"
                      onClick={() => {
                        setDepartmentFilter('All');
                        setLevelFilter('All');
                        setHallFilter('All');
                        setMaxRateFilter(MAX_HOURLY_RATE);
                        setAvailableDateFilter('');
                        setSearchQuery('');
                      }}
                      className="text-xs font-semibold text-blue-700 hover:underline self-start"
                    >
                      Reset Filters
                    </button>
                  )}
                </div>

                {/* Structured Filter Toolbar */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
                  <div className="sm:col-span-2 lg:col-span-2 relative">
                    <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Course code (GET220) or tutor name..."
                      className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <select
                    value={departmentFilter}
                    onChange={(e) => setDepartmentFilter(e.target.value)}
                    aria-label="Filter by department"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                  >
                    <option value="All">All Departments</option>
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
                  <select
                    value={levelFilter}
                    onChange={(e) => setLevelFilter(e.target.value)}
                    aria-label="Filter by tutor level"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                  >
                    <option value="All">All Levels</option>
                    {LEVELS.map((l) => (
                      <option key={l} value={String(l)}>
                        {l} Level
                      </option>
                    ))}
                  </select>
                  <select
                    value={hallFilter}
                    onChange={(e) => setHallFilter(e.target.value)}
                    aria-label="Filter by hall"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                  >
                    <option value="All">All Halls</option>
                    {HALLS.map((h) => (
                      <option key={h} value={h}>
                        {h} Hall
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    value={availableDateFilter}
                    onChange={(e) => setAvailableDateFilter(e.target.value)}
                    title="Filter by available date"
                    className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono focus:border-blue-600 focus:outline-none"
                  />
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                    aria-label="Sort tutors"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                  >
                    <option value="rating">Sort: Highest Rated</option>
                    <option value="rate_asc">Sort: Lowest Rate</option>
                    <option value="rate_desc">Sort: Highest Rate</option>
                    <option value="reviews">Sort: Most Reviewed</option>
                  </select>
                </div>

                {/* Max Hourly Rate Slider */}
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-3 flex-1 max-w-md">
                    <span className="font-semibold text-slate-700 whitespace-nowrap">
                      Max Rate: <span className="font-mono text-blue-800">₦{maxRateFilter.toLocaleString()}/hr</span>
                    </span>
                    <input
                      type="range"
                      min={1000}
                      max={MAX_HOURLY_RATE}
                      step={100}
                      value={maxRateFilter}
                      onChange={(e) => setMaxRateFilter(Number(e.target.value))}
                      className="flex-1 accent-blue-700"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-500">Popular courses:</span>
                    {['GET220', 'EIE221', 'MTH210', 'CIT220', 'GET242'].map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setSearchQuery(code)}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] font-semibold text-slate-700 hover:border-blue-400 hover:text-blue-800"
                      >
                        {code}
                      </button>
                    ))}
                  </div>
                </div>

                {loadingTutors ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {[1, 2, 3, 4].map((n) => (
                      <div key={n} className="h-56 rounded-2xl border border-slate-200 bg-white animate-pulse" />
                    ))}
                  </div>
                ) : tutors.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
                    <h3 className="text-base font-bold text-slate-900">No tutors match these filters</h3>
                    <p className="mt-1 text-sm text-slate-600">
                      Try clearing your hall, date, or course code filter to browse all campus tutors.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {tutors.map((t) => (
                      <article
                        key={t.id}
                        className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between hover:border-blue-300 transition-colors"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <TutorAvatar name={t.fullName} photoData={t.photoData} size="md" />
                            <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                              ₦{t.hourlyRate.toLocaleString()}
                              <span className="text-[11px] font-sans font-normal text-slate-500">/hr</span>
                            </span>
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5">
                              <h3 className="text-base font-bold text-slate-900 truncate">{t.fullName}</h3>
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                            </div>
                            <p className="text-xs text-slate-500 truncate mt-0.5">
                              {t.department} · {t.level}L · {t.hall} Hall
                            </p>
                          </div>
                          <p className="text-xs font-mono font-semibold text-blue-800 truncate">
                            {t.courses.join(' · ')}
                          </p>
                          <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">{t.bio}</p>
                        </div>

                        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-800 tabular-nums">
                            <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                            {t.avgRating > 0 ? t.avgRating.toFixed(1) : 'New'}
                            <span className="text-slate-400 font-normal">({t.reviewCount})</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedTutorId(t.id)}
                            className="rounded-xl bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
                          >
                            Book Slot
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* MY APPOINTMENTS */}
          {activeTab === 'appointments' && currentUser && (
            <AppointmentsView
              appointments={appointments}
              loading={loadingAppointments}
              onRefresh={fetchAppointments}
              onExploreTutors={() => setActiveTab('explore')}
              onToast={showToast}
            />
          )}

          {/* BECOME A TUTOR / TUTOR HUB */}
          {(activeTab === 'apply' || (activeTab === 'hub' && currentUser)) && (
            <TutorHubView
              currentUser={currentUser}
              courses={courses}
              mode={activeTab === 'hub' ? 'hub' : 'apply'}
              onRefreshUser={refreshCurrentUser}
              onStudentVerified={(user) => setCurrentUser(user)}
              onOpenRegister={() => {
                setAuthModalMode('register');
                setAuthModalOpen(true);
              }}
              onDataMutated={() => {
                fetchTutors();
                fetchCourses();
              }}
              onToast={showToast}
            />
          )}

          {/* STUDENT PROFILE */}
          {activeTab === 'profile' && currentUser && (
            <div className="max-w-xl space-y-6">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Student Profile</h1>
                <p className="text-sm text-slate-600 mt-0.5">
                  Verified <span className="font-mono text-xs">{currentUser.email}</span> · Role:{' '}
                  <span className="font-semibold capitalize">{currentUser.role}</span>
                </p>
              </div>
              <form
                onSubmit={handleSaveProfile}
                className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4"
              >
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Hall</label>
                    <select
                      value={profileHall}
                      onChange={(e) => setProfileHall(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      {HALLS.map((h) => (
                        <option key={h} value={h}>
                          {h} Hall
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Room</label>
                    <input
                      type="text"
                      required
                      value={profileRoom}
                      onChange={(e) => setProfileRoom(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Level</label>
                    <select
                      value={profileLevel}
                      onChange={(e) => setProfileLevel(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      {LEVELS.map((l) => (
                        <option key={l} value={l}>
                          {l}L
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-2">
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="rounded-xl bg-blue-700 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    {savingProfile ? 'Saving...' : 'Save Changes'}
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Sign Out
                  </button>
                </div>
              </form>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Navigation (Explore, Bookings, Tutor Hub, Profile) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white grid grid-cols-4 h-16">
        <button
          type="button"
          onClick={() => handleNavClick('explore')}
          className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
            activeTab === 'explore' || activeTab === 'dashboard' ? 'text-blue-700' : 'text-slate-500'
          }`}
        >
          <Compass className="h-4 w-4" />
          Explore
        </button>
        <button
          type="button"
          onClick={() => handleNavClick('appointments')}
          className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
            activeTab === 'appointments' ? 'text-blue-700' : 'text-slate-500'
          }`}
        >
          <CalendarCheck className="h-4 w-4" />
          Bookings
        </button>
        <button
          type="button"
          onClick={() => handleNavClick(currentUser?.hasTutorProfile ? 'hub' : 'apply')}
          className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
            activeTab === 'hub' || activeTab === 'apply' ? 'text-blue-700' : 'text-slate-500'
          }`}
        >
          <BookOpen className="h-4 w-4" />
          Tutor Hub
        </button>
        <button
          type="button"
          onClick={() => handleNavClick('profile')}
          className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
            activeTab === 'profile' ? 'text-blue-700' : 'text-slate-500'
          }`}
        >
          <User className="h-4 w-4" />
          Profile
        </button>
      </nav>

      {/* Modals */}
      <AuthModal
        open={authModalOpen}
        initialMode={authModalMode}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(user, loginAs, isNewRegistration) => {
          setCurrentUser(user);
          if (loginAs === 'tutor' && user.hasTutorProfile) {
            setActiveTab('hub');
          } else if (isNewRegistration) {
            setActiveTab('dashboard');
          }
        }}
        onToast={showToast}
      />

      <TutorBookingModal
        tutorId={selectedTutorId}
        currentUser={currentUser}
        onClose={() => setSelectedTutorId(null)}
        onRequireAuth={() => {
          setSelectedTutorId(null);
          setAuthModalMode('login');
          setAuthModalOpen(true);
        }}
        onBooked={() => {
          fetchAppointments();
          setActiveTab('appointments');
        }}
        onToast={showToast}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-50 max-w-sm rounded-xl border px-4 py-3 text-xs font-semibold shadow-lg ${
            toast.tone === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-950'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
