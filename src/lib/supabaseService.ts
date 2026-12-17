import bcrypt from 'bcryptjs';
import {
  ALLOWED_EMAIL_DOMAIN,
  BANK_TRANSFER_DETAILS,
  COLLEGES_AND_DEPARTMENTS,
  DAYS_OF_WEEK,
  DEPARTMENTS,
  HALLS,
  HOURLY_SLOTS,
  LEVELS,
  MAX_HOURLY_RATE,
  PAYMENT_WINDOW_MINUTES,
  VENUES,
  type AdminTier,
  type AppointmentItem,
  type CourseItem,
  type ReviewItem,
  type TutorApplicationItem,
  type TutorCardData,
  type UserProfile,
  type WeeklyAvailability,
} from '../shared/constants.ts';
import { getSupabase } from './supabase.ts';

export class ServiceError extends Error {
  status?: number;
  data?: Record<string, any>;

  constructor(message: string, status = 400, data?: Record<string, any>) {
    super(message);
    this.name = 'ServiceError';
    this.status = status;
    this.data = data;
  }
}

export interface AdminOverviewData {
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
    appointmentId: number | null;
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

export interface AdminManagedTutor {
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
}

export interface AdminManagedAdmin {
  id: number;
  username: string;
  fullName: string;
  email: string;
  adminTier: AdminTier;
  createdAt: string;
}

export interface AdminUserSearchItem {
  id: number;
  username: string;
  fullName: string;
  email: string;
  role: string;
  department: string;
  level: number;
  hall: string;
  roomNumber: string;
}

// Session held strictly in JS memory (never persisted to browser storage)
let activeSessionUserId: number | null = null;

export function setActiveSessionUserId(userId: number | null) {
  activeSessionUserId = userId;
}

export function getActiveSessionUserId(): number | null {
  return activeSessionUserId;
}

function randomInt(min: number, maxInclusive: number): number {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return min + (arr[0] % (maxInclusive - min + 1));
}

function parseJsonSafe<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value !== 'string') return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function sanitizeWeeklyAvailability(input: unknown): WeeklyAvailability {
  const validSlots = new Set<string>(HOURLY_SLOTS);
  const result: WeeklyAvailability = {};
  const obj = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  for (const d of DAYS_OF_WEEK) {
    const raw = obj[d];
    if (Array.isArray(raw)) {
      result[d] = Array.from(
        new Set(raw.filter((s): s is string => typeof s === 'string' && validSlots.has(s)))
      ).sort();
    } else {
      result[d] = [];
    }
  }
  return result;
}

function validatePhotoData(photoData: unknown): string | null {
  if (photoData === null || photoData === undefined || photoData === '') return null;
  if (typeof photoData !== 'string') {
    throw new ServiceError('Invalid photo payload.');
  }
  const match = photoData.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new ServiceError('Photo must be a valid PNG, JPG, or WebP image.');
  }
  const approxBytes = Math.floor((match[2].length * 3) / 4);
  if (approxBytes > 1024 * 1024) {
    throw new ServiceError('Profile photo must be 1MB or smaller.');
  }
  return photoData;
}

function getDayKeyFromDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const jsDay = dt.getUTCDay(); // 0=Sun..6=Sat
  const map = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return map[jsDay] || DAYS_OF_WEEK[0];
}

function unwrapError(err: any, fallback: string): never {
  if (err instanceof ServiceError) throw err;
  throw new ServiceError(err?.message || fallback, 500);
}

async function formatUserRow(row: any): Promise<UserProfile> {
  const supabase = getSupabase();
  const { data: tutorProfile } = await supabase
    .from('tutor_profiles')
    .select('id')
    .eq('user_id', row.id)
    .maybeSingle();

  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    adminTier: row.role === 'admin' ? row.admin_tier || 'sub' : null,
    regNumber: row.reg_number,
    department: row.department,
    level: Number(row.level),
    hall: row.hall,
    roomNumber: row.room_number,
    isVerified: Boolean(row.is_verified),
    hasTutorProfile: Boolean(tutorProfile),
    tutorProfileId: tutorProfile ? tutorProfile.id : null,
  };
}

async function requireAuthenticatedUser(): Promise<any> {
  if (!activeSessionUserId) {
    throw new ServiceError('Authentication required.', 401);
  }
  const supabase = getSupabase();
  const { data: user, error } = await supabase
    .from('users')
    .select('*')
    .eq('id', activeSessionUserId)
    .maybeSingle();

  if (error || !user) {
    activeSessionUserId = null;
    throw new ServiceError('Session user not found. Please sign in again.', 401);
  }
  return user;
}

async function requireAdminUser(mainOnly = false): Promise<any> {
  const user = await requireAuthenticatedUser();
  if (user.role !== 'admin') {
    throw new ServiceError('Administrator privileges required.', 403);
  }
  const tier: AdminTier = user.admin_tier === 'main' ? 'main' : 'sub';
  if (mainOnly && tier !== 'main') {
    throw new ServiceError('Main Administrator permission required for this action.', 403);
  }
  return user;
}

// ==========================================
// MAINTENANCE HELPERS
// ==========================================

export async function expireStalePayments(): Promise<void> {
  try {
    const supabase = getSupabase();
    const nowIso = new Date().toISOString();

    const { data: overdueAppts } = await supabase
      .from('appointments')
      .select('id')
      .eq('status', 'awaiting_payment')
      .not('payment_deadline', 'is', null)
      .lt('payment_deadline', nowIso);

    if (!overdueAppts || overdueAppts.length === 0) return;
    const overdueIds = overdueAppts.map((a) => a.id);

    const { data: txns } = await supabase
      .from('transactions')
      .select('id, appointment_id, student_paid_at')
      .in('appointment_id', overdueIds);

    const paidApptIds = new Set(
      (txns || []).filter((t) => Boolean(t.student_paid_at)).map((t) => t.appointment_id)
    );
    const expireIds = overdueIds.filter((id) => !paidApptIds.has(id));
    if (expireIds.length === 0) return;

    await supabase
      .from('appointments')
      .update({ status: 'expired', updated_at: nowIso })
      .in('id', expireIds);

    await supabase
      .from('transactions')
      .update({ status: 'expired' })
      .in('appointment_id', expireIds)
      .eq('status', 'pending');
  } catch {
    // Non-fatal in client context
  }
}

export async function cleanupExpiredOldAppointments(): Promise<void> {
  try {
    const supabase = getSupabase();
    const cutoffDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const { data: oldAppts } = await supabase
      .from('appointments')
      .select('id, booking_ref, course_code, student_id, tutor_id')
      .lte('session_date', cutoffDate);

    if (!oldAppts || oldAppts.length === 0) return;
    const oldIds = oldAppts.map((a) => a.id);

    // Fetch student/tutor names for settled transaction snapshots before deleting
    const { data: txns } = await supabase
      .from('transactions')
      .select('*')
      .in('appointment_id', oldIds);

    const settledTxns = (txns || []).filter((t) => t.status === 'success');
    if (settledTxns.length > 0) {
      const studentIds = Array.from(new Set(oldAppts.map((a) => a.student_id)));
      const tutorIds = Array.from(new Set(oldAppts.map((a) => a.tutor_id)));
      const { data: tutors } = tutorIds.length
        ? await supabase.from('tutor_profiles').select('id, user_id').in('id', tutorIds)
        : { data: [] as any[] };
      const allUserIds = Array.from(
        new Set([...studentIds, ...(tutors || []).map((t) => t.user_id)])
      );
      const { data: users } = allUserIds.length
        ? await supabase.from('users').select('id, full_name').in('id', allUserIds)
        : { data: [] as any[] };

      const userMap = new Map((users || []).map((u) => [u.id, u.full_name]));
      const tutorUserMap = new Map((tutors || []).map((t) => [t.id, userMap.get(t.user_id) || 'Tutor']));
      const apptMap = new Map(oldAppts.map((a) => [a.id, a]));

      for (const txn of settledTxns) {
        const appt = apptMap.get(txn.appointment_id);
        if (!appt) continue;
        await supabase
          .from('transactions')
          .update({
            appointment_id: null,
            booking_ref_snapshot: txn.booking_ref_snapshot || appt.booking_ref,
            course_code_snapshot: txn.course_code_snapshot || appt.course_code,
            student_name_snapshot: txn.student_name_snapshot || userMap.get(appt.student_id) || 'Student',
            tutor_name_snapshot: txn.tutor_name_snapshot || tutorUserMap.get(appt.tutor_id) || 'Tutor',
          })
          .eq('id', txn.id);
      }
    }

    await supabase
      .from('transactions')
      .delete()
      .in('appointment_id', oldIds)
      .neq('status', 'success');

    await supabase.from('appointments').delete().in('id', oldIds);
  } catch {
    // Non-fatal in client context
  }
}

async function recalculateTutorRating(tutorId: number): Promise<void> {
  const supabase = getSupabase();
  const { data: rows } = await supabase
    .from('reviews')
    .select('rating')
    .eq('tutor_id', tutorId);

  const count = rows?.length || 0;
  const avg =
    count > 0
      ? Math.round(((rows || []).reduce((acc, r) => acc + Number(r.rating), 0) / count) * 100) / 100
      : 0;

  await supabase
    .from('tutor_profiles')
    .update({ avg_rating: avg, review_count: count })
    .eq('id', tutorId);
}

// ==========================================
// AUTHENTICATION & ADMIN GATE
// ==========================================

const BCRYPT_HASH_REGEX = /^\$2[abxy]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

function isUsableStoredPassword(stored: unknown): boolean {
  if (typeof stored !== 'string') return false;
  const trimmed = stored.trim();
  return trimmed.length > 0 && trimmed !== '[REDACTED]';
}

function isUserVerifiedFlag(value: unknown): boolean {
  return value === true || value === 'true' || Number(value) === 1;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(String(password), 10);
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyStoredPassword(
  plainPassword: string,
  storedHash: unknown
): Promise<{ valid: boolean; needsRehash: boolean }> {
  if (!isUsableStoredPassword(storedHash)) {
    return { valid: false, needsRehash: false };
  }
  const candidate = String(plainPassword);
  const cleanStored = String(storedHash).trim();

  if (cleanStored.startsWith('$2')) {
    const normalizedBcrypt = cleanStored.replace(/^\$2[xy]\$/, '$2b$');
    try {
      const ok = await bcrypt.compare(candidate, normalizedBcrypt);
      const needsRehash =
        ok && (cleanStored !== normalizedBcrypt || !BCRYPT_HASH_REGEX.test(cleanStored));
      return { valid: ok, needsRehash };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  if (SHA256_HEX_REGEX.test(cleanStored)) {
    const hex = await sha256Hex(candidate);
    const ok = hex.toLowerCase() === cleanStored.toLowerCase();
    return { valid: ok, needsRehash: ok };
  }

  const ok = candidate === cleanStored;
  return { valid: ok, needsRehash: ok };
}

async function findUsersByIdentifier(
  rawIdentifier: string,
  preferredRole?: 'admin' | 'tutor' | 'student'
): Promise<any[]> {
  const supabase = getSupabase();
  const cleanId = String(rawIdentifier || '').trim().toLowerCase();
  if (!cleanId) return [];

  const escaped = escapeLikePattern(cleanId);
  const [{ data: byEmail, error: emailErr }, { data: byUsername, error: userErr }] =
    await Promise.all([
      supabase.from('users').select('*').ilike('email', escaped).limit(10),
      supabase.from('users').select('*').ilike('username', escaped).limit(10),
    ]);

  if (emailErr) throw new ServiceError(emailErr.message || 'Failed to sign in.');
  if (userErr) throw new ServiceError(userErr.message || 'Failed to sign in.');

  const deduped = new Map<number, any>();
  for (const row of [...(byEmail || []), ...(byUsername || [])]) {
    if (row && typeof row.id === 'number') {
      deduped.set(row.id, row);
    }
  }

  if (deduped.size === 0) {
    const { data: looseRows, error: looseErr } = await supabase
      .from('users')
      .select('*')
      .or(`email.ilike.%${escaped}%,username.ilike.%${escaped}%`)
      .limit(20);
    if (looseErr) throw new ServiceError(looseErr.message || 'Failed to sign in.');
    for (const row of looseRows || []) {
      const rowEmail = String(row?.email || '').trim().toLowerCase();
      const rowUsername = String(row?.username || '').trim().toLowerCase();
      if (rowEmail === cleanId || rowUsername === cleanId) {
        deduped.set(row.id, row);
      }
    }
  }

  const candidates = Array.from(deduped.values());
  if (preferredRole === 'admin') {
    candidates.sort((a, b) => (a.role === 'admin' ? -1 : 1) - (b.role === 'admin' ? -1 : 1));
  }
  return candidates;
}

export async function getAdminBootstrapStatus(): Promise<{
  adminClaimed: boolean;
  envPasscodeConfigured: boolean;
}> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('users')
    .select('id, password_hash')
    .eq('role', 'admin');

  if (error) {
    throw new ServiceError(error.message || 'Failed to check admin status.');
  }
  const adminClaimed = Boolean(
    (data || []).some((row) => isUsableStoredPassword(row.password_hash))
  );
  return {
    adminClaimed,
    envPasscodeConfigured: false,
  };
}

export async function claimInitialAdmin(input: {
  email: string;
  fullName: string;
  password: string;
}): Promise<{ user: UserProfile }> {
  const supabase = getSupabase();
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const cleanName = String(input.fullName || 'Campus Administrator').trim();
  const password = String(input.password || '');

  if (!cleanEmail.endsWith(ALLOWED_EMAIL_DOMAIN)) {
    throw new ServiceError(`Admin email must end with ${ALLOWED_EMAIL_DOMAIN}.`);
  }
  if (password.length < 8) {
    throw new ServiceError('Admin password must be at least 8 characters.');
  }

  const { data: existingAdmins } = await supabase
    .from('users')
    .select('id, password_hash')
    .eq('role', 'admin');

  const hasActiveAdmin = (existingAdmins || []).some((row) =>
    isUsableStoredPassword(row.password_hash)
  );
  if (hasActiveAdmin) {
    throw new ServiceError(
      'Campus Admin account is already claimed. Sign in with your admin email and password.',
      403
    );
  }

  const hash = await hashPassword(password);
  const derivedUsername = cleanEmail.split('@')[0].replace(/[^a-z0-9._-]/g, '') || 'campus.admin';

  const existingMatches = await findUsersByIdentifier(cleanEmail);
  const existingUser =
    existingMatches.find((u) => String(u.email || '').trim().toLowerCase() === cleanEmail) || null;

  let savedUser: any;
  if (existingUser) {
    const { data, error } = await supabase
      .from('users')
      .update({
        email: cleanEmail,
        role: 'admin',
        admin_tier: 'main',
        password_hash: hash,
        is_verified: 1,
      })
      .eq('id', existingUser.id)
      .select('*')
      .single();
    if (error || !data) throw new ServiceError(error?.message || 'Failed to update admin account.');
    savedUser = data;
  } else {
    const { data: collision } = await supabase
      .from('users')
      .select('id')
      .ilike('username', escapeLikePattern(derivedUsername))
      .limit(1);
    const username =
      collision && collision.length > 0 ? `${derivedUsername}.${randomInt(10, 99)}` : derivedUsername;

    const { data, error } = await supabase
      .from('users')
      .insert({
        username,
        full_name: cleanName,
        email: cleanEmail,
        password_hash: hash,
        role: 'admin',
        admin_tier: 'main',
        reg_number: 'ADMIN-001',
        department: 'Computer Science',
        level: 500,
        hall: 'Daniel',
        room_number: 'HQ',
        is_verified: 1,
      })
      .select('*')
      .single();
    if (error || !data) throw new ServiceError(error?.message || 'Failed to create admin account.');
    savedUser = data;
  }

  setActiveSessionUserId(savedUser.id);
  return { user: await formatUserRow(savedUser) };
}

export async function loginUser(input: {
  identifier: string;
  password: string;
  loginAs?: 'student' | 'tutor' | 'admin';
}): Promise<{ user: UserProfile }> {
  const supabase = getSupabase();
  const identifier = String(input.identifier || '').trim().toLowerCase();
  const password = String(input.password || '');
  const loginAs =
    input.loginAs === 'admin' ? 'admin' : input.loginAs === 'tutor' ? 'tutor' : 'student';

  if (!identifier || !password) {
    throw new ServiceError('Email/username and password are required.');
  }

  const candidates = await findUsersByIdentifier(identifier, loginAs);
  if (candidates.length === 0) {
    throw new ServiceError('Invalid credentials.', 401);
  }

  const usableCandidates = candidates.filter((u) => isUsableStoredPassword(u.password_hash));
  if (usableCandidates.length === 0) {
    const primary = candidates[0];
    if (primary.role === 'admin' || loginAs === 'admin') {
      throw new ServiceError(
        'This administrator account does not have a password set yet. Initialize or reset the admin password first.',
        401
      );
    }
    throw new ServiceError(
      'This seeded tutor account has no password set yet. The main admin can set a login password for this tutor inside /admin.',
      401
    );
  }

  let matchedUser: any = null;
  let needsRehash = false;
  for (const candidate of usableCandidates) {
    const check = await verifyStoredPassword(password, candidate.password_hash);
    if (check.valid) {
      matchedUser = candidate;
      needsRehash = check.needsRehash;
      break;
    }
  }

  if (!matchedUser) {
    throw new ServiceError('Invalid credentials.', 401);
  }

  if (loginAs === 'admin' && matchedUser.role !== 'admin') {
    throw new ServiceError('This account does not have administrator privileges.', 403);
  }

  if (needsRehash) {
    try {
      const upgradedHash = await hashPassword(password);
      await supabase
        .from('users')
        .update({ password_hash: upgradedHash })
        .eq('id', matchedUser.id);
    } catch {
      // Non-fatal if background hash upgrade is blocked
    }
  }

  if (matchedUser.role !== 'admin' && !isUserVerifiedFlag(matchedUser.is_verified)) {
    throw new ServiceError('Email verification required before sign in.', 403, {
      needsVerification: true,
      email: matchedUser.email,
    });
  }

  const formatted = await formatUserRow(matchedUser);
  if (loginAs === 'tutor' && !formatted.hasTutorProfile) {
    throw new ServiceError(
      'This account is not an approved tutor yet. Sign in as a Student first and apply via Become a Tutor.',
      403
    );
  }

  setActiveSessionUserId(matchedUser.id);
  return { user: formatted };
}

export async function registerStudent(input: {
  username: string;
  fullName: string;
  email: string;
  password: string;
  regNumber: string;
  department: string;
  level: number;
  hall: string;
  roomNumber: string;
}): Promise<{ email: string; devOtpPreview: string; message: string }> {
  const supabase = getSupabase();
  const cleanUsername = String(input.username || '').trim().toLowerCase();
  const cleanName = String(input.fullName || '').trim();
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const cleanReg = String(input.regNumber || '').trim().toUpperCase();
  const cleanDept = String(input.department || '').trim();
  const cleanLevel = Number(input.level);
  const cleanHall = String(input.hall || '').trim();
  const cleanRoom = String(input.roomNumber || '').trim().toUpperCase();

  if (!cleanUsername || cleanUsername.length < 3 || !/^[a-z0-9._-]+$/.test(cleanUsername)) {
    throw new ServiceError('Username must be at least 3 characters (letters, numbers, ., _, -).');
  }
  if (!cleanName || cleanName.length < 2) {
    throw new ServiceError('Full name is required.');
  }
  if (!cleanEmail.endsWith(ALLOWED_EMAIL_DOMAIN) || !/^[a-z0-9._+-]+@stu\.cu\.edu\.ng$/.test(cleanEmail)) {
    throw new ServiceError(`Only official ${ALLOWED_EMAIL_DOMAIN} student emails are permitted.`);
  }
  if (!input.password || String(input.password).length < 8) {
    throw new ServiceError('Password must be at least 8 characters.');
  }
  if (!cleanReg) {
    throw new ServiceError('Matric/Registration number is required.');
  }
  if (!DEPARTMENTS.includes(cleanDept as any)) {
    throw new ServiceError('Please select a valid department.');
  }
  if (!LEVELS.includes(cleanLevel as any)) {
    throw new ServiceError('Level must be 100, 200, 300, 400, or 500.');
  }
  if (!HALLS.includes(cleanHall as any)) {
    throw new ServiceError('Please select a valid Hall of Residence.');
  }
  if (!cleanRoom) {
    throw new ServiceError('Room number is required.');
  }

  const [{ data: existingByEmail }, { data: existingByUsername }] = await Promise.all([
    supabase.from('users').select('id, is_verified').eq('email', cleanEmail).maybeSingle(),
    supabase.from('users').select('id, is_verified').eq('username', cleanUsername).maybeSingle(),
  ]);

  const existing = existingByEmail || existingByUsername;
  if (existing && existing.is_verified) {
    throw new ServiceError(
      'An account with this username or @stu.cu.edu.ng email already exists.',
      409
    );
  }
  if (
    existingByEmail &&
    existingByUsername &&
    existingByEmail.id !== existingByUsername.id
  ) {
    throw new ServiceError(
      'An account with this username or @stu.cu.edu.ng email already exists.',
      409
    );
  }

  const passwordHash = await hashPassword(String(input.password));
  const otpCode = String(randomInt(100000, 999999));
  const otpHash = await bcrypt.hash(otpCode, 8);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  if (existing && !existing.is_verified) {
    const { error } = await supabase
      .from('users')
      .update({
        username: cleanUsername,
        full_name: cleanName,
        password_hash: passwordHash,
        reg_number: cleanReg,
        department: cleanDept,
        level: cleanLevel,
        hall: cleanHall,
        room_number: cleanRoom,
      })
      .eq('id', existing.id);
    if (error) throw new ServiceError(error.message);
  } else {
    const { error } = await supabase.from('users').insert({
      username: cleanUsername,
      full_name: cleanName,
      email: cleanEmail,
      password_hash: passwordHash,
      role: 'student',
      reg_number: cleanReg,
      department: cleanDept,
      level: cleanLevel,
      hall: cleanHall,
      room_number: cleanRoom,
      is_verified: 0,
    });
    if (error) throw new ServiceError(error.message);
  }

  await supabase.from('otp_verifications').update({ consumed: 1 }).eq('email', cleanEmail);
  const { error: otpErr } = await supabase.from('otp_verifications').insert({
    email: cleanEmail,
    otp_hash: otpHash,
    expires_at: expiresAt,
    consumed: 0,
  });
  if (otpErr) throw new ServiceError(otpErr.message);

  return {
    message: `6-digit verification OTP sent to ${cleanEmail}.`,
    email: cleanEmail,
    devOtpPreview: otpCode,
  };
}

export async function resendStudentOtp(email: string): Promise<{
  message: string;
  devOtpPreview: string;
}> {
  const supabase = getSupabase();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail.endsWith(ALLOWED_EMAIL_DOMAIN)) {
    throw new ServiceError(`Valid ${ALLOWED_EMAIL_DOMAIN} email required.`);
  }

  const { data: user } = await supabase
    .from('users')
    .select('id, is_verified')
    .eq('email', cleanEmail)
    .maybeSingle();

  if (!user) {
    throw new ServiceError('Account not found.', 404);
  }
  if (user.is_verified) {
    throw new ServiceError('This email is already verified. You can sign in.');
  }

  const otpCode = String(randomInt(100000, 999999));
  const otpHash = await bcrypt.hash(otpCode, 8);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  await supabase.from('otp_verifications').update({ consumed: 1 }).eq('email', cleanEmail);
  const { error } = await supabase.from('otp_verifications').insert({
    email: cleanEmail,
    otp_hash: otpHash,
    expires_at: expiresAt,
    consumed: 0,
  });
  if (error) throw new ServiceError(error.message);

  return {
    message: `Fresh 6-digit OTP issued for ${cleanEmail}.`,
    devOtpPreview: otpCode,
  };
}

export async function verifyStudentOtp(input: {
  email: string;
  otp: string;
}): Promise<{ user: UserProfile }> {
  const supabase = getSupabase();
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const otp = String(input.otp || '').trim();

  if (!cleanEmail || !otp) {
    throw new ServiceError('Email and 6-digit OTP are required.');
  }

  const { data: records } = await supabase
    .from('otp_verifications')
    .select('*')
    .eq('email', cleanEmail)
    .eq('consumed', 0)
    .order('id', { ascending: false })
    .limit(1);

  const record = records?.[0];
  if (!record) {
    throw new ServiceError('No active OTP found. Request a new code.');
  }
  if (new Date(record.expires_at).getTime() < Date.now()) {
    throw new ServiceError('OTP has expired. Request a fresh code.');
  }
  const match = await bcrypt.compare(otp, record.otp_hash);
  if (!match) {
    throw new ServiceError('Incorrect 6-digit OTP code.');
  }

  await supabase.from('otp_verifications').update({ consumed: 1 }).eq('id', record.id);
  const { data: user, error } = await supabase
    .from('users')
    .update({ is_verified: 1 })
    .eq('email', cleanEmail)
    .select('*')
    .single();

  if (error || !user) {
    throw new ServiceError(error?.message || 'Failed to verify student account.');
  }

  setActiveSessionUserId(user.id);
  return { user: await formatUserRow(user) };
}

export async function verifyStudentCredentials(input: {
  identifier: string;
  password: string;
}): Promise<{ verified: boolean; user: UserProfile }> {
  const supabase = getSupabase();
  const identifier = String(input.identifier || '').trim().toLowerCase();
  const password = String(input.password || '');

  if (!identifier || !password) {
    throw new ServiceError('Student email/username and password are required.');
  }

  const candidates = await findUsersByIdentifier(identifier);
  const usable = candidates.filter((u) => isUsableStoredPassword(u.password_hash));
  if (usable.length === 0) {
    throw new ServiceError('No matching student account found with those credentials.', 401);
  }

  let matchedUser: any = null;
  let needsRehash = false;
  for (const candidate of usable) {
    const check = await verifyStoredPassword(password, candidate.password_hash);
    if (check.valid) {
      matchedUser = candidate;
      needsRehash = check.needsRehash;
      break;
    }
  }

  if (!matchedUser) {
    throw new ServiceError('Incorrect student password.', 401);
  }

  if (needsRehash) {
    try {
      const upgradedHash = await hashPassword(password);
      await supabase
        .from('users')
        .update({ password_hash: upgradedHash })
        .eq('id', matchedUser.id);
    } catch {
      // Non-fatal
    }
  }

  if (!isUserVerifiedFlag(matchedUser.is_verified)) {
    throw new ServiceError(
      'Please verify your @stu.cu.edu.ng OTP before applying to become a tutor.',
      403
    );
  }

  setActiveSessionUserId(matchedUser.id);
  return {
    verified: true,
    user: await formatUserRow(matchedUser),
  };
}

export async function fetchCurrentUser(): Promise<{ user: UserProfile }> {
  const user = await requireAuthenticatedUser();
  return { user: await formatUserRow(user) };
}

export async function updateStudentProfile(input: {
  fullName: string;
  hall: string;
  roomNumber: string;
  level: number;
}): Promise<{ user: UserProfile }> {
  const authUser = await requireAuthenticatedUser();
  const cleanName = String(input.fullName || '').trim();
  const cleanHall = String(input.hall || '').trim();
  const cleanRoom = String(input.roomNumber || '').trim().toUpperCase();
  const cleanLevel = Number(input.level);

  if (
    !cleanName ||
    !HALLS.includes(cleanHall as any) ||
    !cleanRoom ||
    !LEVELS.includes(cleanLevel as any)
  ) {
    throw new ServiceError('Invalid profile details.');
  }

  const supabase = getSupabase();
  const { data: updated, error } = await supabase
    .from('users')
    .update({
      full_name: cleanName,
      hall: cleanHall,
      room_number: cleanRoom,
      level: cleanLevel,
    })
    .eq('id', authUser.id)
    .select('*')
    .single();

  if (error || !updated) {
    throw new ServiceError(error?.message || 'Failed to update profile.');
  }
  return { user: await formatUserRow(updated) };
}

// ==========================================
// PUBLIC COURSES & TUTORS DISCOVERY
// ==========================================

export async function fetchCourses(department?: string): Promise<{ courses: CourseItem[] }> {
  const supabase = getSupabase();
  let query = supabase
    .from('department_courses')
    .select('id, college, department, course_code, course_title, level')
    .order('level', { ascending: true })
    .order('college', { ascending: true })
    .order('department', { ascending: true })
    .order('course_code', { ascending: true });

  if (department && department.trim()) {
    query = query.eq('department', department.trim());
  }

  const { data, error } = await query;
  if (error) {
    throw new ServiceError(error.message || 'Failed to load courses.');
  }

  return {
    courses: (data || []).map((r) => ({
      id: r.id,
      college: r.college || 'General',
      department: r.department,
      courseCode: r.course_code,
      courseTitle: r.course_title,
      level: Number(r.level),
    })),
  };
}

export async function fetchTutorSlots(
  tutorId: number,
  dateStr: string
): Promise<{ openSlots: string[]; bookedSlots: string[]; scheduledSlots: string[] }> {
  if (!Number.isInteger(tutorId) || tutorId <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new ServiceError('Valid tutor ID and YYYY-MM-DD date required.');
  }

  await cleanupExpiredOldAppointments();
  await expireStalePayments();

  const supabase = getSupabase();
  const { data: tutor } = await supabase
    .from('tutor_profiles')
    .select('weekly_availability_json, is_active')
    .eq('id', tutorId)
    .maybeSingle();

  if (!tutor || !tutor.is_active) {
    return { openSlots: [], bookedSlots: [], scheduledSlots: [] };
  }

  const { data: override } = await supabase
    .from('availability_overrides')
    .select('slots_json')
    .eq('tutor_id', tutorId)
    .eq('override_date', dateStr)
    .maybeSingle();

  let scheduledSlots: string[] = [];
  if (override) {
    scheduledSlots = parseJsonSafe<string[]>(override.slots_json, []);
  } else {
    const weekly = parseJsonSafe<WeeklyAvailability>(tutor.weekly_availability_json, {});
    const dayKey = getDayKeyFromDate(dateStr);
    scheduledSlots = Array.isArray(weekly[dayKey]) ? weekly[dayKey] : [];
  }

  const { data: activeBookings } = await supabase
    .from('appointments')
    .select('time_slots_json')
    .eq('tutor_id', tutorId)
    .eq('session_date', dateStr)
    .in('status', ['awaiting_tutor', 'awaiting_payment', 'confirmed']);

  const bookedSet = new Set<string>();
  for (const b of activeBookings || []) {
    const slots = parseJsonSafe<string[]>(b.time_slots_json, []);
    for (const s of slots) bookedSet.add(s);
  }

  const openSlots = scheduledSlots.filter((s) => !bookedSet.has(s));
  return {
    openSlots,
    bookedSlots: Array.from(bookedSet),
    scheduledSlots,
  };
}

export async function fetchTutors(filters: {
  department?: string;
  level?: string | number;
  course?: string;
  hall?: string;
  search?: string;
  maxRate?: number;
  sort?: string;
  availableOn?: string;
}): Promise<{ tutors: TutorCardData[] }> {
  try {
    await cleanupExpiredOldAppointments();
    await expireStalePayments();

    const supabase = getSupabase();
    const { data: profileRows, error } = await supabase
      .from('tutor_profiles')
      .select('*')
      .eq('is_active', 1);

    if (error) {
      throw new ServiceError(error.message || 'Failed to load tutors.');
    }
    if (!profileRows || profileRows.length === 0) {
      return { tutors: [] };
    }

    const userIds = Array.from(new Set(profileRows.map((p) => p.user_id)));
    const { data: userRows, error: userErr } = await supabase
      .from('users')
      .select('id, username, full_name, email, department, level')
      .in('id', userIds);

    if (userErr) {
      throw new ServiceError(userErr.message || 'Failed to load tutor user accounts.');
    }

    const userMap = new Map((userRows || []).map((u) => [u.id, u]));

    let tutors: TutorCardData[] = [];
    for (const r of profileRows) {
      const u = userMap.get(r.user_id);
      if (!u) continue;
      tutors.push({
        id: r.id,
        userId: r.user_id,
        username: u.username,
        fullName: u.full_name,
        email: u.email,
        department: u.department,
        level: Number(u.level),
        hall: r.hall,
        bio: r.bio,
        hourlyRate: Number(r.hourly_rate),
        courses: parseJsonSafe<string[]>(r.courses_json, []),
        weeklyAvailability: parseJsonSafe<WeeklyAvailability>(r.weekly_availability_json, {}),
        photoData: r.photo_data || null,
        avgRating: Number(r.avg_rating || 0),
        reviewCount: Number(r.review_count || 0),
        isActive: Boolean(r.is_active),
      });
    }

    const dept = (filters.department || '').trim();
    const levelParam = filters.level && filters.level !== 'All' ? Number(filters.level) : null;
    const course = (filters.course || '').trim().toUpperCase();
    const hall = (filters.hall || '').trim();
    const search = (filters.search || '').trim().toLowerCase();
    const maxRate = filters.maxRate ? Number(filters.maxRate) : MAX_HOURLY_RATE;
    const sort = filters.sort || 'rating';
    const availableOn = (filters.availableOn || '').trim();

    if (dept && dept !== 'All') {
      tutors = tutors.filter((t) => t.department === dept);
    }
    if (levelParam && LEVELS.includes(levelParam as any)) {
      tutors = tutors.filter((t) => t.level === levelParam);
    }
    if (hall && hall !== 'All') {
      tutors = tutors.filter((t) => t.hall === hall);
    }
    if (!Number.isNaN(maxRate) && maxRate > 0) {
      tutors = tutors.filter((t) => t.hourlyRate <= maxRate);
    }
    if (course) {
      tutors = tutors.filter((t) => t.courses.some((c) => c.toUpperCase().includes(course)));
    }
    if (search) {
      tutors = tutors.filter(
        (t) =>
          t.fullName.toLowerCase().includes(search) ||
          t.username.toLowerCase().includes(search) ||
          t.department.toLowerCase().includes(search) ||
          t.courses.some((c) => c.toLowerCase().includes(search))
      );
    }
    if (availableOn && /^\d{4}-\d{2}-\d{2}$/.test(availableOn)) {
      const tutorIds = tutors.map((t) => t.id);
      const [{ data: overrides }, { data: bookings }] = await Promise.all([
        supabase
          .from('availability_overrides')
          .select('tutor_id, slots_json')
          .in('tutor_id', tutorIds)
          .eq('override_date', availableOn),
        supabase
          .from('appointments')
          .select('tutor_id, time_slots_json')
          .in('tutor_id', tutorIds)
          .eq('session_date', availableOn)
          .in('status', ['awaiting_tutor', 'awaiting_payment', 'confirmed']),
      ]);

      const overrideMap = new Map(
        (overrides || []).map((o) => [o.tutor_id, parseJsonSafe<string[]>(o.slots_json, [])])
      );
      const bookedMap = new Map<number, Set<string>>();
      for (const b of bookings || []) {
        const set = bookedMap.get(b.tutor_id) || new Set<string>();
        for (const s of parseJsonSafe<string[]>(b.time_slots_json, [])) {
          set.add(s);
        }
        bookedMap.set(b.tutor_id, set);
      }

      const dayKey = getDayKeyFromDate(availableOn);
      tutors = tutors.filter((t) => {
        const scheduled = overrideMap.has(t.id)
          ? overrideMap.get(t.id)!
          : Array.isArray(t.weeklyAvailability[dayKey])
            ? t.weeklyAvailability[dayKey]
            : [];
        const booked = bookedMap.get(t.id) || new Set<string>();
        return scheduled.some((s) => !booked.has(s));
      });
    }

    tutors.sort((a, b) => {
      if (sort === 'rate_asc') return a.hourlyRate - b.hourlyRate;
      if (sort === 'rate_desc') return b.hourlyRate - a.hourlyRate;
      if (sort === 'reviews') return b.reviewCount - a.reviewCount;
      return b.avgRating - a.avgRating || b.reviewCount - a.reviewCount;
    });

    return { tutors };
  } catch (err) {
    unwrapError(err, 'Failed to load tutors.');
  }
}

export async function fetchTutorDetails(tutorId: number): Promise<{
  tutor: TutorCardData;
  reviews: ReviewItem[];
}> {
  if (!Number.isInteger(tutorId) || tutorId <= 0) {
    throw new ServiceError('Invalid tutor ID.');
  }

  const supabase = getSupabase();
  const { data: r, error } = await supabase
    .from('tutor_profiles')
    .select('*')
    .eq('id', tutorId)
    .maybeSingle();

  if (error || !r) {
    throw new ServiceError('Tutor not found.', 404);
  }

  const { data: u } = await supabase
    .from('users')
    .select('id, username, full_name, email, department, level')
    .eq('id', r.user_id)
    .single();

  if (!u) {
    throw new ServiceError('Tutor account not found.', 404);
  }

  const { data: reviewRows } = await supabase
    .from('reviews')
    .select('id, appointment_id, student_id, course_code, rating, comment, created_at')
    .eq('tutor_id', tutorId)
    .order('created_at', { ascending: false });

  const studentIds = Array.from(new Set((reviewRows || []).map((rv) => rv.student_id)));
  const apptIds = Array.from(
    new Set((reviewRows || []).map((rv) => rv.appointment_id).filter(Boolean))
  ) as number[];

  const [{ data: studentRows }, { data: apptRows }] = await Promise.all([
    studentIds.length
      ? supabase.from('users').select('id, full_name, hall').in('id', studentIds)
      : Promise.resolve({ data: [] as any[] }),
    apptIds.length
      ? supabase.from('appointments').select('id, course_code').in('id', apptIds)
      : Promise.resolve({ data: [] as any[] }),
  ]);

  const studentMap = new Map((studentRows || []).map((s) => [s.id, s]));
  const apptMap = new Map((apptRows || []).map((a) => [a.id, a]));

  const reviews: ReviewItem[] = (reviewRows || []).map((rv) => {
    const stu = studentMap.get(rv.student_id);
    const appt = rv.appointment_id ? apptMap.get(rv.appointment_id) : null;
    const resolvedCourse =
      (rv.course_code && rv.course_code.trim()) || appt?.course_code || 'COURSE';
    return {
      id: rv.id,
      appointmentId: rv.appointment_id,
      studentName: stu?.full_name || 'Student',
      studentHall: stu?.hall || 'Campus',
      rating: Number(rv.rating),
      comment: rv.comment,
      courseCode: resolvedCourse,
      createdAt: rv.created_at,
    };
  });

  return {
    tutor: {
      id: r.id,
      userId: r.user_id,
      username: u.username,
      fullName: u.full_name,
      email: u.email,
      department: u.department,
      level: Number(u.level),
      hall: r.hall,
      bio: r.bio,
      hourlyRate: Number(r.hourly_rate),
      courses: parseJsonSafe<string[]>(r.courses_json, []),
      weeklyAvailability: parseJsonSafe<WeeklyAvailability>(r.weekly_availability_json, {}),
      photoData: r.photo_data || null,
      avgRating: Number(r.avg_rating || 0),
      reviewCount: Number(r.review_count || 0),
      isActive: Boolean(r.is_active),
    },
    reviews,
  };
}

// ==========================================
// APPOINTMENTS, PAYMENTS & REVIEWS
// ==========================================

async function hydrateAppointments(apptRows: any[]): Promise<AppointmentItem[]> {
  if (!apptRows || apptRows.length === 0) return [];
  const supabase = getSupabase();

  const apptIds = apptRows.map((a) => a.id);
  const studentIds = Array.from(new Set(apptRows.map((a) => a.student_id)));
  const tutorIds = Array.from(new Set(apptRows.map((a) => a.tutor_id)));

  const [{ data: tutorProfiles }, { data: txns }, { data: revs }] = await Promise.all([
    supabase
      .from('tutor_profiles')
      .select('id, user_id, hall, photo_data')
      .in('id', tutorIds),
    supabase.from('transactions').select('*').in('appointment_id', apptIds),
    supabase.from('reviews').select('id, appointment_id, rating').in('appointment_id', apptIds),
  ]);

  const allUserIds = Array.from(
    new Set([...studentIds, ...(tutorProfiles || []).map((tp) => tp.user_id)])
  );
  const { data: users } = await supabase
    .from('users')
    .select('id, full_name, email, hall, room_number, department')
    .in('id', allUserIds);

  const userMap = new Map((users || []).map((u) => [u.id, u]));
  const tutorMap = new Map((tutorProfiles || []).map((tp) => [tp.id, tp]));
  const txnMap = new Map((txns || []).map((t) => [t.appointment_id, t]));
  const revMap = new Map((revs || []).map((rv) => [rv.appointment_id, rv]));

  return apptRows.map((r) => {
    const stu = userMap.get(r.student_id);
    const tp = tutorMap.get(r.tutor_id);
    const tu = tp ? userMap.get(tp.user_id) : null;
    const txn = txnMap.get(r.id);
    const rev = revMap.get(r.id);

    return {
      id: r.id,
      bookingRef: r.booking_ref,
      studentId: r.student_id,
      studentName: stu?.full_name || 'Student',
      studentEmail: stu?.email || '',
      studentHall: stu?.hall || '',
      studentRoom: stu?.room_number || '',
      studentDepartment: stu?.department || '',
      tutorId: r.tutor_id,
      tutorName: tu?.full_name || 'Tutor',
      tutorEmail: tu?.email || '',
      tutorHall: tp?.hall || '',
      tutorDepartment: tu?.department || '',
      tutorPhoto: tp?.photo_data || null,
      courseCode: r.course_code,
      venue: r.venue,
      customVenueDetail: r.custom_venue_detail || null,
      sessionDate: r.session_date,
      timeSlots: parseJsonSafe<string[]>(r.time_slots_json, []),
      durationHours: Number(r.duration_hours),
      hourlyRateSnapshot: Number(r.hourly_rate_snapshot),
      totalCost: Number(r.total_cost),
      status: r.status,
      paymentDeadline: r.payment_deadline || null,
      notes: r.notes || null,
      createdAt: r.created_at,
      transaction: txn
        ? {
            id: txn.id,
            appointmentId: txn.appointment_id,
            reference: txn.reference,
            virtualAccountNumber: txn.virtual_account_number,
            virtualBankName: txn.virtual_bank_name,
            virtualAccountName: txn.virtual_account_name,
            expectedAmount: Number(txn.expected_amount),
            paidAmount: Number(txn.paid_amount || 0),
            status: txn.status,
            gatewayProvider: txn.gateway_provider,
            webhookSignatureValid: Boolean(txn.webhook_signature_valid),
            studentPaidAt: txn.student_paid_at || null,
            verifiedAt: txn.verified_at || null,
            createdAt: txn.created_at,
          }
        : null,
      hasReview: Boolean(rev),
      reviewRating: rev ? Number(rev.rating) : undefined,
    };
  });
}

export async function createAppointment(input: {
  tutorId: number;
  courseCode: string;
  venue: string;
  customVenueDetail: string | null;
  sessionDate: string;
  timeSlots: string[];
  notes?: string;
}): Promise<{ ok: boolean; appointmentId: number; bookingRef: string; totalCost: number }> {
  const authUser = await requireAuthenticatedUser();
  const tId = Number(input.tutorId);
  const cleanCourse = String(input.courseCode || '').trim().toUpperCase();
  const cleanVenue = String(input.venue || '').trim();
  const cleanDate = String(input.sessionDate || '').trim();
  const cleanCustomVenue = input.customVenueDetail ? String(input.customVenueDetail).trim() : null;
  const cleanNotes = input.notes ? String(input.notes).trim().slice(0, 300) : null;

  if (!Number.isInteger(tId) || tId <= 0) {
    throw new ServiceError('Valid tutor is required.');
  }
  if (!cleanCourse) {
    throw new ServiceError('Target course code is required.');
  }
  if (!VENUES.includes(cleanVenue as any)) {
    throw new ServiceError('Please select a valid campus venue.');
  }
  if (cleanVenue === 'Custom Room' && !cleanCustomVenue) {
    throw new ServiceError('Please specify the custom room location.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new ServiceError('Valid session date (YYYY-MM-DD) is required.');
  }
  if (!Array.isArray(input.timeSlots) || input.timeSlots.length === 0) {
    throw new ServiceError('Select at least one hourly time slot.');
  }

  const validSlots = new Set<string>(HOURLY_SLOTS);
  const requestedSlots = Array.from(
    new Set(input.timeSlots.filter((s): s is string => typeof s === 'string' && validSlots.has(s)))
  ).sort();

  if (requestedSlots.length === 0 || requestedSlots.length > 4) {
    throw new ServiceError('You may book between 1 and 4 hourly slots per session.');
  }

  const supabase = getSupabase();
  const { data: tutor } = await supabase
    .from('tutor_profiles')
    .select('id, user_id, hourly_rate, courses_json, is_active')
    .eq('id', tId)
    .maybeSingle();

  if (!tutor || !tutor.is_active) {
    throw new ServiceError('Tutor is not currently active.', 404);
  }
  if (tutor.user_id === authUser.id) {
    throw new ServiceError('You cannot book a tutoring session with yourself.');
  }

  const { openSlots } = await fetchTutorSlots(tId, cleanDate);
  const openSet = new Set(openSlots);
  const unavailable = requestedSlots.filter((s) => !openSet.has(s));
  if (unavailable.length > 0) {
    throw new ServiceError(
      `Selected time slot(s) ${unavailable.join(', ')} are no longer available. Please pick another slot.`,
      409
    );
  }

  const durationHours = requestedSlots.length;
  const hourlyRate = Number(tutor.hourly_rate);
  const totalCost = hourlyRate * durationHours;
  const bookingRef = `HL-${Date.now().toString(36).toUpperCase()}-${randomInt(100, 999)}`;
  const nowIso = new Date().toISOString();

  const { data: inserted, error } = await supabase
    .from('appointments')
    .insert({
      booking_ref: bookingRef,
      student_id: authUser.id,
      tutor_id: tId,
      course_code: cleanCourse,
      venue: cleanVenue,
      custom_venue_detail: cleanCustomVenue,
      session_date: cleanDate,
      time_slots_json: JSON.stringify(requestedSlots),
      duration_hours: durationHours,
      hourly_rate_snapshot: hourlyRate,
      total_cost: totalCost,
      status: 'awaiting_tutor',
      notes: cleanNotes,
      updated_at: nowIso,
    })
    .select('id')
    .single();

  if (error || !inserted) {
    throw new ServiceError(error?.message || 'Failed to create booking.');
  }

  return {
    ok: true,
    appointmentId: inserted.id,
    bookingRef,
    totalCost,
  };
}

export async function fetchStudentAppointments(): Promise<{ appointments: AppointmentItem[] }> {
  const authUser = await requireAuthenticatedUser();
  await cleanupExpiredOldAppointments();
  await expireStalePayments();

  const supabase = getSupabase();
  const { data: rows, error } = await supabase
    .from('appointments')
    .select('*')
    .eq('student_id', authUser.id)
    .order('created_at', { ascending: false });

  if (error) {
    throw new ServiceError(error.message || 'Failed to load appointments.');
  }

  return { appointments: await hydrateAppointments(rows || []) };
}

export async function cancelStudentAppointment(appointmentId: number): Promise<{ message: string }> {
  const authUser = await requireAuthenticatedUser();
  const supabase = getSupabase();

  const { data: appt } = await supabase
    .from('appointments')
    .select('id, status')
    .eq('id', appointmentId)
    .eq('student_id', authUser.id)
    .maybeSingle();

  if (!appt) {
    throw new ServiceError('Appointment not found.', 404);
  }
  if (!['awaiting_tutor', 'awaiting_payment'].includes(appt.status)) {
    throw new ServiceError('Only pending or awaiting-payment bookings can be cancelled.');
  }

  const nowIso = new Date().toISOString();
  await supabase
    .from('appointments')
    .update({ status: 'expired', updated_at: nowIso })
    .eq('id', appointmentId);

  await supabase
    .from('transactions')
    .update({ status: 'expired' })
    .eq('appointment_id', appointmentId)
    .eq('status', 'pending');

  return { message: 'Booking cancelled and time slots released.' };
}

export async function submitAppointmentReview(
  appointmentId: number,
  input: { rating: number; comment: string }
): Promise<{ message: string }> {
  const authUser = await requireAuthenticatedUser();
  const rating = Number(input.rating);
  const comment = String(input.comment || '').trim();

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new ServiceError('Rating must be between 1 and 5 stars.');
  }
  if (comment.length < 5) {
    throw new ServiceError('Please write a short review (at least 5 characters).');
  }

  const supabase = getSupabase();
  const { data: appt } = await supabase
    .from('appointments')
    .select('*')
    .eq('id', appointmentId)
    .eq('student_id', authUser.id)
    .maybeSingle();

  if (!appt) {
    throw new ServiceError('Appointment not found.', 404);
  }
  if (appt.status !== 'confirmed') {
    throw new ServiceError('Only confirmed sessions can be reviewed.');
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  if (todayStr <= appt.session_date) {
    throw new ServiceError(`Ratings unlock after the lecture date (${appt.session_date}).`);
  }

  const { data: existing } = await supabase
    .from('reviews')
    .select('id')
    .eq('appointment_id', appointmentId)
    .maybeSingle();

  if (existing) {
    throw new ServiceError('You have already reviewed this session.', 409);
  }

  const { error } = await supabase.from('reviews').insert({
    appointment_id: appointmentId,
    student_id: authUser.id,
    tutor_id: appt.tutor_id,
    course_code: appt.course_code,
    rating,
    comment: comment.slice(0, 500),
  });

  if (error) {
    throw new ServiceError(error.message || 'Failed to publish review.');
  }

  await recalculateTutorRating(appt.tutor_id);
  return { message: 'Thank you! Your review has been published and tutor rating updated.' };
}

export async function markAppointmentPaid(appointmentId: number): Promise<{
  status: string;
  studentPaidAt?: string;
  message: string;
}> {
  const authUser = await requireAuthenticatedUser();
  await expireStalePayments();

  const supabase = getSupabase();
  const { data: appt } = await supabase
    .from('appointments')
    .select('*')
    .eq('id', appointmentId)
    .maybeSingle();

  if (!appt || appt.student_id !== authUser.id) {
    throw new ServiceError('Appointment not found.', 404);
  }
  if (appt.status === 'confirmed') {
    return { status: 'confirmed', message: 'This booking is already confirmed.' };
  }
  if (appt.status !== 'awaiting_payment') {
    throw new ServiceError(`Cannot submit payment notice when booking is '${appt.status}'.`);
  }

  const { data: txn } = await supabase
    .from('transactions')
    .select('*')
    .eq('appointment_id', appointmentId)
    .maybeSingle();

  if (!txn) {
    throw new ServiceError('Payment instructions are not ready yet.', 404);
  }
  if (txn.student_paid_at) {
    return {
      status: 'awaiting_payment',
      studentPaidAt: txn.student_paid_at,
      message: 'Payment already marked as sent. An admin is verifying your Access Bank transfer.',
    };
  }

  const nowIso = new Date().toISOString();
  const { error: txnErr } = await supabase
    .from('transactions')
    .update({
      student_paid_at: nowIso,
      virtual_account_number: BANK_TRANSFER_DETAILS.accountNumber,
      virtual_bank_name: BANK_TRANSFER_DETAILS.bankName,
      virtual_account_name: BANK_TRANSFER_DETAILS.accountName,
      gateway_provider: 'access_bank_manual',
    })
    .eq('id', txn.id);

  if (txnErr) throw new ServiceError(txnErr.message);

  await supabase
    .from('appointments')
    .update({ payment_deadline: null, updated_at: nowIso })
    .eq('id', appointmentId);

  return {
    status: 'awaiting_payment',
    studentPaidAt: nowIso,
    message: 'Payment marked as sent! An admin will verify your Access Bank transfer and confirm your booking.',
  };
}

// ==========================================
// TUTOR APPLICATIONS & TUTOR HUB
// ==========================================

export async function fetchMyTutorApplication(): Promise<{
  application: TutorApplicationItem | null;
}> {
  const authUser = await requireAuthenticatedUser();
  const supabase = getSupabase();
  const { data: appRow, error } = await supabase
    .from('tutor_applications')
    .select('*')
    .eq('user_id', authUser.id)
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new ServiceError(error.message || 'Failed to check tutor application.');
  }
  if (!appRow) {
    return { application: null };
  }

  return {
    application: {
      id: appRow.id,
      userId: appRow.user_id,
      username: authUser.username,
      fullName: authUser.full_name,
      email: authUser.email,
      department: authUser.department,
      level: Number(authUser.level),
      hall: appRow.hall,
      bio: appRow.bio,
      hourlyRate: Number(appRow.hourly_rate),
      courses: parseJsonSafe<string[]>(appRow.courses_json, []),
      weeklyAvailability: parseJsonSafe<WeeklyAvailability>(appRow.weekly_availability_json, {}),
      photoData: appRow.photo_data || null,
      status: appRow.status,
      reviewerNote: appRow.reviewer_note || null,
      createdAt: appRow.created_at,
    },
  };
}

export async function submitTutorApplication(input: {
  bio: string;
  hourlyRate: number;
  hall: string;
  courses: string[];
  weeklyAvailability: WeeklyAvailability;
  photoData: string | null;
}): Promise<{ message: string; applicationId: number }> {
  const authUser = await requireAuthenticatedUser();
  const cleanBio = String(input.bio || '').trim();
  const rate = Number(input.hourlyRate);
  const cleanHall = String(input.hall || '').trim();

  if (cleanBio.length < 20) {
    throw new ServiceError('Bio must be at least 20 characters explaining your coursework strengths.');
  }
  if (!Number.isInteger(rate) || rate < 500 || rate > MAX_HOURLY_RATE) {
    throw new ServiceError(`Hourly rate must be between ₦500 and ₦${MAX_HOURLY_RATE.toLocaleString()}.`);
  }
  if (!HALLS.includes(cleanHall as any)) {
    throw new ServiceError('Please select a valid Hall of Residence.');
  }
  if (!Array.isArray(input.courses) || input.courses.length === 0) {
    throw new ServiceError('Select or enter at least one course code you can tutor.');
  }

  const cleanCourses = Array.from(
    new Set(
      input.courses
        .map((c: unknown) => String(c).replace(/\s+/g, '').toUpperCase())
        .filter((c: string) => /^[A-Z]{2,5}\d{3}$/.test(c))
    )
  );
  if (cleanCourses.length === 0) {
    throw new ServiceError('Course codes must follow campus format (e.g. GET220, EIE221, GST111).');
  }

  const sanitizedSched = sanitizeWeeklyAvailability(input.weeklyAvailability);
  const totalSlots = Object.values(sanitizedSched).reduce((acc, s) => acc + s.length, 0);
  if (totalSlots === 0) {
    throw new ServiceError('Select at least one open hourly slot in your weekly availability grid.');
  }

  const validPhoto = validatePhotoData(input.photoData);
  const supabase = getSupabase();

  const { data: existingTutor } = await supabase
    .from('tutor_profiles')
    .select('id')
    .eq('user_id', authUser.id)
    .maybeSingle();
  if (existingTutor) {
    throw new ServiceError('You already have an active tutor profile.', 409);
  }

  const { data: existingPending } = await supabase
    .from('tutor_applications')
    .select('id')
    .eq('user_id', authUser.id)
    .eq('status', 'pending')
    .maybeSingle();
  if (existingPending) {
    throw new ServiceError('You already have a pending tutor application under review.', 409);
  }

  const { data: inserted, error } = await supabase
    .from('tutor_applications')
    .insert({
      user_id: authUser.id,
      bio: cleanBio,
      hourly_rate: rate,
      hall: cleanHall,
      courses_json: JSON.stringify(cleanCourses),
      weekly_availability_json: JSON.stringify(sanitizedSched),
      photo_data: validPhoto,
      status: 'pending',
    })
    .select('id')
    .single();

  if (error || !inserted) {
    throw new ServiceError(error?.message || 'Failed to submit tutor application.');
  }

  return {
    message: 'Tutor application submitted for admin review.',
    applicationId: inserted.id,
  };
}

export async function fetchTutorHub(): Promise<{
  tutorProfile: {
    id: number;
    bio: string;
    hourlyRate: number;
    hall: string;
    courses: string[];
    weeklyAvailability: WeeklyAvailability;
    defaultWeeklyAvailability: WeeklyAvailability;
    photoData: string | null;
    avgRating: number;
    reviewCount: number;
    isActive: boolean;
    lastResetAt: string | null;
  };
  appointments: AppointmentItem[];
  overrides: Array<{ id: number; overrideDate: string; slots: string[]; note: string | null }>;
}> {
  const authUser = await requireAuthenticatedUser();
  await cleanupExpiredOldAppointments();
  await expireStalePayments();

  const supabase = getSupabase();
  const { data: tutor } = await supabase
    .from('tutor_profiles')
    .select('*')
    .eq('user_id', authUser.id)
    .maybeSingle();

  if (!tutor) {
    throw new ServiceError('Tutor profile not found. Apply to become a tutor first.', 403);
  }

  const [{ data: apptRows }, { data: overrideRows }] = await Promise.all([
    supabase
      .from('appointments')
      .select('*')
      .eq('tutor_id', tutor.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('availability_overrides')
      .select('id, override_date, slots_json, note')
      .eq('tutor_id', tutor.id)
      .order('override_date', { ascending: true }),
  ]);

  return {
    tutorProfile: {
      id: tutor.id,
      bio: tutor.bio,
      hourlyRate: Number(tutor.hourly_rate),
      hall: tutor.hall,
      courses: parseJsonSafe<string[]>(tutor.courses_json, []),
      weeklyAvailability: parseJsonSafe<WeeklyAvailability>(tutor.weekly_availability_json, {}),
      defaultWeeklyAvailability: parseJsonSafe<WeeklyAvailability>(
        tutor.default_weekly_availability_json,
        {}
      ),
      photoData: tutor.photo_data || null,
      avgRating: Number(tutor.avg_rating || 0),
      reviewCount: Number(tutor.review_count || 0),
      isActive: Boolean(tutor.is_active),
      lastResetAt: tutor.last_reset_at || null,
    },
    appointments: await hydrateAppointments(apptRows || []),
    overrides: (overrideRows || []).map((o) => ({
      id: o.id,
      overrideDate: o.override_date,
      slots: parseJsonSafe<string[]>(o.slots_json, []),
      note: o.note || null,
    })),
  };
}

export async function respondToBooking(
  appointmentId: number,
  action: 'accept' | 'decline'
): Promise<{
  message: string;
  virtualAccountNumber?: string;
  bankName?: string;
  reference?: string;
  paymentDeadline?: string;
}> {
  const authUser = await requireAuthenticatedUser();
  await expireStalePayments();

  if (!['accept', 'decline'].includes(action)) {
    throw new ServiceError("Action must be 'accept' or 'decline'.");
  }

  const supabase = getSupabase();
  const { data: tutor } = await supabase
    .from('tutor_profiles')
    .select('id')
    .eq('user_id', authUser.id)
    .maybeSingle();

  if (!tutor) {
    throw new ServiceError('Tutor profile required.', 403);
  }

  const { data: appt } = await supabase
    .from('appointments')
    .select('*')
    .eq('id', appointmentId)
    .eq('tutor_id', tutor.id)
    .maybeSingle();

  if (!appt) {
    throw new ServiceError('Booking request not found.', 404);
  }
  if (appt.status !== 'awaiting_tutor') {
    throw new ServiceError(`Cannot ${action} appointment in status '${appt.status}'.`);
  }

  const nowIso = new Date().toISOString();
  if (action === 'decline') {
    const { error } = await supabase
      .from('appointments')
      .update({ status: 'declined', updated_at: nowIso })
      .eq('id', appointmentId);
    if (error) throw new ServiceError(error.message);
    return { message: 'Booking request declined and time slots released.' };
  }

  const { data: studentRow } = await supabase
    .from('users')
    .select('full_name')
    .eq('id', appt.student_id)
    .maybeSingle();

  const deadline = new Date(Date.now() + PAYMENT_WINDOW_MINUTES * 60 * 1000).toISOString();
  const reference = `HL-PAY-${appt.booking_ref}-${randomInt(1000, 9999)}`;

  const { error: apptErr } = await supabase
    .from('appointments')
    .update({ status: 'awaiting_payment', payment_deadline: deadline, updated_at: nowIso })
    .eq('id', appointmentId);
  if (apptErr) throw new ServiceError(apptErr.message);

  const { error: txnErr } = await supabase.from('transactions').insert({
    appointment_id: appointmentId,
    reference,
    virtual_account_number: BANK_TRANSFER_DETAILS.accountNumber,
    virtual_bank_name: BANK_TRANSFER_DETAILS.bankName,
    virtual_account_name: BANK_TRANSFER_DETAILS.accountName,
    expected_amount: Number(appt.total_cost),
    paid_amount: 0,
    status: 'pending',
    gateway_provider: 'access_bank_manual',
    webhook_signature_valid: 0,
    booking_ref_snapshot: appt.booking_ref,
    course_code_snapshot: appt.course_code,
    student_name_snapshot: studentRow?.full_name || 'Student',
    tutor_name_snapshot: authUser.full_name || 'Campus Tutor',
  });
  if (txnErr) throw new ServiceError(txnErr.message);

  return {
    message: `Booking accepted. Access Bank (${BANK_TRANSFER_DETAILS.accountNumber}) transfer instructions sent to student.`,
    virtualAccountNumber: BANK_TRANSFER_DETAILS.accountNumber,
    bankName: BANK_TRANSFER_DETAILS.bankName,
    reference,
    paymentDeadline: deadline,
  };
}

export async function updateTutorRate(
  hourlyRate: number
): Promise<{ hourlyRate: number; message: string }> {
  const authUser = await requireAuthenticatedUser();
  const rate = Number(hourlyRate);
  if (!Number.isInteger(rate) || rate < 500 || rate > MAX_HOURLY_RATE) {
    throw new ServiceError(
      `Hourly fee must be a whole number between ₦500 and ₦${MAX_HOURLY_RATE.toLocaleString()}/hr.`
    );
  }

  const supabase = getSupabase();
  const { data: tutor } = await supabase
    .from('tutor_profiles')
    .select('id')
    .eq('user_id', authUser.id)
    .maybeSingle();

  if (!tutor) {
    throw new ServiceError('Tutor profile required.', 403);
  }

  const { error } = await supabase
    .from('tutor_profiles')
    .update({ hourly_rate: rate })
    .eq('id', tutor.id);

  if (error) throw new ServiceError(error.message);

  return {
    hourlyRate: rate,
    message: `Hourly fee updated to ₦${rate.toLocaleString()}/hr.`,
  };
}

export async function updateTutorAvailability(input: {
  bio: string;
  hourlyRate: number;
  hall: string;
  courses: string[];
  weeklyAvailability: WeeklyAvailability;
  saveAsDefault: boolean;
}): Promise<{ message: string }> {
  const authUser = await requireAuthenticatedUser();
  const cleanBio = String(input.bio || '').trim();
  const rate = Number(input.hourlyRate);
  const cleanHall = String(input.hall || '').trim();

  if (
    cleanBio.length < 15 ||
    !Number.isInteger(rate) ||
    rate < 500 ||
    rate > MAX_HOURLY_RATE ||
    !HALLS.includes(cleanHall as any)
  ) {
    throw new ServiceError('Invalid tutor settings or rate exceeds ₦3,000/hr.');
  }

  const cleanCourses = Array.isArray(input.courses)
    ? Array.from(
        new Set(
          input.courses
            .map((c: unknown) => String(c).replace(/\s+/g, '').toUpperCase())
            .filter((c) => /^[A-Z]{2,5}\d{3}$/.test(c))
        )
      )
    : [];
  if (cleanCourses.length === 0) {
    throw new ServiceError('Include at least one valid course code (e.g. GET220, GST111).');
  }

  const supabase = getSupabase();
  const { data: tutor } = await supabase
    .from('tutor_profiles')
    .select('id')
    .eq('user_id', authUser.id)
    .maybeSingle();

  if (!tutor) {
    throw new ServiceError('Tutor profile required.', 403);
  }

  const schedJson = JSON.stringify(sanitizeWeeklyAvailability(input.weeklyAvailability));
  const payload: Record<string, any> = {
    bio: cleanBio,
    hourly_rate: rate,
    hall: cleanHall,
    courses_json: JSON.stringify(cleanCourses),
    weekly_availability_json: schedJson,
  };
  if (input.saveAsDefault) {
    payload.default_weekly_availability_json = schedJson;
  }

  const { error } = await supabase.from('tutor_profiles').update(payload).eq('id', tutor.id);
  if (error) throw new ServiceError(error.message);

  return { message: 'Tutor schedule and settings updated.' };
}

export async function saveTutorOverride(input: {
  overrideDate: string;
  slots: string[];
  note: string;
}): Promise<{ message: string }> {
  const authUser = await requireAuthenticatedUser();
  const dateStr = String(input.overrideDate || '').trim();
  const note = input.note ? String(input.note).trim().slice(0, 120) : null;
  const rawSlots = Array.isArray(input.slots) ? input.slots : [];
  const validSlots = new Set<string>(HOURLY_SLOTS);
  const slots = Array.from(
    new Set(rawSlots.filter((s): s is string => typeof s === 'string' && validSlots.has(s)))
  ).sort();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new ServiceError('Valid YYYY-MM-DD override date required.');
  }

  const supabase = getSupabase();
  const { data: tutor } = await supabase
    .from('tutor_profiles')
    .select('id')
    .eq('user_id', authUser.id)
    .maybeSingle();

  if (!tutor) {
    throw new ServiceError('Tutor profile required.', 403);
  }

  const { error } = await supabase.from('availability_overrides').upsert(
    {
      tutor_id: tutor.id,
      override_date: dateStr,
      slots_json: JSON.stringify(slots),
      note,
    },
    { onConflict: 'tutor_id,override_date' }
  );

  if (error) throw new ServiceError(error.message);
  return { message: `Date override saved for ${dateStr}.` };
}

export async function deleteTutorOverride(dateStr: string): Promise<{ message: string }> {
  const authUser = await requireAuthenticatedUser();
  const supabase = getSupabase();
  const { data: tutor } = await supabase
    .from('tutor_profiles')
    .select('id')
    .eq('user_id', authUser.id)
    .maybeSingle();

  if (!tutor) {
    throw new ServiceError('Tutor profile required.', 403);
  }

  const { error } = await supabase
    .from('availability_overrides')
    .delete()
    .eq('tutor_id', tutor.id)
    .eq('override_date', dateStr);

  if (error) throw new ServiceError(error.message);
  return { message: 'Date override removed.' };
}

export async function resetTutorWeeklyAvailability(): Promise<{ message: string }> {
  const authUser = await requireAuthenticatedUser();
  const supabase = getSupabase();
  const { data: tutor } = await supabase
    .from('tutor_profiles')
    .select('id, default_weekly_availability_json')
    .eq('user_id', authUser.id)
    .maybeSingle();

  if (!tutor) {
    throw new ServiceError('Tutor profile required.', 403);
  }

  const { error } = await supabase
    .from('tutor_profiles')
    .update({
      weekly_availability_json: tutor.default_weekly_availability_json,
      last_reset_at: new Date().toISOString(),
    })
    .eq('id', tutor.id);

  if (error) throw new ServiceError(error.message);
  return { message: 'Weekly availability restored from default schedule.' };
}

// ==========================================
// ADMIN CONSOLE OPERATIONS
// ==========================================

export async function fetchAdminOverview(): Promise<AdminOverviewData> {
  const adminUser = await requireAdminUser();
  await cleanupExpiredOldAppointments();
  await expireStalePayments();

  const supabase = getSupabase();
  const [
    { count: totalStudents },
    { count: activeTutors },
    { count: confirmedSessions },
    { count: pendingApplications },
    { data: successTxns },
    { data: rawTxns },
    { courses },
  ] = await Promise.all([
    supabase.from('users').select('id', { count: 'exact', head: true }).eq('is_verified', 1),
    supabase.from('tutor_profiles').select('id', { count: 'exact', head: true }).eq('is_active', 1),
    supabase
      .from('appointments')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'confirmed'),
    supabase
      .from('tutor_applications')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending'),
    supabase.from('transactions').select('paid_amount').eq('status', 'success'),
    supabase.from('transactions').select('*').order('created_at', { ascending: false }).limit(80),
    fetchCourses(),
  ]);

  const totalRevenue = (successTxns || []).reduce(
    (sum, t) => sum + Number(t.paid_amount || 0),
    0
  );

  // Hydrate transaction appointment/student/tutor snapshots
  const txnRows = rawTxns || [];
  const apptIds = Array.from(
    new Set(txnRows.map((t) => t.appointment_id).filter(Boolean))
  ) as number[];

  const { data: appts } = apptIds.length
    ? await supabase
        .from('appointments')
        .select('id, booking_ref, course_code, status, student_id, tutor_id')
        .in('id', apptIds)
    : { data: [] as any[] };

  const apptMap = new Map((appts || []).map((a) => [a.id, a]));
  const studentIds = Array.from(new Set((appts || []).map((a) => a.student_id)));
  const tutorIds = Array.from(new Set((appts || []).map((a) => a.tutor_id)));
  const { data: tutorProfiles } = tutorIds.length
    ? await supabase.from('tutor_profiles').select('id, user_id').in('id', tutorIds)
    : { data: [] as any[] };
  const tpMap = new Map((tutorProfiles || []).map((tp) => [tp.id, tp.user_id]));
  const allUserIds = Array.from(
    new Set([...studentIds, ...(tutorProfiles || []).map((tp) => tp.user_id)])
  );
  const { data: users } = allUserIds.length
    ? await supabase.from('users').select('id, full_name').in('id', allUserIds)
    : { data: [] as any[] };
  const userMap = new Map((users || []).map((u) => [u.id, u.full_name]));

  const sortedTxns = [...txnRows].sort((a, b) => {
    const rank = (t: any) =>
      t.status === 'pending' && t.student_paid_at ? 0 : t.status === 'pending' ? 1 : 2;
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });

  const transactions = sortedTxns.slice(0, 40).map((t) => {
    const appt = t.appointment_id ? apptMap.get(t.appointment_id) : null;
    const stuName = appt ? userMap.get(appt.student_id) : null;
    const tuUserId = appt ? tpMap.get(appt.tutor_id) : null;
    const tuName = tuUserId ? userMap.get(tuUserId) : null;
    return {
      id: t.id,
      appointmentId: t.appointment_id || null,
      bookingRef: appt?.booking_ref || t.booking_ref_snapshot || t.reference,
      courseCode: appt?.course_code || t.course_code_snapshot || '—',
      appointmentStatus:
        appt?.status || (t.status === 'success' ? 'confirmed' : String(t.status)),
      studentName: stuName || t.student_name_snapshot || 'Student',
      tutorName: tuName || t.tutor_name_snapshot || 'Tutor',
      reference: t.reference,
      virtualAccountNumber: t.virtual_account_number,
      virtualBankName: t.virtual_bank_name,
      expectedAmount: Number(t.expected_amount),
      paidAmount: Number(t.paid_amount || 0),
      status: t.status,
      webhookSignatureValid: Boolean(t.webhook_signature_valid),
      webhookPayloadJson: t.webhook_payload_json || null,
      studentPaidAt: t.student_paid_at || null,
      verifiedAt: t.verified_at || null,
      createdAt: t.created_at,
    };
  });

  return {
    adminTier: adminUser.admin_tier === 'main' ? 'main' : 'sub',
    paystackLiveConfigured: false,
    metrics: {
      totalStudents: totalStudents || 0,
      activeTutors: activeTutors || 0,
      confirmedSessions: confirmedSessions || 0,
      totalRevenue,
      pendingApplications: pendingApplications || 0,
    },
    transactions,
    courses,
  };
}

export async function fetchAdminTutors(): Promise<{ tutors: AdminManagedTutor[] }> {
  await requireAdminUser();
  const supabase = getSupabase();

  const { data: profiles, error } = await supabase.from('tutor_profiles').select('*');
  if (error) throw new ServiceError(error.message);
  if (!profiles || profiles.length === 0) return { tutors: [] };

  const userIds = profiles.map((p) => p.user_id);
  const tutorIds = profiles.map((p) => p.id);

  const [{ data: users }, { data: awaitingAppts }] = await Promise.all([
    supabase
      .from('users')
      .select('id, username, full_name, email, department, password_hash')
      .in('id', userIds),
    supabase
      .from('appointments')
      .select('tutor_id')
      .in('tutor_id', tutorIds)
      .eq('status', 'awaiting_tutor'),
  ]);

  const userMap = new Map((users || []).map((u) => [u.id, u]));
  const pendingCounts = new Map<number, number>();
  for (const a of awaitingAppts || []) {
    pendingCounts.set(a.tutor_id, (pendingCounts.get(a.tutor_id) || 0) + 1);
  }

  const tutors: AdminManagedTutor[] = [];
  for (const tp of profiles) {
    const u = userMap.get(tp.user_id);
    if (!u) continue;
    tutors.push({
      tutorProfileId: tp.id,
      userId: u.id,
      username: u.username,
      fullName: u.full_name,
      email: u.email,
      department: u.department,
      hall: tp.hall,
      hourlyRate: Number(tp.hourly_rate),
      hasPassword: Boolean(u.password_hash),
      pendingRequestsCount: pendingCounts.get(tp.id) || 0,
    });
  }

  tutors.sort(
    (a, b) =>
      b.pendingRequestsCount - a.pendingRequestsCount || a.fullName.localeCompare(b.fullName)
  );
  return { tutors };
}

export async function fetchAdminApplications(): Promise<{
  applications: TutorApplicationItem[];
}> {
  await requireAdminUser(true);
  const supabase = getSupabase();

  const { data: rows, error } = await supabase
    .from('tutor_applications')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) throw new ServiceError(error.message);
  if (!rows || rows.length === 0) return { applications: [] };

  const userIds = Array.from(new Set(rows.map((r) => r.user_id)));
  const { data: users } = await supabase
    .from('users')
    .select('id, username, full_name, email, department, level')
    .in('id', userIds);
  const userMap = new Map((users || []).map((u) => [u.id, u]));

  const sorted = [...rows].sort((a, b) => {
    const rank = (s: string) => (s === 'pending' ? 0 : 1);
    const d = rank(a.status) - rank(b.status);
    if (d !== 0) return d;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });

  const applications: TutorApplicationItem[] = [];
  for (const r of sorted) {
    const u = userMap.get(r.user_id);
    if (!u) continue;
    applications.push({
      id: r.id,
      userId: r.user_id,
      username: u.username,
      fullName: u.full_name,
      email: u.email,
      department: u.department,
      level: Number(u.level),
      hall: r.hall,
      bio: r.bio,
      hourlyRate: Number(r.hourly_rate),
      courses: parseJsonSafe<string[]>(r.courses_json, []),
      weeklyAvailability: parseJsonSafe<WeeklyAvailability>(r.weekly_availability_json, {}),
      photoData: r.photo_data || null,
      status: r.status,
      reviewerNote: r.reviewer_note || null,
      createdAt: r.created_at,
    });
  }

  return { applications };
}

export async function reviewTutorApplication(
  applicationId: number,
  action: 'approve' | 'reject',
  note?: string
): Promise<{ message: string }> {
  const adminUser = await requireAdminUser(true);
  if (!['approve', 'reject'].includes(action)) {
    throw new ServiceError("Action must be 'approve' or 'reject'.");
  }

  const cleanNote = note ? String(note).trim().slice(0, 250) : null;
  const supabase = getSupabase();

  const { data: application } = await supabase
    .from('tutor_applications')
    .select('*')
    .eq('id', applicationId)
    .maybeSingle();

  if (!application) {
    throw new ServiceError('Application not found.', 404);
  }
  if (application.status !== 'pending') {
    throw new ServiceError('Application has already been reviewed.');
  }

  const nowIso = new Date().toISOString();
  if (action === 'reject') {
    const { error } = await supabase
      .from('tutor_applications')
      .update({
        status: 'rejected',
        reviewer_note: cleanNote,
        reviewed_by: adminUser.id,
        reviewed_at: nowIso,
      })
      .eq('id', applicationId);
    if (error) throw new ServiceError(error.message);
    return { message: 'Tutor application rejected.' };
  }

  await supabase
    .from('tutor_applications')
    .update({
      status: 'approved',
      reviewer_note: cleanNote,
      reviewed_by: adminUser.id,
      reviewed_at: nowIso,
    })
    .eq('id', applicationId);

  const { data: applicantUser } = await supabase
    .from('users')
    .select('id, role')
    .eq('id', application.user_id)
    .single();

  if (applicantUser && applicantUser.role !== 'admin') {
    await supabase.from('users').update({ role: 'tutor' }).eq('id', application.user_id);
  }

  const { data: existingProfile } = await supabase
    .from('tutor_profiles')
    .select('id, photo_data')
    .eq('user_id', application.user_id)
    .maybeSingle();

  if (existingProfile) {
    await supabase
      .from('tutor_profiles')
      .update({
        bio: application.bio,
        hourly_rate: application.hourly_rate,
        hall: application.hall,
        courses_json: application.courses_json,
        weekly_availability_json: application.weekly_availability_json,
        default_weekly_availability_json: application.weekly_availability_json,
        photo_data: application.photo_data || existingProfile.photo_data,
        is_active: 1,
      })
      .eq('id', existingProfile.id);
  } else {
    const { error: insErr } = await supabase.from('tutor_profiles').insert({
      user_id: application.user_id,
      bio: application.bio,
      hourly_rate: application.hourly_rate,
      hall: application.hall,
      courses_json: application.courses_json,
      weekly_availability_json: application.weekly_availability_json,
      default_weekly_availability_json: application.weekly_availability_json,
      photo_data: application.photo_data || null,
      avg_rating: 0,
      review_count: 0,
      is_active: 1,
      last_reset_at: nowIso,
    });
    if (insErr) throw new ServiceError(insErr.message);
  }

  return { message: 'Application approved and tutor profile activated.' };
}

export async function searchAdminUsers(query: string): Promise<{ users: AdminUserSearchItem[] }> {
  await requireAdminUser();
  const supabase = getSupabase();
  const cleanQ = String(query || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.@_ -]/g, '');

  let rows: any[] | null = null;
  if (cleanQ) {
    const { data, error } = await supabase
      .from('users')
      .select('id, username, full_name, email, role, department, level, hall, room_number')
      .or(`username.ilike.%${cleanQ}%,email.ilike.%${cleanQ}%,full_name.ilike.%${cleanQ}%`)
      .order('full_name', { ascending: true })
      .limit(15);
    if (error) throw new ServiceError(error.message);
    rows = data;
  } else {
    const { data, error } = await supabase
      .from('users')
      .select('id, username, full_name, email, role, department, level, hall, room_number')
      .order('created_at', { ascending: false })
      .limit(15);
    if (error) throw new ServiceError(error.message);
    rows = data;
  }

  return {
    users: (rows || []).map((r) => ({
      id: r.id,
      username: r.username,
      fullName: r.full_name,
      email: r.email,
      role: r.role,
      department: r.department,
      level: Number(r.level),
      hall: r.hall,
      roomNumber: r.room_number,
    })),
  };
}

export async function adminSaveTutor(input: {
  mode: 'promote' | 'create';
  existingUserId: number | null;
  username: string;
  fullName: string;
  email: string;
  password: string;
  regNumber: string;
  department: string;
  level: number;
  roomNumber: string;
  hall: string;
  bio: string;
  hourlyRate: number;
  courses: string[];
  weeklyAvailability: WeeklyAvailability;
}): Promise<{ message: string }> {
  await requireAdminUser();
  const cleanBio = String(input.bio || '').trim();
  const rate = Number(input.hourlyRate);
  const cleanHall = String(input.hall || '').trim();
  const cleanCourses = Array.isArray(input.courses)
    ? Array.from(
        new Set(
          input.courses
            .map((c: unknown) => String(c).replace(/\s+/g, '').toUpperCase())
            .filter((c) => /^[A-Z]{2,5}\d{3}$/.test(c))
        )
      )
    : [];

  if (cleanBio.length < 15) {
    throw new ServiceError('Tutor bio must be at least 15 characters.');
  }
  if (!Number.isInteger(rate) || rate < 500 || rate > MAX_HOURLY_RATE) {
    throw new ServiceError(`Hourly rate must be between ₦500 and ₦${MAX_HOURLY_RATE}.`);
  }
  if (!HALLS.includes(cleanHall as any)) {
    throw new ServiceError('Valid Hall of Residence is required.');
  }
  if (cleanCourses.length === 0) {
    throw new ServiceError('Specify at least one valid course code (e.g. GET220).');
  }

  const schedJson = JSON.stringify(sanitizeWeeklyAvailability(input.weeklyAvailability));
  const nowIso = new Date().toISOString();
  const supabase = getSupabase();

  if (input.mode === 'promote') {
    const targetId = Number(input.existingUserId);
    const { data: user } = await supabase
      .from('users')
      .select('id, full_name, role')
      .eq('id', targetId)
      .maybeSingle();

    if (!user) {
      throw new ServiceError('Selected student account was not found.', 404);
    }

    await supabase
      .from('users')
      .update({
        role: user.role === 'admin' ? 'admin' : 'tutor',
        is_verified: 1,
      })
      .eq('id', targetId);

    const { data: existingProfile } = await supabase
      .from('tutor_profiles')
      .select('id')
      .eq('user_id', targetId)
      .maybeSingle();

    if (existingProfile) {
      const { error } = await supabase
        .from('tutor_profiles')
        .update({
          bio: cleanBio,
          hourly_rate: rate,
          hall: cleanHall,
          courses_json: JSON.stringify(cleanCourses),
          weekly_availability_json: schedJson,
          default_weekly_availability_json: schedJson,
          is_active: 1,
        })
        .eq('id', existingProfile.id);
      if (error) throw new ServiceError(error.message);
    } else {
      const { error } = await supabase.from('tutor_profiles').insert({
        user_id: targetId,
        bio: cleanBio,
        hourly_rate: rate,
        hall: cleanHall,
        courses_json: JSON.stringify(cleanCourses),
        weekly_availability_json: schedJson,
        default_weekly_availability_json: schedJson,
        avg_rating: 0,
        review_count: 0,
        is_active: 1,
        last_reset_at: nowIso,
      });
      if (error) throw new ServiceError(error.message);
    }

    return { message: `${user.full_name} promoted to verified campus tutor.` };
  }

  const cleanUsername = String(input.username || '').trim().toLowerCase();
  const cleanName = String(input.fullName || '').trim();
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const cleanReg = String(input.regNumber || '23CU000000').trim().toUpperCase();
  const cleanDept = String(input.department || '').trim();
  const cleanLevel = Number(input.level || 300);
  const cleanRoom = String(input.roomNumber || 'A101').trim().toUpperCase();

  if (!cleanUsername || !cleanName || !cleanEmail.endsWith(ALLOWED_EMAIL_DOMAIN)) {
    throw new ServiceError(`Valid username, full name, and ${ALLOWED_EMAIL_DOMAIN} email required.`);
  }
  if (!DEPARTMENTS.includes(cleanDept as any) || !LEVELS.includes(cleanLevel as any)) {
    throw new ServiceError('Valid department and level required.');
  }
  if (!input.password || String(input.password).length < 8) {
    throw new ServiceError('Initial tutor password must be at least 8 characters.');
  }

  const [{ data: dupEmail }, { data: dupUsername }] = await Promise.all([
    supabase.from('users').select('id').eq('email', cleanEmail).maybeSingle(),
    supabase.from('users').select('id').eq('username', cleanUsername).maybeSingle(),
  ]);

  if (dupEmail || dupUsername) {
    throw new ServiceError(
      'Email or username already exists. Use Promote Existing Student instead.',
      409
    );
  }

  const hash = await hashPassword(String(input.password));
  const { data: createdUser, error: userErr } = await supabase
    .from('users')
    .insert({
      username: cleanUsername,
      full_name: cleanName,
      email: cleanEmail,
      password_hash: hash,
      role: 'tutor',
      reg_number: cleanReg,
      department: cleanDept,
      level: cleanLevel,
      hall: cleanHall,
      room_number: cleanRoom,
      is_verified: 1,
    })
    .select('id')
    .single();

  if (userErr || !createdUser) {
    throw new ServiceError(userErr?.message || 'Failed to create tutor user.');
  }

  const { error: profErr } = await supabase.from('tutor_profiles').insert({
    user_id: createdUser.id,
    bio: cleanBio,
    hourly_rate: rate,
    hall: cleanHall,
    courses_json: JSON.stringify(cleanCourses),
    weekly_availability_json: schedJson,
    default_weekly_availability_json: schedJson,
    avg_rating: 0,
    review_count: 0,
    is_active: 1,
    last_reset_at: nowIso,
  });

  if (profErr) throw new ServiceError(profErr.message);

  return { message: `Tutor account created and activated for ${cleanName}.` };
}

export async function adminSetTutorPassword(
  targetUserId: number,
  password: string
): Promise<{ message: string }> {
  await requireAdminUser(true);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    throw new ServiceError('Invalid user ID.');
  }
  if (!password || password.length < 8) {
    throw new ServiceError('Password must be at least 8 characters.');
  }

  const supabase = getSupabase();
  const { data: user } = await supabase
    .from('users')
    .select('id, full_name, email')
    .eq('id', targetUserId)
    .maybeSingle();

  if (!user) {
    throw new ServiceError('Tutor account not found.', 404);
  }

  const hash = await hashPassword(password);
  const { data: updated, error } = await supabase
    .from('users')
    .update({ password_hash: hash, is_verified: 1 })
    .eq('id', targetUserId)
    .select('id, password_hash')
    .maybeSingle();

  if (error) throw new ServiceError(error.message);
  if (!updated || updated.password_hash !== hash) {
    throw new ServiceError('Failed to save password update to database.');
  }
  return { message: `Login password updated for ${user.full_name} (${user.email}).` };
}

export async function adminRemoveTutor(targetUserId: number): Promise<{ message: string }> {
  await requireAdminUser(true);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    throw new ServiceError('Invalid tutor user ID.');
  }

  const supabase = getSupabase();
  const { data: user } = await supabase
    .from('users')
    .select('id, full_name, role')
    .eq('id', targetUserId)
    .maybeSingle();

  const { data: tutor } = await supabase
    .from('tutor_profiles')
    .select('id')
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (!user || !tutor) {
    throw new ServiceError('Tutor profile not found.', 404);
  }

  const { error: delErr } = await supabase
    .from('tutor_profiles')
    .delete()
    .eq('user_id', targetUserId);
  if (delErr) throw new ServiceError(delErr.message);

  await supabase.from('tutor_applications').delete().eq('user_id', targetUserId);
  if (user.role !== 'admin') {
    await supabase.from('users').update({ role: 'student' }).eq('id', targetUserId);
  }

  return { message: `${user.full_name} has been removed from campus tutors.` };
}

export async function fetchManagedAdmins(): Promise<{ admins: AdminManagedAdmin[] }> {
  await requireAdminUser(true);
  const supabase = getSupabase();
  const { data: rows, error } = await supabase
    .from('users')
    .select('id, username, full_name, email, admin_tier, created_at')
    .eq('role', 'admin')
    .order('created_at', { ascending: true });

  if (error) throw new ServiceError(error.message);

  const sorted = [...(rows || [])].sort((a, b) => {
    const rank = (t: string | null) => (t === 'main' ? 0 : 1);
    const d = rank(a.admin_tier) - rank(b.admin_tier);
    if (d !== 0) return d;
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });

  return {
    admins: sorted.map((r) => ({
      id: r.id,
      username: r.username,
      fullName: r.full_name,
      email: r.email,
      adminTier: r.admin_tier === 'main' ? 'main' : 'sub',
      createdAt: r.created_at,
    })),
  };
}

export async function adminAddSubAdmin(input: {
  fullName?: string;
  email: string;
  password: string;
}): Promise<{ message: string }> {
  await requireAdminUser(true);
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const password = String(input.password || '');
  const suppliedName = String(input.fullName || '').trim();

  if (!cleanEmail.endsWith(ALLOWED_EMAIL_DOMAIN)) {
    throw new ServiceError(`Admin email must end with ${ALLOWED_EMAIL_DOMAIN}.`);
  }
  if (password.length < 8) {
    throw new ServiceError('Admin password must be at least 8 characters.');
  }

  const supabase = getSupabase();
  const existingMatches = await findUsersByIdentifier(cleanEmail);
  const existing =
    existingMatches.find((u) => String(u.email || '').trim().toLowerCase() === cleanEmail) || null;

  if (existing && existing.role === 'admin' && existing.admin_tier === 'main') {
    throw new ServiceError('Cannot overwrite the Main Administrator from this form.');
  }

  const hash = await hashPassword(password);
  const derivedUsername =
    cleanEmail.split('@')[0].replace(/[^a-z0-9._-]/g, '') || `admin.${randomInt(100, 999)}`;
  const cleanName =
    suppliedName || derivedUsername.replace(/[._-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  if (existing) {
    const updatePayload: Record<string, any> = {
      email: cleanEmail,
      role: 'admin',
      admin_tier: 'sub',
      password_hash: hash,
      is_verified: 1,
    };
    if (suppliedName) updatePayload.full_name = cleanName;
    const { data: updated, error } = await supabase
      .from('users')
      .update(updatePayload)
      .eq('id', existing.id)
      .select('id, password_hash')
      .maybeSingle();
    if (error) throw new ServiceError(error.message);
    if (!updated || updated.password_hash !== hash) {
      throw new ServiceError('Failed to save Sub-Admin password update to database.');
    }
    return {
      message: `${cleanEmail} granted Sub-Admin access (add tutors & approve transactions).`,
    };
  }

  const { data: collision } = await supabase
    .from('users')
    .select('id')
    .ilike('username', escapeLikePattern(derivedUsername))
    .limit(1);

  const finalUsername =
    collision && collision.length > 0 ? `${derivedUsername}.${randomInt(10, 99)}` : derivedUsername;
  const { error } = await supabase.from('users').insert({
    username: finalUsername,
    full_name: cleanName,
    email: cleanEmail,
    password_hash: hash,
    role: 'admin',
    admin_tier: 'sub',
    reg_number: 'SUB-ADMIN',
    department: 'Computer Science',
    level: 500,
    hall: 'Daniel',
    room_number: 'HQ',
    is_verified: 1,
  });

  if (error) throw new ServiceError(error.message);
  return { message: `Sub-Admin ${cleanName} (${cleanEmail}) added.` };
}

export async function adminRemoveSubAdmin(targetUserId: number): Promise<{ message: string }> {
  const adminUser = await requireAdminUser(true);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    throw new ServiceError('Invalid admin user ID.');
  }
  if (targetUserId === adminUser.id) {
    throw new ServiceError('You cannot remove your own Main Administrator account.');
  }

  const supabase = getSupabase();
  const { data: target } = await supabase
    .from('users')
    .select('id, full_name, role, admin_tier')
    .eq('id', targetUserId)
    .maybeSingle();

  if (!target || target.role !== 'admin') {
    throw new ServiceError('Administrator account not found.', 404);
  }
  if (target.admin_tier === 'main') {
    throw new ServiceError('Cannot remove the Main Administrator account.', 403);
  }

  const { error } = await supabase
    .from('users')
    .delete()
    .eq('id', targetUserId)
    .eq('role', 'admin')
    .eq('admin_tier', 'sub');

  if (error) throw new ServiceError(error.message);
  return { message: `${target.full_name} has been removed from administrators.` };
}

export async function adminChangeOwnPassword(input: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ message: string }> {
  const adminUser = await requireAdminUser();
  const currentPassword = String(input.currentPassword || '');
  const newPassword = String(input.newPassword || '');

  if (newPassword.length < 8) {
    throw new ServiceError('New admin password must be at least 8 characters.');
  }
  if (!isUsableStoredPassword(adminUser.password_hash)) {
    throw new ServiceError('Admin user record does not have an active password set.', 404);
  }

  const check = await verifyStoredPassword(currentPassword, adminUser.password_hash);
  if (!check.valid) {
    throw new ServiceError('Current admin password is incorrect.', 401);
  }

  const newHash = await hashPassword(newPassword);
  const supabase = getSupabase();
  const { data: updated, error } = await supabase
    .from('users')
    .update({ password_hash: newHash, is_verified: 1 })
    .eq('id', adminUser.id)
    .select('id, password_hash')
    .maybeSingle();

  if (error) throw new ServiceError(error.message);
  if (!updated || updated.password_hash !== newHash) {
    throw new ServiceError('Failed to update admin password in database.');
  }
  return { message: 'Admin password updated successfully.' };
}

export async function adminManualVerifyTransaction(txnId: number): Promise<{ message: string }> {
  const adminUser = await requireAdminUser();
  const supabase = getSupabase();

  const { data: txn } = await supabase
    .from('transactions')
    .select('*')
    .eq('id', txnId)
    .maybeSingle();

  if (!txn) {
    throw new ServiceError('Transaction not found.', 404);
  }
  if (txn.status === 'success') {
    return { message: 'Transaction already approved.' };
  }

  const nowIso = new Date().toISOString();
  const { error: txnErr } = await supabase
    .from('transactions')
    .update({
      status: 'success',
      paid_amount: txn.expected_amount,
      verified_at: nowIso,
      webhook_payload_json: JSON.stringify({
        event: 'admin.bank_transfer_approved',
        approved_by: adminUser.email,
        approved_at: nowIso,
      }),
    })
    .eq('id', txnId);

  if (txnErr) throw new ServiceError(txnErr.message);

  if (txn.appointment_id) {
    const { error: apptErr } = await supabase
      .from('appointments')
      .update({
        status: 'confirmed',
        payment_deadline: null,
        updated_at: nowIso,
      })
      .eq('id', txn.appointment_id);
    if (apptErr) throw new ServiceError(apptErr.message);
  }

  return { message: 'Access Bank transfer verified and appointment confirmed.' };
}

export async function adminAddCourse(input: {
  level: number;
  scope: 'General' | 'College';
  college: string;
  department: string;
  courseCode: string;
  courseTitle: string;
}): Promise<{ id: number; message: string }> {
  await requireAdminUser();
  const cleanCode = String(input.courseCode || '').replace(/\s+/g, '').toUpperCase();
  const cleanTitle = String(input.courseTitle || '').trim();
  const cleanLevel = Number(input.level);

  const isGeneral =
    input.scope === 'General' ||
    String(input.college || '').trim() === 'General' ||
    String(input.department || '').trim() === 'General';

  let cleanCollege = 'General';
  let cleanDept = 'General';

  if (!isGeneral) {
    cleanCollege = String(input.college || '').trim();
    cleanDept = String(input.department || '').trim();
    const collegeEntry = COLLEGES_AND_DEPARTMENTS.find((c) => c.college === cleanCollege);
    if (!collegeEntry) {
      throw new ServiceError('Please select General or a valid Covenant University College.');
    }
    if (!(collegeEntry.departments as readonly string[]).includes(cleanDept)) {
      throw new ServiceError(`Select a valid department under ${cleanCollege}.`);
    }
  }

  if (!/^[A-Z]{2,5}\d{3}$/.test(cleanCode) || !cleanTitle || !LEVELS.includes(cleanLevel as any)) {
    throw new ServiceError(
      'Valid level, course code (e.g. GET220, GST111), and course name are required.'
    );
  }

  const supabase = getSupabase();
  const { data: dup } = await supabase
    .from('department_courses')
    .select('id')
    .eq('department', cleanDept)
    .eq('course_code', cleanCode)
    .maybeSingle();

  if (dup) {
    throw new ServiceError(`${cleanCode} already exists in ${cleanDept}.`, 409);
  }

  const { data: inserted, error } = await supabase
    .from('department_courses')
    .insert({
      college: cleanCollege,
      department: cleanDept,
      course_code: cleanCode,
      course_title: cleanTitle,
      level: cleanLevel,
    })
    .select('id')
    .single();

  if (error || !inserted) {
    throw new ServiceError(error?.message || `${cleanCode} already exists in ${cleanDept}.`, 409);
  }

  return {
    id: inserted.id,
    message: `${cleanCode} (${cleanTitle}) added to ${
      cleanDept === 'General' ? 'General' : `${cleanCollege} · ${cleanDept}`
    } (${cleanLevel}L).`,
  };
}

export async function adminDeleteCourse(courseId: number): Promise<{ message: string }> {
  await requireAdminUser();
  if (!Number.isInteger(courseId) || courseId <= 0) {
    throw new ServiceError('Invalid course ID.');
  }

  const supabase = getSupabase();
  const { data: existing } = await supabase
    .from('department_courses')
    .select('id, course_code')
    .eq('id', courseId)
    .maybeSingle();

  if (!existing) {
    throw new ServiceError('Course not found.', 404);
  }

  const { error } = await supabase.from('department_courses').delete().eq('id', courseId);
  if (error) throw new ServiceError(error.message);

  return { message: `${existing.course_code} removed from catalog.` };
}

export async function adminRunSaturdayReset(): Promise<{ message: string }> {
  await requireAdminUser(true);
  const supabase = getSupabase();
  const now = new Date();
  const todayPrefix = now.toISOString().slice(0, 10);

  const { data: tutors, error } = await supabase
    .from('tutor_profiles')
    .select('id, default_weekly_availability_json');

  if (error) throw new ServiceError(error.message);

  let count = 0;
  for (const t of tutors || []) {
    await supabase
      .from('tutor_profiles')
      .update({
        weekly_availability_json: t.default_weekly_availability_json,
        last_reset_at: now.toISOString(),
      })
      .eq('id', t.id);
    count += 1;
  }

  await supabase.from('availability_overrides').delete().lt('override_date', todayPrefix);

  return { message: `Weekly schedule reset completed for ${count} active tutors.` };
}
