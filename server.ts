import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import bcrypt from 'bcryptjs';
import { createServer as createViteServer } from 'vite';
import {
  ALLOWED_EMAIL_DOMAIN,
  BANK_TRANSFER_DETAILS,
  COLLEGES_AND_DEPARTMENTS,
  DEPARTMENTS,
  HALLS,
  HOURLY_SLOTS,
  LEVELS,
  MAX_HOURLY_RATE,
  PAYMENT_WINDOW_MINUTES,
  VENUES,
  type WeeklyAvailability,
} from './src/shared/constants.ts';
import {
  cleanupExpiredOldAppointments,
  db,
  expireStalePayments,
  getAvailableSlotsForTutor,
  initDatabase,
  recalculateTutorRating,
  runSaturdayWeeklyReset,
} from './src/server/db.ts';
import {
  requireAuth,
  requireMainAdmin,
  requireRole,
  signJwt,
  signPaystackWebhook,
  verifyPaystackSignature,
  type AuthedRequest,
} from './src/server/auth.ts';

initDatabase();

// Run maintenance checks on startup and hourly
cleanupExpiredOldAppointments();
expireStalePayments();
runSaturdayWeeklyReset(false);
setInterval(() => {
  try {
    cleanupExpiredOldAppointments();
    expireStalePayments();
    runSaturdayWeeklyReset(false);
  } catch (err) {
    console.error('Background maintenance check failed:', err);
  }
}, 60 * 60 * 1000);

const app = express();
const PORT = 3000;

// Capture rawBody for cryptographic HMAC-SHA512 webhook verification
app.use(
  express.json({
    limit: '2mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
    },
  })
);

function formatUserRow(row: any) {
  const tutorProfile = db
    .prepare('SELECT id FROM tutor_profiles WHERE user_id = ?')
    .get(row.id) as { id: number } | undefined;

  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    adminTier: row.role === 'admin' ? row.admin_tier || 'sub' : null,
    regNumber: row.reg_number,
    department: row.department,
    level: row.level,
    hall: row.hall,
    roomNumber: row.room_number,
    isVerified: Boolean(row.is_verified),
    hasTutorProfile: Boolean(tutorProfile),
    tutorProfileId: tutorProfile ? tutorProfile.id : null,
  };
}

function validatePhotoData(photoData: unknown): string | null {
  if (photoData === null || photoData === undefined || photoData === '') return null;
  if (typeof photoData !== 'string') {
    throw new Error('Invalid photo payload.');
  }
  const match = photoData.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('Photo must be a valid PNG, JPG, or WebP image.');
  }
  const byteLength = Buffer.byteLength(match[2], 'base64');
  if (byteLength > 1024 * 1024) {
    throw new Error('Profile photo must be 1MB or smaller.');
  }
  return photoData;
}

function sanitizeWeeklyAvailability(input: unknown): WeeklyAvailability {
  const validSlots = new Set<string>(HOURLY_SLOTS);
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const result: WeeklyAvailability = {};
  const obj = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  for (const d of days) {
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

function generateVirtualAccountNumber(): string {
  return `9910${crypto.randomInt(100000, 999999)}`;
}

function processPaystackWebhook(rawBody: string, signature: string | undefined) {
  const signatureValid = verifyPaystackSignature(rawBody, signature);
  if (!signatureValid) {
    return { ok: false, status: 401, error: 'Invalid Paystack webhook signature.' };
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { ok: false, status: 400, error: 'Malformed webhook JSON.' };
  }

  if (payload.event !== 'charge.success') {
    return { ok: true, status: 200, message: 'Event ignored.' };
  }

  const reference = String(payload.data?.reference || '');
  const amountNaira = Number(payload.data?.amount_naira ?? Math.round(Number(payload.data?.amount || 0) / 100));

  const txn = db
    .prepare('SELECT * FROM transactions WHERE reference = ?')
    .get(reference) as any;

  if (!txn) {
    return { ok: false, status: 404, error: 'Transaction reference not found.' };
  }
  if (txn.status === 'success') {
    return { ok: true, status: 200, message: 'Already verified.', appointmentId: txn.appointment_id };
  }
  if (amountNaira < txn.expected_amount) {
    db.prepare(
      `UPDATE transactions SET paid_amount = ?, webhook_payload_json = ?, webhook_signature_valid = 1, status = 'failed' WHERE id = ?`
    ).run(amountNaira, rawBody, txn.id);
    return { ok: false, status: 400, error: 'Transfer amount is less than expected session cost.' };
  }

  const nowIso = new Date().toISOString();
  const settleTx = db.transaction(() => {
    db.prepare(
      `UPDATE transactions
       SET paid_amount = ?, status = 'success', webhook_payload_json = ?, webhook_signature_valid = 1, verified_at = ?
       WHERE id = ?`
    ).run(amountNaira, rawBody, nowIso, txn.id);

    db.prepare(
      `UPDATE appointments SET status = 'confirmed', updated_at = datetime('now') WHERE id = ?`
    ).run(txn.appointment_id);
  });
  settleTx();

  return {
    ok: true,
    status: 200,
    message: 'Payment detected and appointment confirmed automatically.',
    appointmentId: txn.appointment_id,
    reference,
    amountNaira,
  };
}

// ==========================================
// AUTHENTICATION & @stu.cu.edu.ng OTP ROUTES
// ==========================================

app.get('/api/auth/bootstrap-status', (_req, res) => {
  const adminRow = db.prepare(`SELECT id, email FROM users WHERE role = 'admin' LIMIT 1`).get() as
    | { id: number; email: string }
    | undefined;
  res.json({
    adminClaimed: Boolean(adminRow),
    envPasscodeConfigured: Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0),
  });
});

app.post('/api/auth/claim-admin', async (req, res) => {
  try {
    const { email, fullName, password, passcode } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(fullName || 'Campus Administrator').trim();

    if (!cleanEmail.endsWith(ALLOWED_EMAIL_DOMAIN)) {
      res.status(400).json({ error: `Admin email must end with ${ALLOWED_EMAIL_DOMAIN}.` });
      return;
    }

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const existingAdmin = db.prepare(`SELECT * FROM users WHERE role = 'admin' LIMIT 1`).get() as any;

    if (envPasscode) {
      // Server env passcode mode
      const provided = String(passcode || '');
      const a = Buffer.from(envPasscode, 'utf8');
      const b = Buffer.from(provided, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(403).json({ error: 'Invalid server admin passcode.' });
        return;
      }
      if (!password || String(password).length < 8) {
        res.status(400).json({ error: 'Admin password must be at least 8 characters.' });
        return;
      }
      const hash = await bcrypt.hash(String(password), 10);
      const userByEmail = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as any;
      const hasMainAlready = Boolean(
        db.prepare(`SELECT id FROM users WHERE role = 'admin' AND admin_tier = 'main' LIMIT 1`).get()
      );
      const targetTier =
        cleanEmail === 'rogwanighie.2402036@stu.cu.edu.ng' || !hasMainAlready
          ? 'main'
          : userByEmail?.admin_tier || 'sub';
      let userId: number;
      if (userByEmail) {
        db.prepare(
          `UPDATE users SET role = 'admin', admin_tier = ?, password_hash = ?, is_verified = 1 WHERE id = ?`
        ).run(targetTier, hash, userByEmail.id);
        userId = userByEmail.id;
      } else {
        const username = cleanEmail.split('@')[0].replace(/[^a-z0-9._-]/g, '');
        const ins = db
          .prepare(
            `INSERT INTO users (username, full_name, email, password_hash, role, admin_tier, reg_number, department, level, hall, room_number, is_verified)
             VALUES (?, ?, ?, ?, 'admin', ?, 'ADMIN-001', 'Computer Science', 500, 'Daniel', 'HQ', 1)`
          )
          .run(username, cleanName, cleanEmail, hash, targetTier);
        userId = Number(ins.lastInsertRowid);
      }
      const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
      const token = signJwt({
        userId,
        email: cleanEmail,
        role: 'admin',
        adminTier: userRow.admin_tier || targetTier,
      });
      res.json({ token, user: formatUserRow(userRow) });
      return;
    }

    // First-run atomic admin claim when ADMIN_PASSCODE env is unset
    if (existingAdmin) {
      res.status(403).json({
        error: 'Campus Admin account is already claimed. Sign in with your admin email and password.',
      });
      return;
    }

    if (!password || String(password).length < 8) {
      res.status(400).json({ error: 'Admin password must be at least 8 characters.' });
      return;
    }

    const hash = await bcrypt.hash(String(password), 10);
    const username = cleanEmail.split('@')[0].replace(/[^a-z0-9._-]/g, '') || 'campus.admin';
    const existingUser = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as any;

    let adminId: number;
    if (existingUser) {
      db.prepare(
        `UPDATE users SET role = 'admin', admin_tier = 'main', password_hash = ?, is_verified = 1 WHERE id = ?`
      ).run(hash, existingUser.id);
      adminId = existingUser.id;
    } else {
      const ins = db
        .prepare(
          `INSERT INTO users (username, full_name, email, password_hash, role, admin_tier, reg_number, department, level, hall, room_number, is_verified)
           VALUES (?, ?, ?, ?, 'admin', 'main', 'ADMIN-001', 'Computer Science', 500, 'Daniel', 'HQ', 1)`
        )
        .run(username, cleanName, cleanEmail, hash);
      adminId = Number(ins.lastInsertRowid);
    }

    const adminUser = db.prepare('SELECT * FROM users WHERE id = ?').get(adminId) as any;
    const token = signJwt({ userId: adminId, email: cleanEmail, role: 'admin', adminTier: 'main' });
    res.status(201).json({ token, user: formatUserRow(adminUser) });
  } catch (err: any) {
    console.error('Admin claim error:', err);
    res.status(500).json({ error: 'Failed to initialize admin account.' });
  }
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const {
      username,
      fullName,
      email,
      password,
      regNumber,
      department,
      level,
      hall,
      roomNumber,
    } = req.body || {};

    const cleanUsername = String(username || '').trim().toLowerCase();
    const cleanName = String(fullName || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanReg = String(regNumber || '').trim().toUpperCase();
    const cleanDept = String(department || '').trim();
    const cleanLevel = Number(level);
    const cleanHall = String(hall || '').trim();
    const cleanRoom = String(roomNumber || '').trim().toUpperCase();

    if (!cleanUsername || cleanUsername.length < 3 || !/^[a-z0-9._-]+$/.test(cleanUsername)) {
      res.status(400).json({ error: 'Username must be at least 3 characters (letters, numbers, ., _, -).' });
      return;
    }
    if (!cleanName || cleanName.length < 2) {
      res.status(400).json({ error: 'Full name is required.' });
      return;
    }
    if (!cleanEmail.endsWith(ALLOWED_EMAIL_DOMAIN)) {
      res.status(400).json({ error: `Only official ${ALLOWED_EMAIL_DOMAIN} student emails are permitted.` });
      return;
    }
    if (!password || String(password).length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }
    if (!cleanReg) {
      res.status(400).json({ error: 'Matric/Registration number is required.' });
      return;
    }
    if (!DEPARTMENTS.includes(cleanDept as any)) {
      res.status(400).json({ error: 'Please select a valid department.' });
      return;
    }
    if (!LEVELS.includes(cleanLevel as any)) {
      res.status(400).json({ error: 'Level must be 100, 200, 300, 400, or 500.' });
      return;
    }
    if (!HALLS.includes(cleanHall as any)) {
      res.status(400).json({ error: 'Please select a valid Hall of Residence.' });
      return;
    }
    if (!cleanRoom) {
      res.status(400).json({ error: 'Room number is required.' });
      return;
    }

    const existing = db
      .prepare('SELECT id, is_verified FROM users WHERE email = ? OR username = ?')
      .get(cleanEmail, cleanUsername) as { id: number; is_verified: number } | undefined;

    if (existing && existing.is_verified) {
      res.status(409).json({ error: 'An account with this username or @stu.cu.edu.ng email already exists.' });
      return;
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const otpCode = String(crypto.randomInt(100000, 999999));
    const otpHash = await bcrypt.hash(otpCode, 8);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    const tx = db.transaction(() => {
      if (existing && !existing.is_verified) {
        db.prepare(
          `UPDATE users SET username = ?, full_name = ?, password_hash = ?, reg_number = ?, department = ?, level = ?, hall = ?, room_number = ?
           WHERE id = ?`
        ).run(
          cleanUsername,
          cleanName,
          passwordHash,
          cleanReg,
          cleanDept,
          cleanLevel,
          cleanHall,
          cleanRoom,
          existing.id
        );
      } else {
        db.prepare(
          `INSERT INTO users (username, full_name, email, password_hash, role, reg_number, department, level, hall, room_number, is_verified)
           VALUES (?, ?, ?, ?, 'student', ?, ?, ?, ?, ?, 0)`
        ).run(
          cleanUsername,
          cleanName,
          cleanEmail,
          passwordHash,
          cleanReg,
          cleanDept,
          cleanLevel,
          cleanHall,
          cleanRoom
        );
      }

      db.prepare(`UPDATE otp_verifications SET consumed = 1 WHERE email = ?`).run(cleanEmail);
      db.prepare(`INSERT INTO otp_verifications (email, otp_hash, expires_at) VALUES (?, ?, ?)`).run(
        cleanEmail,
        otpHash,
        expiresAt
      );
    });
    tx();

    res.status(201).json({
      message: `6-digit verification OTP sent to ${cleanEmail}.`,
      email: cleanEmail,
      // Sandbox preview OTP helper when outbound SMTP is not configured
      devOtpPreview: otpCode,
    });
  } catch (err: any) {
    console.error('Register error:', err);
    res.status(500).json({ error: err.message || 'Failed to register student account.' });
  }
});

app.post('/api/auth/resend-otp', async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!cleanEmail.endsWith(ALLOWED_EMAIL_DOMAIN)) {
      res.status(400).json({ error: `Valid ${ALLOWED_EMAIL_DOMAIN} email required.` });
      return;
    }
    const user = db.prepare('SELECT id, is_verified FROM users WHERE email = ?').get(cleanEmail) as
      | { id: number; is_verified: number }
      | undefined;
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (user.is_verified) {
      res.status(400).json({ error: 'This email is already verified. You can sign in.' });
      return;
    }
    const otpCode = String(crypto.randomInt(100000, 999999));
    const otpHash = await bcrypt.hash(otpCode, 8);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    db.prepare(`UPDATE otp_verifications SET consumed = 1 WHERE email = ?`).run(cleanEmail);
    db.prepare(`INSERT INTO otp_verifications (email, otp_hash, expires_at) VALUES (?, ?, ?)`).run(
      cleanEmail,
      otpHash,
      expiresAt
    );

    res.json({
      message: `Fresh 6-digit OTP issued for ${cleanEmail}.`,
      devOtpPreview: otpCode,
    });
  } catch (err) {
    console.error('Resend OTP error:', err);
    res.status(500).json({ error: 'Failed to resend verification code.' });
  }
});

app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const otp = String(req.body?.otp || '').trim();

    if (!cleanEmail || !otp) {
      res.status(400).json({ error: 'Email and 6-digit OTP are required.' });
      return;
    }

    const record = db
      .prepare(
        `SELECT * FROM otp_verifications WHERE email = ? AND consumed = 0 ORDER BY id DESC LIMIT 1`
      )
      .get(cleanEmail) as any;

    if (!record) {
      res.status(400).json({ error: 'No active OTP found. Request a new code.' });
      return;
    }
    if (new Date(record.expires_at).getTime() < Date.now()) {
      res.status(400).json({ error: 'OTP has expired. Request a fresh code.' });
      return;
    }
    const match = await bcrypt.compare(otp, record.otp_hash);
    if (!match) {
      res.status(400).json({ error: 'Incorrect 6-digit OTP code.' });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare('UPDATE otp_verifications SET consumed = 1 WHERE id = ?').run(record.id);
      db.prepare('UPDATE users SET is_verified = 1 WHERE email = ?').run(cleanEmail);
    });
    tx();

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as any;
    const token = signJwt({ userId: user.id, email: user.email, role: user.role });
    res.json({ token, user: formatUserRow(user) });
  } catch (err) {
    console.error('Verify OTP error:', err);
    res.status(500).json({ error: 'Failed to verify OTP.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const loginAs = req.body?.loginAs === 'tutor' ? 'tutor' : 'student';

    if (!identifier || !password) {
      res.status(400).json({ error: 'Email/username and password are required.' });
      return;
    }

    const user = db
      .prepare('SELECT * FROM users WHERE email = ? OR username = ?')
      .get(identifier, identifier) as any;

    if (!user) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }
    if (!user.password_hash) {
      res.status(401).json({
        error:
          'This seeded tutor account has no password set yet. The main admin can set a login password for this tutor inside /admin.',
      });
      return;
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    if (!user.is_verified) {
      res.status(403).json({
        error: 'Email verification required before sign in.',
        needsVerification: true,
        email: user.email,
      });
      return;
    }

    const formatted = formatUserRow(user);
    if (loginAs === 'tutor' && !formatted.hasTutorProfile) {
      res.status(403).json({
        error:
          'This account is not an approved tutor yet. Sign in as a Student first and apply via Become a Tutor.',
      });
      return;
    }

    const token = signJwt({
      userId: user.id,
      email: user.email,
      role: user.role,
      adminTier: user.role === 'admin' ? user.admin_tier || 'sub' : undefined,
    });
    res.json({ token, user: formatted });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Failed to sign in.' });
  }
});

app.post('/api/auth/verify-student-credentials', async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!identifier || !password) {
      res.status(400).json({ error: 'Student email/username and password are required.' });
      return;
    }

    const user = db
      .prepare('SELECT * FROM users WHERE email = ? OR username = ?')
      .get(identifier, identifier) as any;

    if (!user || !user.password_hash) {
      res.status(401).json({ error: 'No matching student account found with those credentials.' });
      return;
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Incorrect student password.' });
      return;
    }

    if (!user.is_verified) {
      res.status(403).json({
        error: 'Please verify your @stu.cu.edu.ng OTP before applying to become a tutor.',
      });
      return;
    }

    const formatted = formatUserRow(user);
    const token = signJwt({
      userId: user.id,
      email: user.email,
      role: user.role,
      adminTier: user.role === 'admin' ? user.admin_tier || 'sub' : undefined,
    });
    res.json({
      verified: true,
      token,
      user: formatted,
    });
  } catch (err) {
    console.error('Verify student credentials error:', err);
    res.status(500).json({ error: 'Failed to confirm student credentials.' });
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.auth!.userId);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json({ user: formatUserRow(user) });
});

app.put('/api/auth/profile', requireAuth, (req: AuthedRequest, res) => {
  const { fullName, hall, roomNumber, level } = req.body || {};
  const cleanName = String(fullName || '').trim();
  const cleanHall = String(hall || '').trim();
  const cleanRoom = String(roomNumber || '').trim().toUpperCase();
  const cleanLevel = Number(level);

  if (!cleanName || !HALLS.includes(cleanHall as any) || !cleanRoom || !LEVELS.includes(cleanLevel as any)) {
    res.status(400).json({ error: 'Invalid profile details.' });
    return;
  }
  db.prepare(
    `UPDATE users SET full_name = ?, hall = ?, room_number = ?, level = ? WHERE id = ?`
  ).run(cleanName, cleanHall, cleanRoom, cleanLevel, req.auth!.userId);

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.auth!.userId);
  res.json({ user: formatUserRow(updated) });
});

// ==========================================
// PUBLIC DISCOVERY & COURSE ROUTES
// ==========================================

app.get('/api/courses', (req, res) => {
  const dept = typeof req.query.department === 'string' ? req.query.department.trim() : '';
  const rows = dept
    ? db
        .prepare(
          'SELECT id, college, department, course_code as courseCode, course_title as courseTitle, level FROM department_courses WHERE department = ? ORDER BY level ASC, college ASC, course_code ASC'
        )
        .all(dept)
    : db
        .prepare(
          'SELECT id, college, department, course_code as courseCode, course_title as courseTitle, level FROM department_courses ORDER BY level ASC, college ASC, department ASC, course_code ASC'
        )
        .all();
  res.json({ courses: rows });
});

app.get('/api/tutors', (req, res) => {
  cleanupExpiredOldAppointments();
  expireStalePayments();

  const department = typeof req.query.department === 'string' ? req.query.department.trim() : '';
  const levelParam = req.query.level ? Number(req.query.level) : null;
  const course = typeof req.query.course === 'string' ? req.query.course.trim().toUpperCase() : '';
  const hall = typeof req.query.hall === 'string' ? req.query.hall.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const maxRate = req.query.maxRate ? Number(req.query.maxRate) : MAX_HOURLY_RATE;
  const sort = typeof req.query.sort === 'string' ? req.query.sort : 'rating';
  const availableOn = typeof req.query.availableOn === 'string' ? req.query.availableOn.trim() : '';

  const rows = db
    .prepare(
      `SELECT tp.*, u.username, u.full_name, u.email, u.department, u.level
       FROM tutor_profiles tp
       JOIN users u ON tp.user_id = u.id
       WHERE tp.is_active = 1`
    )
    .all() as any[];

  let tutors = rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    username: r.username,
    fullName: r.full_name,
    email: r.email,
    department: r.department,
    level: r.level,
    hall: r.hall,
    bio: r.bio,
    hourlyRate: r.hourly_rate,
    courses: JSON.parse(r.courses_json) as string[],
    weeklyAvailability: JSON.parse(r.weekly_availability_json) as WeeklyAvailability,
    photoData: r.photo_data,
    avgRating: r.avg_rating,
    reviewCount: r.review_count,
    isActive: Boolean(r.is_active),
  }));

  if (department && department !== 'All') {
    tutors = tutors.filter((t) => t.department === department);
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
    tutors = tutors.filter((t) =>
      t.courses.some((c) => c.toUpperCase().includes(course))
    );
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
    tutors = tutors.filter((t) => getAvailableSlotsForTutor(t.id, availableOn).openSlots.length > 0);
  }

  tutors.sort((a, b) => {
    if (sort === 'rate_asc') return a.hourlyRate - b.hourlyRate;
    if (sort === 'rate_desc') return b.hourlyRate - a.hourlyRate;
    if (sort === 'reviews') return b.reviewCount - a.reviewCount;
    return b.avgRating - a.avgRating || b.reviewCount - a.reviewCount;
  });

  res.json({ tutors });
});

app.get('/api/tutors/:id', (req, res) => {
  const tutorId = Number(req.params.id);
  if (!Number.isInteger(tutorId) || tutorId <= 0) {
    res.status(400).json({ error: 'Invalid tutor ID.' });
    return;
  }
  const r = db
    .prepare(
      `SELECT tp.*, u.username, u.full_name, u.email, u.department, u.level
       FROM tutor_profiles tp
       JOIN users u ON tp.user_id = u.id
       WHERE tp.id = ?`
    )
    .get(tutorId) as any;

  if (!r) {
    res.status(404).json({ error: 'Tutor not found.' });
    return;
  }

  const reviews = db
    .prepare(
      `SELECT rv.id, rv.appointment_id as appointmentId, rv.rating, rv.comment, rv.created_at as createdAt,
              u.full_name as studentName, u.hall as studentHall,
              COALESCE(NULLIF(rv.course_code, ''), a.course_code, 'COURSE') as courseCode
       FROM reviews rv
       JOIN users u ON rv.student_id = u.id
       LEFT JOIN appointments a ON rv.appointment_id = a.id
       WHERE rv.tutor_id = ?
       ORDER BY rv.created_at DESC`
    )
    .all(tutorId);

  res.json({
    tutor: {
      id: r.id,
      userId: r.user_id,
      username: r.username,
      fullName: r.full_name,
      email: r.email,
      department: r.department,
      level: r.level,
      hall: r.hall,
      bio: r.bio,
      hourlyRate: r.hourly_rate,
      courses: JSON.parse(r.courses_json),
      weeklyAvailability: JSON.parse(r.weekly_availability_json),
      photoData: r.photo_data,
      avgRating: r.avg_rating,
      reviewCount: r.review_count,
      isActive: Boolean(r.is_active),
    },
    reviews,
  });
});

app.get('/api/tutors/:id/slots', (req, res) => {
  const tutorId = Number(req.params.id);
  const dateStr = typeof req.query.date === 'string' ? req.query.date.trim() : '';
  if (!Number.isInteger(tutorId) || tutorId <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    res.status(400).json({ error: 'Valid tutor ID and YYYY-MM-DD date required.' });
    return;
  }
  const result = getAvailableSlotsForTutor(tutorId, dateStr);
  res.json(result);
});

// ==========================================
// STUDENT BOOKINGS, PAYMENTS & REVIEWS
// ==========================================

app.post('/api/appointments', requireAuth, (req: AuthedRequest, res) => {
  try {
    const { tutorId, courseCode, venue, customVenueDetail, sessionDate, timeSlots, notes } = req.body || {};
    const tId = Number(tutorId);
    const cleanCourse = String(courseCode || '').trim().toUpperCase();
    const cleanVenue = String(venue || '').trim();
    const cleanDate = String(sessionDate || '').trim();
    const cleanCustomVenue = customVenueDetail ? String(customVenueDetail).trim() : null;
    const cleanNotes = notes ? String(notes).trim().slice(0, 300) : null;

    if (!Number.isInteger(tId) || tId <= 0) {
      res.status(400).json({ error: 'Valid tutor is required.' });
      return;
    }
    if (!cleanCourse) {
      res.status(400).json({ error: 'Target course code is required.' });
      return;
    }
    if (!VENUES.includes(cleanVenue as any)) {
      res.status(400).json({ error: 'Please select a valid campus venue.' });
      return;
    }
    if (cleanVenue === 'Custom Room' && !cleanCustomVenue) {
      res.status(400).json({ error: 'Please specify the custom room location.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      res.status(400).json({ error: 'Valid session date (YYYY-MM-DD) is required.' });
      return;
    }
    if (!Array.isArray(timeSlots) || timeSlots.length === 0) {
      res.status(400).json({ error: 'Select at least one hourly time slot.' });
      return;
    }
    const validSlots = new Set<string>(HOURLY_SLOTS);
    const requestedSlots = Array.from(
      new Set(timeSlots.filter((s): s is string => typeof s === 'string' && validSlots.has(s)))
    ).sort();

    if (requestedSlots.length === 0 || requestedSlots.length > 4) {
      res.status(400).json({ error: 'You may book between 1 and 4 hourly slots per session.' });
      return;
    }

    const createBooking = db.transaction(() => {
      const tutor = db
        .prepare('SELECT id, user_id, hourly_rate, courses_json, is_active FROM tutor_profiles WHERE id = ?')
        .get(tId) as any;

      if (!tutor || !tutor.is_active) {
        return { error: 'Tutor is not currently active.', status: 404 };
      }
      if (tutor.user_id === req.auth!.userId) {
        return { error: 'You cannot book a tutoring session with yourself.', status: 400 };
      }

      const { openSlots } = getAvailableSlotsForTutor(tId, cleanDate);
      const openSet = new Set(openSlots);
      const unavailable = requestedSlots.filter((s) => !openSet.has(s));
      if (unavailable.length > 0) {
        return {
          error: `Selected time slot(s) ${unavailable.join(', ')} are no longer available. Please pick another slot.`,
          status: 409,
        };
      }

      const durationHours = requestedSlots.length;
      const totalCost = tutor.hourly_rate * durationHours;
      const bookingRef = `HL-${Date.now().toString(36).toUpperCase()}-${crypto.randomInt(100, 999)}`;

      const ins = db
        .prepare(
          `INSERT INTO appointments (
            booking_ref, student_id, tutor_id, course_code, venue, custom_venue_detail,
            session_date, time_slots_json, duration_hours, hourly_rate_snapshot, total_cost, status, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_tutor', ?)`
        )
        .run(
          bookingRef,
          req.auth!.userId,
          tId,
          cleanCourse,
          cleanVenue,
          cleanCustomVenue,
          cleanDate,
          JSON.stringify(requestedSlots),
          durationHours,
          tutor.hourly_rate,
          totalCost,
          cleanNotes
        );

      return { ok: true, appointmentId: Number(ins.lastInsertRowid), bookingRef, totalCost };
    });

    const outcome = createBooking();
    if ('error' in outcome && outcome.error) {
      res.status(outcome.status || 400).json({ error: outcome.error });
      return;
    }
    res.status(201).json(outcome);
  } catch (err) {
    console.error('Create appointment error:', err);
    res.status(500).json({ error: 'Failed to create booking.' });
  }
});

function mapAppointmentRows(rows: any[]) {
  return rows.map((r) => {
    const txn = db
      .prepare('SELECT * FROM transactions WHERE appointment_id = ?')
      .get(r.id) as any;
    const rev = db
      .prepare('SELECT id, rating FROM reviews WHERE appointment_id = ?')
      .get(r.id) as { id: number; rating: number } | undefined;

    return {
      id: r.id,
      bookingRef: r.booking_ref,
      studentId: r.student_id,
      studentName: r.student_name,
      studentEmail: r.student_email,
      studentHall: r.student_hall,
      studentRoom: r.student_room,
      studentDepartment: r.student_department,
      tutorId: r.tutor_id,
      tutorName: r.tutor_name,
      tutorEmail: r.tutor_email,
      tutorHall: r.tutor_hall,
      tutorDepartment: r.tutor_department,
      tutorPhoto: r.tutor_photo,
      courseCode: r.course_code,
      venue: r.venue,
      customVenueDetail: r.custom_venue_detail,
      sessionDate: r.session_date,
      timeSlots: JSON.parse(r.time_slots_json),
      durationHours: r.duration_hours,
      hourlyRateSnapshot: r.hourly_rate_snapshot,
      totalCost: r.total_cost,
      status: r.status,
      paymentDeadline: r.payment_deadline,
      notes: r.notes,
      createdAt: r.created_at,
      transaction: txn
        ? {
            id: txn.id,
            appointmentId: txn.appointment_id,
            reference: txn.reference,
            virtualAccountNumber: txn.virtual_account_number,
            virtualBankName: txn.virtual_bank_name,
            virtualAccountName: txn.virtual_account_name,
            expectedAmount: txn.expected_amount,
            paidAmount: txn.paid_amount,
            status: txn.status,
            gatewayProvider: txn.gateway_provider,
            webhookSignatureValid: Boolean(txn.webhook_signature_valid),
            studentPaidAt: txn.student_paid_at || null,
            verifiedAt: txn.verified_at,
            createdAt: txn.created_at,
          }
        : null,
      hasReview: Boolean(rev),
      reviewRating: rev?.rating,
    };
  });
}

app.get('/api/appointments', requireAuth, (req: AuthedRequest, res) => {
  cleanupExpiredOldAppointments();
  expireStalePayments();
  const rows = db
    .prepare(
      `SELECT a.*,
              su.full_name as student_name, su.email as student_email, su.hall as student_hall,
              su.room_number as student_room, su.department as student_department,
              tu.full_name as tutor_name, tu.email as tutor_email, tp.hall as tutor_hall,
              tu.department as tutor_department, tp.photo_data as tutor_photo
       FROM appointments a
       JOIN users su ON a.student_id = su.id
       JOIN tutor_profiles tp ON a.tutor_id = tp.id
       JOIN users tu ON tp.user_id = tu.id
       WHERE a.student_id = ?
       ORDER BY a.created_at DESC`
    )
    .all(req.auth!.userId);

  res.json({ appointments: mapAppointmentRows(rows) });
});

app.post('/api/appointments/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
  const apptId = Number(req.params.id);
  const appt = db
    .prepare('SELECT * FROM appointments WHERE id = ? AND student_id = ?')
    .get(apptId, req.auth!.userId) as any;

  if (!appt) {
    res.status(404).json({ error: 'Appointment not found.' });
    return;
  }
  if (!['awaiting_tutor', 'awaiting_payment'].includes(appt.status)) {
    res.status(400).json({ error: 'Only pending or awaiting-payment bookings can be cancelled.' });
    return;
  }
  const tx = db.transaction(() => {
    db.prepare(`UPDATE appointments SET status = 'expired', updated_at = datetime('now') WHERE id = ?`).run(apptId);
    db.prepare(`UPDATE transactions SET status = 'expired' WHERE appointment_id = ? AND status = 'pending'`).run(apptId);
  });
  tx();
  res.json({ message: 'Booking cancelled and time slots released.' });
});

app.post('/api/appointments/:id/review', requireAuth, (req: AuthedRequest, res) => {
  const apptId = Number(req.params.id);
  const rating = Number(req.body?.rating);
  const comment = String(req.body?.comment || '').trim();

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    res.status(400).json({ error: 'Rating must be between 1 and 5 stars.' });
    return;
  }
  if (comment.length < 5) {
    res.status(400).json({ error: 'Please write a short review (at least 5 characters).' });
    return;
  }

  const appt = db
    .prepare('SELECT * FROM appointments WHERE id = ? AND student_id = ?')
    .get(apptId, req.auth!.userId) as any;

  if (!appt) {
    res.status(404).json({ error: 'Appointment not found.' });
    return;
  }
  if (appt.status !== 'confirmed') {
    res.status(400).json({ error: 'Only confirmed sessions can be reviewed.' });
    return;
  }
  const todayStr = new Date().toISOString().slice(0, 10);
  if (todayStr <= appt.session_date) {
    res.status(400).json({ error: `Ratings unlock after the lecture date (${appt.session_date}).` });
    return;
  }

  const existing = db.prepare('SELECT id FROM reviews WHERE appointment_id = ?').get(apptId);
  if (existing) {
    res.status(409).json({ error: 'You have already reviewed this session.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO reviews (appointment_id, student_id, tutor_id, course_code, rating, comment) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(apptId, req.auth!.userId, appt.tutor_id, appt.course_code, rating, comment.slice(0, 500));
    recalculateTutorRating(appt.tutor_id);
  });
  tx();

  res.status(201).json({ message: 'Thank you! Your review has been published and tutor rating updated.' });
});

// ==========================================
// BANK TRANSFER CLAIMS & PAYMENT VERIFICATION
// ==========================================

app.post('/api/payments/:appointmentId/mark-paid', requireAuth, (req: AuthedRequest, res) => {
  expireStalePayments();
  const apptId = Number(req.params.appointmentId);
  const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId) as any;

  if (!appt || appt.student_id !== req.auth!.userId) {
    res.status(404).json({ error: 'Appointment not found.' });
    return;
  }
  if (appt.status === 'confirmed') {
    res.json({ status: 'confirmed', message: 'This booking is already confirmed.' });
    return;
  }
  if (appt.status !== 'awaiting_payment') {
    res.status(400).json({ error: `Cannot submit payment notice when booking is '${appt.status}'.` });
    return;
  }

  const txn = db.prepare('SELECT * FROM transactions WHERE appointment_id = ?').get(apptId) as any;
  if (!txn) {
    res.status(404).json({ error: 'Payment instructions are not ready yet.' });
    return;
  }
  if (txn.student_paid_at) {
    res.json({
      status: 'awaiting_payment',
      studentPaidAt: txn.student_paid_at,
      message: 'Payment already marked as sent. An admin is verifying your Access Bank transfer.',
    });
    return;
  }

  const nowIso = new Date().toISOString();
  const claimTx = db.transaction(() => {
    db.prepare(
      `UPDATE transactions
       SET student_paid_at = ?,
           virtual_account_number = ?,
           virtual_bank_name = ?,
           virtual_account_name = ?,
           gateway_provider = 'access_bank_manual'
       WHERE id = ?`
    ).run(
      nowIso,
      BANK_TRANSFER_DETAILS.accountNumber,
      BANK_TRANSFER_DETAILS.bankName,
      BANK_TRANSFER_DETAILS.accountName,
      txn.id
    );

    // Pause automatic expiration once student reports payment sent
    db.prepare(
      `UPDATE appointments SET payment_deadline = NULL, updated_at = datetime('now') WHERE id = ?`
    ).run(apptId);
  });
  claimTx();

  res.json({
    status: 'awaiting_payment',
    studentPaidAt: nowIso,
    message: 'Payment marked as sent! An admin will verify your Access Bank transfer and confirm your booking.',
  });
});

app.post('/api/payments/:appointmentId/verify', requireAuth, async (req: AuthedRequest, res) => {
  expireStalePayments();
  const apptId = Number(req.params.appointmentId);
  const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId) as any;
  if (!appt || (appt.student_id !== req.auth!.userId && req.auth!.role !== 'admin')) {
    res.status(404).json({ error: 'Appointment not found.' });
    return;
  }
  const txn = db.prepare('SELECT * FROM transactions WHERE appointment_id = ?').get(apptId) as any;
  if (!txn) {
    res.status(404).json({ error: 'No virtual payment account generated yet. Wait for tutor acceptance.' });
    return;
  }

  if (appt.status === 'confirmed' && txn.status === 'success') {
    res.json({ status: 'confirmed', message: 'Bank transfer already verified and booking confirmed.' });
    return;
  }
  if (appt.status === 'expired' || txn.status === 'expired') {
    res.status(400).json({ status: 'expired', error: 'The 30-minute payment window expired.' });
    return;
  }

  const paystackSecret = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (paystackSecret) {
    try {
      const verifyResp = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(txn.reference)}`,
        {
          headers: {
            Authorization: `Bearer ${paystackSecret}`,
          },
        }
      );
      const verifyJson = (await verifyResp.json().catch(() => ({}))) as any;
      if (verifyResp.ok && verifyJson?.data?.status === 'success') {
        const paidNaira = Math.round(Number(verifyJson.data.amount || 0) / 100);
        if (paidNaira >= txn.expected_amount) {
          const nowIso = new Date().toISOString();
          const settleTx = db.transaction(() => {
            db.prepare(
              `UPDATE transactions
               SET paid_amount = ?, status = 'success', webhook_payload_json = ?, webhook_signature_valid = 1, verified_at = ?
               WHERE id = ?`
            ).run(paidNaira, JSON.stringify(verifyJson.data), nowIso, txn.id);
            db.prepare(
              `UPDATE appointments SET status = 'confirmed', updated_at = datetime('now') WHERE id = ?`
            ).run(txn.appointment_id);
          });
          settleTx();
          res.json({
            status: 'confirmed',
            message: 'Paystack verified your bank transfer and confirmed your appointment.',
          });
          return;
        }
      }
    } catch (err) {
      console.error('Paystack verify lookup failed:', err);
    }
  }

  res.json({
    status: appt.status,
    message: paystackSecret
      ? 'No completed Paystack credit found yet for this reference. Try again shortly after transfer.'
      : 'No incoming bank credit detected yet (Sandbox mode). Use Simulate Bank Transfer to test auto-confirmation.',
  });
});

app.post('/api/payments/:appointmentId/simulate', requireAuth, (req: AuthedRequest, res) => {
  expireStalePayments();
  const apptId = Number(req.params.appointmentId);
  const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId) as any;
  if (!appt || (appt.student_id !== req.auth!.userId && req.auth!.role !== 'admin')) {
    res.status(404).json({ error: 'Appointment not found.' });
    return;
  }
  if (appt.status !== 'awaiting_payment') {
    res.status(400).json({ error: `Cannot pay appointment in status '${appt.status}'.` });
    return;
  }
  const txn = db.prepare('SELECT * FROM transactions WHERE appointment_id = ?').get(apptId) as any;
  if (!txn) {
    res.status(404).json({ error: 'Virtual account transaction not found.' });
    return;
  }

  // Construct an authentic Paystack charge.success webhook payload & sign it with HMAC-SHA512
  const simulatedWebhook = {
    event: 'charge.success',
    data: {
      id: crypto.randomInt(10000000, 99999999),
      domain: 'sandbox',
      status: 'success',
      reference: txn.reference,
      amount: txn.expected_amount * 100, // kobo
      amount_naira: txn.expected_amount,
      currency: 'NGN',
      channel: 'dedicated_nuban',
      paid_at: new Date().toISOString(),
      authorization: {
        receiver_bank_account_number: txn.virtual_account_number,
        receiver_bank: txn.virtual_bank_name,
        sender_bank: 'Access Bank',
        narration: `HEBRON LEARN ${appt.booking_ref}`,
      },
    },
  };

  const rawBody = JSON.stringify(simulatedWebhook);
  const signature = signPaystackWebhook(rawBody);
  const result = processPaystackWebhook(rawBody, signature);

  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result);
});

app.post('/api/webhooks/paystack', (req, res) => {
  const rawBody =
    (req as express.Request & { rawBody?: string }).rawBody || JSON.stringify(req.body || {});
  const signature = req.header('x-paystack-signature');
  const result = processPaystackWebhook(rawBody, signature);
  res.status(result.status).json(result);
});

// ==========================================
// TUTOR APPLICATIONS & TUTOR HUB ROUTES
// ==========================================

app.get('/api/tutor-applications/me', requireAuth, (req: AuthedRequest, res) => {
  const appRow = db
    .prepare('SELECT * FROM tutor_applications WHERE user_id = ? ORDER BY id DESC LIMIT 1')
    .get(req.auth!.userId) as any;

  if (!appRow) {
    res.json({ application: null });
    return;
  }
  res.json({
    application: {
      id: appRow.id,
      bio: appRow.bio,
      hourlyRate: appRow.hourly_rate,
      hall: appRow.hall,
      courses: JSON.parse(appRow.courses_json),
      weeklyAvailability: JSON.parse(appRow.weekly_availability_json),
      photoData: appRow.photo_data,
      status: appRow.status,
      reviewerNote: appRow.reviewer_note,
      createdAt: appRow.created_at,
    },
  });
});

app.post('/api/tutor-applications', requireAuth, (req: AuthedRequest, res) => {
  try {
    const { bio, hourlyRate, hall, courses, weeklyAvailability, photoData } = req.body || {};
    const cleanBio = String(bio || '').trim();
    const rate = Number(hourlyRate);
    const cleanHall = String(hall || '').trim();

    if (cleanBio.length < 20) {
      res.status(400).json({ error: 'Bio must be at least 20 characters explaining your coursework strengths.' });
      return;
    }
    if (!Number.isInteger(rate) || rate < 500 || rate > MAX_HOURLY_RATE) {
      res.status(400).json({ error: `Hourly rate must be between ₦500 and ₦${MAX_HOURLY_RATE.toLocaleString()}.` });
      return;
    }
    if (!HALLS.includes(cleanHall as any)) {
      res.status(400).json({ error: 'Please select a valid Hall of Residence.' });
      return;
    }
    if (!Array.isArray(courses) || courses.length === 0) {
      res.status(400).json({ error: 'Select or enter at least one course code you can tutor.' });
      return;
    }
    const cleanCourses = Array.from(
      new Set(
        courses
          .map((c: unknown) => String(c).replace(/\s+/g, '').toUpperCase())
          .filter((c: string) => /^[A-Z]{2,5}\d{3}$/.test(c))
      )
    );
    if (cleanCourses.length === 0) {
      res.status(400).json({ error: 'Course codes must follow campus format (e.g. GET220, EIE221, GST111).' });
      return;
    }

    const sanitizedSched = sanitizeWeeklyAvailability(weeklyAvailability);
    const totalSlots = Object.values(sanitizedSched).reduce((acc, s) => acc + s.length, 0);
    if (totalSlots === 0) {
      res.status(400).json({ error: 'Select at least one open hourly slot in your weekly availability grid.' });
      return;
    }

    const validPhoto = validatePhotoData(photoData);

    const existingTutor = db
      .prepare('SELECT id FROM tutor_profiles WHERE user_id = ?')
      .get(req.auth!.userId);
    if (existingTutor) {
      res.status(409).json({ error: 'You already have an active tutor profile.' });
      return;
    }

    const existingPending = db
      .prepare(`SELECT id FROM tutor_applications WHERE user_id = ? AND status = 'pending'`)
      .get(req.auth!.userId);
    if (existingPending) {
      res.status(409).json({ error: 'You already have a pending tutor application under review.' });
      return;
    }

    const ins = db
      .prepare(
        `INSERT INTO tutor_applications (user_id, bio, hourly_rate, hall, courses_json, weekly_availability_json, photo_data)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.auth!.userId,
        cleanBio,
        rate,
        cleanHall,
        JSON.stringify(cleanCourses),
        JSON.stringify(sanitizedSched),
        validPhoto
      );

    res.status(201).json({
      message: 'Tutor application submitted for admin review.',
      applicationId: Number(ins.lastInsertRowid),
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Failed to submit tutor application.' });
  }
});

app.get('/api/tutor/hub', requireAuth, (req: AuthedRequest, res) => {
  cleanupExpiredOldAppointments();
  expireStalePayments();
  const tutor = db
    .prepare('SELECT * FROM tutor_profiles WHERE user_id = ?')
    .get(req.auth!.userId) as any;

  if (!tutor) {
    res.status(403).json({ error: 'Tutor profile not found. Apply to become a tutor first.' });
    return;
  }

  const appointments = db
    .prepare(
      `SELECT a.*,
              su.full_name as student_name, su.email as student_email, su.hall as student_hall,
              su.room_number as student_room, su.department as student_department,
              tu.full_name as tutor_name, tu.email as tutor_email, tp.hall as tutor_hall,
              tu.department as tutor_department, tp.photo_data as tutor_photo
       FROM appointments a
       JOIN users su ON a.student_id = su.id
       JOIN tutor_profiles tp ON a.tutor_id = tp.id
       JOIN users tu ON tp.user_id = tu.id
       WHERE a.tutor_id = ?
       ORDER BY a.created_at DESC`
    )
    .all(tutor.id);

  const overrides = db
    .prepare(
      `SELECT id, override_date as overrideDate, slots_json as slotsJson, note
       FROM availability_overrides WHERE tutor_id = ? ORDER BY override_date ASC`
    )
    .all(tutor.id)
    .map((o: any) => ({
      id: o.id,
      overrideDate: o.overrideDate,
      slots: JSON.parse(o.slotsJson),
      note: o.note,
    }));

  res.json({
    tutorProfile: {
      id: tutor.id,
      bio: tutor.bio,
      hourlyRate: tutor.hourly_rate,
      hall: tutor.hall,
      courses: JSON.parse(tutor.courses_json),
      weeklyAvailability: JSON.parse(tutor.weekly_availability_json),
      defaultWeeklyAvailability: JSON.parse(tutor.default_weekly_availability_json),
      photoData: tutor.photo_data,
      avgRating: tutor.avg_rating,
      reviewCount: tutor.review_count,
      isActive: Boolean(tutor.is_active),
      lastResetAt: tutor.last_reset_at,
    },
    appointments: mapAppointmentRows(appointments),
    overrides,
  });
});

app.post('/api/tutor/appointments/:id/respond', requireAuth, (req: AuthedRequest, res) => {
  expireStalePayments();
  const apptId = Number(req.params.id);
  const action = String(req.body?.action || '').trim();

  if (!['accept', 'decline'].includes(action)) {
    res.status(400).json({ error: "Action must be 'accept' or 'decline'." });
    return;
  }

  const tutor = db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(req.auth!.userId) as
    | { id: number }
    | undefined;
  if (!tutor) {
    res.status(403).json({ error: 'Tutor profile required.' });
    return;
  }

  const appt = db
    .prepare(
      `SELECT a.*, u.full_name as student_name
       FROM appointments a
       JOIN users u ON a.student_id = u.id
       WHERE a.id = ? AND a.tutor_id = ?`
    )
    .get(apptId, tutor.id) as any;

  if (!appt) {
    res.status(404).json({ error: 'Booking request not found.' });
    return;
  }
  if (appt.status !== 'awaiting_tutor') {
    res.status(400).json({ error: `Cannot ${action} appointment in status '${appt.status}'.` });
    return;
  }

  if (action === 'decline') {
    db.prepare(`UPDATE appointments SET status = 'declined', updated_at = datetime('now') WHERE id = ?`).run(
      apptId
    );
    res.json({ message: 'Booking request declined and time slots released.' });
    return;
  }

  const deadline = new Date(Date.now() + PAYMENT_WINDOW_MINUTES * 60 * 1000).toISOString();
  const reference = `HL-PAY-${appt.booking_ref}-${crypto.randomInt(1000, 9999)}`;
  const tutorRow = db
    .prepare(
      `SELECT u.full_name as tutor_name FROM tutor_profiles tp JOIN users u ON tp.user_id = u.id WHERE tp.id = ?`
    )
    .get(tutor.id) as { tutor_name: string } | undefined;

  const acceptTx = db.transaction(() => {
    db.prepare(
      `UPDATE appointments SET status = 'awaiting_payment', payment_deadline = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(deadline, apptId);

    db.prepare(
      `INSERT INTO transactions (
        appointment_id, reference, virtual_account_number, virtual_bank_name,
        virtual_account_name, expected_amount, status, gateway_provider,
        booking_ref_snapshot, course_code_snapshot, student_name_snapshot, tutor_name_snapshot
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 'access_bank_manual', ?, ?, ?, ?)`
    ).run(
      apptId,
      reference,
      BANK_TRANSFER_DETAILS.accountNumber,
      BANK_TRANSFER_DETAILS.bankName,
      BANK_TRANSFER_DETAILS.accountName,
      appt.total_cost,
      appt.booking_ref,
      appt.course_code,
      appt.student_name,
      tutorRow?.tutor_name || 'Campus Tutor'
    );
  });
  acceptTx();

  res.json({
    message: `Booking accepted. Access Bank (${BANK_TRANSFER_DETAILS.accountNumber}) transfer instructions sent to student.`,
    virtualAccountNumber: BANK_TRANSFER_DETAILS.accountNumber,
    bankName: BANK_TRANSFER_DETAILS.bankName,
    reference,
    paymentDeadline: deadline,
  });
});

app.put('/api/tutor/rate', requireAuth, (req: AuthedRequest, res) => {
  const tutor = db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(req.auth!.userId) as
    | { id: number }
    | undefined;
  if (!tutor) {
    res.status(403).json({ error: 'Tutor profile required.' });
    return;
  }

  const rate = Number(req.body?.hourlyRate);
  if (!Number.isInteger(rate) || rate < 500 || rate > MAX_HOURLY_RATE) {
    res.status(400).json({
      error: `Hourly fee must be a whole number between ₦500 and ₦${MAX_HOURLY_RATE.toLocaleString()}/hr.`,
    });
    return;
  }

  db.prepare(`UPDATE tutor_profiles SET hourly_rate = ? WHERE id = ?`).run(rate, tutor.id);
  res.json({
    hourlyRate: rate,
    message: `Hourly fee updated to ₦${rate.toLocaleString()}/hr.`,
  });
});

app.put('/api/tutor/availability', requireAuth, (req: AuthedRequest, res) => {
  const tutor = db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(req.auth!.userId) as
    | { id: number }
    | undefined;
  if (!tutor) {
    res.status(403).json({ error: 'Tutor profile required.' });
    return;
  }
  const { bio, hourlyRate, hall, courses, weeklyAvailability, saveAsDefault } = req.body || {};
  const cleanBio = String(bio || '').trim();
  const rate = Number(hourlyRate);
  const cleanHall = String(hall || '').trim();

  if (cleanBio.length < 15 || !Number.isInteger(rate) || rate < 500 || rate > MAX_HOURLY_RATE || !HALLS.includes(cleanHall as any)) {
    res.status(400).json({ error: 'Invalid tutor settings or rate exceeds ₦3,000/hr.' });
    return;
  }

  const cleanCourses = Array.isArray(courses)
    ? Array.from(
        new Set(
          courses
            .map((c: unknown) => String(c).replace(/\s+/g, '').toUpperCase())
            .filter((c) => /^[A-Z]{2,5}\d{3}$/.test(c))
        )
      )
    : [];
  if (cleanCourses.length === 0) {
    res.status(400).json({ error: 'Include at least one valid course code (e.g. GET220, GST111).' });
    return;
  }

  const sched = sanitizeWeeklyAvailability(weeklyAvailability);
  const schedJson = JSON.stringify(sched);

  if (saveAsDefault) {
    db.prepare(
      `UPDATE tutor_profiles
       SET bio = ?, hourly_rate = ?, hall = ?, courses_json = ?, weekly_availability_json = ?, default_weekly_availability_json = ?
       WHERE id = ?`
    ).run(cleanBio, rate, cleanHall, JSON.stringify(cleanCourses), schedJson, schedJson, tutor.id);
  } else {
    db.prepare(
      `UPDATE tutor_profiles
       SET bio = ?, hourly_rate = ?, hall = ?, courses_json = ?, weekly_availability_json = ?
       WHERE id = ?`
    ).run(cleanBio, rate, cleanHall, JSON.stringify(cleanCourses), schedJson, tutor.id);
  }

  res.json({ message: 'Tutor schedule and settings updated.' });
});

app.put('/api/tutor/availability/override', requireAuth, (req: AuthedRequest, res) => {
  const tutor = db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(req.auth!.userId) as
    | { id: number }
    | undefined;
  if (!tutor) {
    res.status(403).json({ error: 'Tutor profile required.' });
    return;
  }
  const dateStr = String(req.body?.overrideDate || '').trim();
  const note = req.body?.note ? String(req.body.note).trim().slice(0, 120) : null;
  const rawSlots = Array.isArray(req.body?.slots) ? req.body.slots : [];
  const validSlots = new Set<string>(HOURLY_SLOTS);
  const slots = Array.from(
    new Set(rawSlots.filter((s: unknown): s is string => typeof s === 'string' && validSlots.has(s)))
  ).sort();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    res.status(400).json({ error: 'Valid YYYY-MM-DD override date required.' });
    return;
  }

  db.prepare(
    `INSERT INTO availability_overrides (tutor_id, override_date, slots_json, note)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(tutor_id, override_date) DO UPDATE SET slots_json = excluded.slots_json, note = excluded.note`
  ).run(tutor.id, dateStr, JSON.stringify(slots), note);

  res.json({ message: `Date override saved for ${dateStr}.` });
});

app.delete('/api/tutor/availability/override/:date', requireAuth, (req: AuthedRequest, res) => {
  const tutor = db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(req.auth!.userId) as
    | { id: number }
    | undefined;
  if (!tutor) {
    res.status(403).json({ error: 'Tutor profile required.' });
    return;
  }
  db.prepare('DELETE FROM availability_overrides WHERE tutor_id = ? AND override_date = ?').run(
    tutor.id,
    req.params.date
  );
  res.json({ message: 'Date override removed.' });
});

app.post('/api/tutor/availability/reset-weekly', requireAuth, (req: AuthedRequest, res) => {
  const tutor = db
    .prepare('SELECT id, default_weekly_availability_json FROM tutor_profiles WHERE user_id = ?')
    .get(req.auth!.userId) as { id: number; default_weekly_availability_json: string } | undefined;
  if (!tutor) {
    res.status(403).json({ error: 'Tutor profile required.' });
    return;
  }
  db.prepare(
    `UPDATE tutor_profiles SET weekly_availability_json = ?, last_reset_at = ? WHERE id = ?`
  ).run(tutor.default_weekly_availability_json, new Date().toISOString(), tutor.id);
  res.json({ message: 'Weekly availability restored from default schedule.' });
});

// ==========================================
// ROLE-PROTECTED ADMIN ROUTES (/api/admin/*)
// ==========================================

app.get('/api/admin/overview', requireAuth, requireRole('admin'), (req: AuthedRequest, res) => {
  cleanupExpiredOldAppointments();
  expireStalePayments();

  const totalStudents = (
    db.prepare(`SELECT COUNT(*) as c FROM users WHERE is_verified = 1`).get() as { c: number }
  ).c;
  const activeTutors = (
    db.prepare(`SELECT COUNT(*) as c FROM tutor_profiles WHERE is_active = 1`).get() as { c: number }
  ).c;
  const confirmedSessions = (
    db.prepare(`SELECT COUNT(*) as c FROM appointments WHERE status = 'confirmed'`).get() as { c: number }
  ).c;
  const totalRevenue = (
    db.prepare(`SELECT COALESCE(SUM(paid_amount), 0) as s FROM transactions WHERE status = 'success'`).get() as {
      s: number;
    }
  ).s;
  const pendingApplications = (
    db.prepare(`SELECT COUNT(*) as c FROM tutor_applications WHERE status = 'pending'`).get() as { c: number }
  ).c;

  const transactions = db
    .prepare(
      `SELECT t.*,
              COALESCE(a.booking_ref, t.booking_ref_snapshot, t.reference) as bookingRef,
              COALESCE(a.course_code, t.course_code_snapshot, '—') as courseCode,
              COALESCE(a.status, CASE WHEN t.status = 'success' THEN 'confirmed' ELSE t.status END) as appointmentStatus,
              COALESCE(su.full_name, t.student_name_snapshot, 'Student') as studentName,
              COALESCE(tu.full_name, t.tutor_name_snapshot, 'Tutor') as tutorName
       FROM transactions t
       LEFT JOIN appointments a ON t.appointment_id = a.id
       LEFT JOIN users su ON a.student_id = su.id
       LEFT JOIN tutor_profiles tp ON a.tutor_id = tp.id
       LEFT JOIN users tu ON tp.user_id = tu.id
       ORDER BY
         CASE
           WHEN t.status = 'pending' AND t.student_paid_at IS NOT NULL THEN 0
           WHEN t.status = 'pending' THEN 1
           ELSE 2
         END,
         t.created_at DESC
       LIMIT 40`
    )
    .all()
    .map((t: any) => ({
      id: t.id,
      appointmentId: t.appointment_id,
      bookingRef: t.bookingRef,
      courseCode: t.courseCode,
      appointmentStatus: t.appointmentStatus,
      studentName: t.studentName,
      tutorName: t.tutorName,
      reference: t.reference,
      virtualAccountNumber: t.virtual_account_number,
      virtualBankName: t.virtual_bank_name,
      expectedAmount: t.expected_amount,
      paidAmount: t.paid_amount,
      status: t.status,
      webhookSignatureValid: Boolean(t.webhook_signature_valid),
      webhookPayloadJson: t.webhook_payload_json,
      studentPaidAt: t.student_paid_at || null,
      verifiedAt: t.verified_at,
      createdAt: t.created_at,
    }));

  const courses = db
    .prepare(
      'SELECT id, college, department, course_code as courseCode, course_title as courseTitle, level FROM department_courses ORDER BY level ASC, college ASC, department ASC, course_code ASC'
    )
    .all();

  res.json({
    adminTier: req.auth!.adminTier || 'sub',
    paystackLiveConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY?.trim()),
    metrics: {
      totalStudents,
      activeTutors,
      confirmedSessions,
      totalRevenue,
      pendingApplications,
    },
    transactions,
    courses,
  });
});

app.get('/api/admin/applications', requireAuth, requireRole('admin'), requireMainAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT ta.*, u.username, u.full_name, u.email, u.department, u.level
       FROM tutor_applications ta
       JOIN users u ON ta.user_id = u.id
       ORDER BY CASE ta.status WHEN 'pending' THEN 0 ELSE 1 END, ta.created_at DESC`
    )
    .all() as any[];

  res.json({
    applications: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      username: r.username,
      fullName: r.full_name,
      email: r.email,
      department: r.department,
      level: r.level,
      hall: r.hall,
      bio: r.bio,
      hourlyRate: r.hourly_rate,
      courses: JSON.parse(r.courses_json),
      weeklyAvailability: JSON.parse(r.weekly_availability_json),
      photoData: r.photo_data,
      status: r.status,
      reviewerNote: r.reviewer_note,
      createdAt: r.created_at,
    })),
  });
});

app.post('/api/admin/applications/:id/review', requireAuth, requireRole('admin'), requireMainAdmin, (req: AuthedRequest, res) => {
  const appId = Number(req.params.id);
  const action = String(req.body?.action || '').trim();
  const note = req.body?.note ? String(req.body.note).trim().slice(0, 250) : null;

  if (!['approve', 'reject'].includes(action)) {
    res.status(400).json({ error: "Action must be 'approve' or 'reject'." });
    return;
  }

  const application = db.prepare('SELECT * FROM tutor_applications WHERE id = ?').get(appId) as any;
  if (!application) {
    res.status(404).json({ error: 'Application not found.' });
    return;
  }
  if (application.status !== 'pending') {
    res.status(400).json({ error: 'Application has already been reviewed.' });
    return;
  }

  if (action === 'reject') {
    db.prepare(
      `UPDATE tutor_applications SET status = 'rejected', reviewer_note = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?`
    ).run(note, req.auth!.userId, appId);
    res.json({ message: 'Tutor application rejected.' });
    return;
  }

  const approveTx = db.transaction(() => {
    db.prepare(
      `UPDATE tutor_applications SET status = 'approved', reviewer_note = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?`
    ).run(note, req.auth!.userId, appId);

    // Upgrade role to tutor unless already admin
    db.prepare(`UPDATE users SET role = CASE WHEN role = 'admin' THEN 'admin' ELSE 'tutor' END WHERE id = ?`).run(
      application.user_id
    );

    db.prepare(
      `INSERT INTO tutor_profiles (
        user_id, bio, hourly_rate, hall, courses_json, weekly_availability_json,
        default_weekly_availability_json, photo_data, is_active, last_reset_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
      ON CONFLICT(user_id) DO UPDATE SET
        bio = excluded.bio,
        hourly_rate = excluded.hourly_rate,
        hall = excluded.hall,
        courses_json = excluded.courses_json,
        weekly_availability_json = excluded.weekly_availability_json,
        default_weekly_availability_json = excluded.default_weekly_availability_json,
        photo_data = COALESCE(excluded.photo_data, tutor_profiles.photo_data),
        is_active = 1`
    ).run(
      application.user_id,
      application.bio,
      application.hourly_rate,
      application.hall,
      application.courses_json,
      application.weekly_availability_json,
      application.weekly_availability_json,
      application.photo_data
    );
  });
  approveTx();

  res.json({ message: 'Application approved and tutor profile activated.' });
});

app.get('/api/admin/users/search', requireAuth, requireRole('admin'), (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const rows = q
    ? db
        .prepare(
          `SELECT id, username, full_name as fullName, email, role, department, level, hall, room_number as roomNumber
           FROM users
           WHERE lower(username) LIKE ? OR lower(email) LIKE ? OR lower(full_name) LIKE ?
           ORDER BY full_name ASC LIMIT 15`
        )
        .all(`%${q}%`, `%${q}%`, `%${q}%`)
    : db
        .prepare(
          `SELECT id, username, full_name as fullName, email, role, department, level, hall, room_number as roomNumber
           FROM users ORDER BY created_at DESC LIMIT 15`
        )
        .all();

  res.json({ users: rows });
});

app.post('/api/admin/tutors', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const {
      mode, // 'promote' | 'create'
      existingUserId,
      username,
      fullName,
      email,
      password,
      regNumber,
      department,
      level,
      roomNumber,
      hall,
      bio,
      hourlyRate,
      courses,
      weeklyAvailability,
    } = req.body || {};

    const cleanBio = String(bio || '').trim();
    const rate = Number(hourlyRate);
    const cleanHall = String(hall || '').trim();
    const cleanCourses = Array.isArray(courses)
      ? Array.from(
          new Set(
            courses
              .map((c: unknown) => String(c).replace(/\s+/g, '').toUpperCase())
              .filter((c) => /^[A-Z]{2,5}\d{3}$/.test(c))
          )
        )
      : [];

    if (cleanBio.length < 15) {
      res.status(400).json({ error: 'Tutor bio must be at least 15 characters.' });
      return;
    }
    if (!Number.isInteger(rate) || rate < 500 || rate > MAX_HOURLY_RATE) {
      res.status(400).json({ error: `Hourly rate must be between ₦500 and ₦${MAX_HOURLY_RATE}.` });
      return;
    }
    if (!HALLS.includes(cleanHall as any)) {
      res.status(400).json({ error: 'Valid Hall of Residence is required.' });
      return;
    }
    if (cleanCourses.length === 0) {
      res.status(400).json({ error: 'Specify at least one valid course code (e.g. GET220).' });
      return;
    }

    const sched = sanitizeWeeklyAvailability(weeklyAvailability);
    const schedJson = JSON.stringify(sched);

    if (mode === 'promote') {
      const targetId = Number(existingUserId);
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as any;
      if (!user) {
        res.status(404).json({ error: 'Selected student account was not found.' });
        return;
      }

      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE users SET role = CASE WHEN role = 'admin' THEN 'admin' ELSE 'tutor' END, is_verified = 1 WHERE id = ?`
        ).run(targetId);

        db.prepare(
          `INSERT INTO tutor_profiles (
            user_id, bio, hourly_rate, hall, courses_json, weekly_availability_json,
            default_weekly_availability_json, is_active, last_reset_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
          ON CONFLICT(user_id) DO UPDATE SET
            bio = excluded.bio,
            hourly_rate = excluded.hourly_rate,
            hall = excluded.hall,
            courses_json = excluded.courses_json,
            weekly_availability_json = excluded.weekly_availability_json,
            default_weekly_availability_json = excluded.default_weekly_availability_json,
            is_active = 1`
        ).run(targetId, cleanBio, rate, cleanHall, JSON.stringify(cleanCourses), schedJson, schedJson);
      });
      tx();
      res.status(201).json({ message: `${user.full_name} promoted to verified campus tutor.` });
      return;
    }

    // Create new verified tutor account directly
    const cleanUsername = String(username || '').trim().toLowerCase();
    const cleanName = String(fullName || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanReg = String(regNumber || '23CU000000').trim().toUpperCase();
    const cleanDept = String(department || '').trim();
    const cleanLevel = Number(level || 300);
    const cleanRoom = String(roomNumber || 'A101').trim().toUpperCase();

    if (!cleanUsername || !cleanName || !cleanEmail.endsWith(ALLOWED_EMAIL_DOMAIN)) {
      res.status(400).json({ error: `Valid username, full name, and ${ALLOWED_EMAIL_DOMAIN} email required.` });
      return;
    }
    if (!DEPARTMENTS.includes(cleanDept as any) || !LEVELS.includes(cleanLevel as any)) {
      res.status(400).json({ error: 'Valid department and level required.' });
      return;
    }
    if (!password || String(password).length < 8) {
      res.status(400).json({ error: 'Initial tutor password must be at least 8 characters.' });
      return;
    }

    const dup = db
      .prepare('SELECT id FROM users WHERE email = ? OR username = ?')
      .get(cleanEmail, cleanUsername);
    if (dup) {
      res.status(409).json({ error: 'Email or username already exists. Use Promote Existing Student instead.' });
      return;
    }

    const hash = await bcrypt.hash(String(password), 10);
    const createTx = db.transaction(() => {
      const ins = db
        .prepare(
          `INSERT INTO users (username, full_name, email, password_hash, role, reg_number, department, level, hall, room_number, is_verified)
           VALUES (?, ?, ?, ?, 'tutor', ?, ?, ?, ?, ?, 1)`
        )
        .run(
          cleanUsername,
          cleanName,
          cleanEmail,
          hash,
          cleanReg,
          cleanDept,
          cleanLevel,
          cleanHall,
          cleanRoom
        );
      const userId = Number(ins.lastInsertRowid);
      db.prepare(
        `INSERT INTO tutor_profiles (
          user_id, bio, hourly_rate, hall, courses_json, weekly_availability_json,
          default_weekly_availability_json, is_active, last_reset_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))`
      ).run(userId, cleanBio, rate, cleanHall, JSON.stringify(cleanCourses), schedJson, schedJson);
    });
    createTx();

    res.status(201).json({ message: `Tutor account created and activated for ${cleanName}.` });
  } catch (err) {
    console.error('Admin add tutor error:', err);
    res.status(500).json({ error: 'Failed to add tutor.' });
  }
});

app.get('/api/admin/tutors', requireAuth, requireRole('admin'), (_req, res) => {
  const rows = db
    .prepare(
      `SELECT tp.id as tutorProfileId, u.id as userId, u.username, u.full_name as fullName,
              u.email, u.department, tp.hall, tp.hourly_rate as hourlyRate,
              (u.password_hash IS NOT NULL) as hasPassword,
              (SELECT COUNT(*) FROM appointments a WHERE a.tutor_id = tp.id AND a.status = 'awaiting_tutor') as pendingRequestsCount
       FROM tutor_profiles tp
       JOIN users u ON tp.user_id = u.id
       ORDER BY pendingRequestsCount DESC, u.full_name ASC`
    )
    .all()
    .map((r: any) => ({
      ...r,
      hasPassword: Boolean(r.hasPassword),
    }));
  res.json({ tutors: rows });
});

app.post('/api/admin/tutors/:userId/set-password', requireAuth, requireRole('admin'), requireMainAdmin, async (req, res) => {
  const targetUserId = Number(req.params.userId);
  const password = String(req.body?.password || '');
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters.' });
    return;
  }
  const user = db.prepare('SELECT id, full_name, email FROM users WHERE id = ?').get(targetUserId) as any;
  if (!user) {
    res.status(404).json({ error: 'Tutor account not found.' });
    return;
  }
  const hash = await bcrypt.hash(password, 10);
  db.prepare('UPDATE users SET password_hash = ?, is_verified = 1 WHERE id = ?').run(hash, targetUserId);
  res.json({ message: `Login password updated for ${user.full_name} (${user.email}).` });
});

app.delete('/api/admin/tutors/:userId', requireAuth, requireRole('admin'), requireMainAdmin, (req, res) => {
  const targetUserId = Number(req.params.userId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'Invalid tutor user ID.' });
    return;
  }
  const user = db.prepare('SELECT id, full_name, role FROM users WHERE id = ?').get(targetUserId) as
    | { id: number; full_name: string; role: string }
    | undefined;
  const tutor = db.prepare('SELECT id FROM tutor_profiles WHERE user_id = ?').get(targetUserId) as
    | { id: number }
    | undefined;
  if (!user || !tutor) {
    res.status(404).json({ error: 'Tutor profile not found.' });
    return;
  }

  const removeTx = db.transaction(() => {
    db.prepare('DELETE FROM tutor_profiles WHERE user_id = ?').run(targetUserId);
    db.prepare('DELETE FROM tutor_applications WHERE user_id = ?').run(targetUserId);
    db.prepare(
      `UPDATE users SET role = CASE WHEN role = 'admin' THEN 'admin' ELSE 'student' END WHERE id = ?`
    ).run(targetUserId);
  });
  removeTx();

  res.json({ message: `${user.full_name} has been removed from campus tutors.` });
});

app.get('/api/admin/admins', requireAuth, requireRole('admin'), requireMainAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT id, username, full_name as fullName, email, admin_tier as adminTier, created_at as createdAt
       FROM users
       WHERE role = 'admin'
       ORDER BY CASE admin_tier WHEN 'main' THEN 0 ELSE 1 END, created_at ASC`
    )
    .all();
  res.json({ admins: rows });
});

app.post('/api/admin/admins', requireAuth, requireRole('admin'), requireMainAdmin, async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const suppliedName = String(req.body?.fullName || '').trim();

    if (!cleanEmail.endsWith(ALLOWED_EMAIL_DOMAIN)) {
      res.status(400).json({ error: `Admin email must end with ${ALLOWED_EMAIL_DOMAIN}.` });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Admin password must be at least 8 characters.' });
      return;
    }

    const existing = db.prepare('SELECT id, role, admin_tier FROM users WHERE email = ?').get(cleanEmail) as
      | { id: number; role: string; admin_tier: string }
      | undefined;

    if (existing && existing.role === 'admin' && existing.admin_tier === 'main') {
      res.status(400).json({ error: 'Cannot overwrite the Main Administrator from this form.' });
      return;
    }

    const hash = await bcrypt.hash(password, 10);
    const derivedUsername = cleanEmail.split('@')[0].replace(/[^a-z0-9._-]/g, '') || `admin.${crypto.randomInt(100, 999)}`;
    const cleanName = suppliedName || derivedUsername.replace(/[._-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

    if (existing) {
      if (suppliedName) {
        db.prepare(
          `UPDATE users SET role = 'admin', admin_tier = 'sub', password_hash = ?, full_name = ?, is_verified = 1 WHERE id = ?`
        ).run(hash, cleanName, existing.id);
      } else {
        db.prepare(
          `UPDATE users SET role = 'admin', admin_tier = 'sub', password_hash = ?, is_verified = 1 WHERE id = ?`
        ).run(hash, existing.id);
      }
      res.status(201).json({ message: `${cleanEmail} granted Sub-Admin access (add tutors & approve transactions).` });
      return;
    }

    // Ensure unique username if local part collides
    const usernameCollision = db.prepare('SELECT id FROM users WHERE username = ?').get(derivedUsername);
    const finalUsername = usernameCollision ? `${derivedUsername}.${crypto.randomInt(10, 99)}` : derivedUsername;

    db.prepare(
      `INSERT INTO users (username, full_name, email, password_hash, role, admin_tier, reg_number, department, level, hall, room_number, is_verified)
       VALUES (?, ?, ?, ?, 'admin', 'sub', 'SUB-ADMIN', 'Computer Science', 500, 'Daniel', 'HQ', 1)`
    ).run(finalUsername, cleanName, cleanEmail, hash);

    res.status(201).json({ message: `Sub-Admin ${cleanName} (${cleanEmail}) added.` });
  } catch (err) {
    console.error('Add sub-admin error:', err);
    res.status(500).json({ error: 'Failed to add administrator.' });
  }
});

app.delete('/api/admin/admins/:userId', requireAuth, requireRole('admin'), requireMainAdmin, (req: AuthedRequest, res) => {
  const targetUserId = Number(req.params.userId);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'Invalid admin user ID.' });
    return;
  }
  if (targetUserId === req.auth!.userId) {
    res.status(400).json({ error: 'You cannot remove your own Main Administrator account.' });
    return;
  }

  const target = db
    .prepare(`SELECT id, full_name, role, admin_tier FROM users WHERE id = ?`)
    .get(targetUserId) as { id: number; full_name: string; role: string; admin_tier: string } | undefined;

  if (!target || target.role !== 'admin') {
    res.status(404).json({ error: 'Administrator account not found.' });
    return;
  }
  if (target.admin_tier === 'main') {
    res.status(403).json({ error: 'Cannot remove the Main Administrator account.' });
    return;
  }

  db.prepare(`DELETE FROM users WHERE id = ? AND role = 'admin' AND admin_tier = 'sub'`).run(targetUserId);
  res.json({ message: `${target.full_name} has been removed from administrators.` });
});

app.post('/api/admin/change-password', requireAuth, requireRole('admin'), async (req: AuthedRequest, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');

  if (newPassword.length < 8) {
    res.status(400).json({ error: 'New admin password must be at least 8 characters.' });
    return;
  }

  const adminUser = db.prepare('SELECT id, password_hash FROM users WHERE id = ?').get(req.auth!.userId) as
    | { id: number; password_hash: string | null }
    | undefined;
  if (!adminUser || !adminUser.password_hash) {
    res.status(404).json({ error: 'Admin user record not found.' });
    return;
  }

  const matches = await bcrypt.compare(currentPassword, adminUser.password_hash);
  if (!matches) {
    res.status(401).json({ error: 'Current admin password is incorrect.' });
    return;
  }

  const newHash = await bcrypt.hash(newPassword, 10);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, adminUser.id);
  res.json({ message: 'Admin password updated successfully.' });
});

app.post('/api/admin/transactions/:id/manual-verify', requireAuth, requireRole('admin'), (req: AuthedRequest, res) => {
  const txnId = Number(req.params.id);
  const txn = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txnId) as any;
  if (!txn) {
    res.status(404).json({ error: 'Transaction not found.' });
    return;
  }
  if (txn.status === 'success') {
    res.json({ message: 'Transaction already approved.' });
    return;
  }
  const nowIso = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE transactions
       SET status = 'success',
           paid_amount = expected_amount,
           verified_at = ?,
           webhook_payload_json = ?
       WHERE id = ?`
    ).run(
      nowIso,
      JSON.stringify({
        event: 'admin.bank_transfer_approved',
        approved_by: req.auth!.email,
        approved_at: nowIso,
      }),
      txnId
    );
    if (txn.appointment_id) {
      db.prepare(
        `UPDATE appointments SET status = 'confirmed', payment_deadline = NULL, updated_at = datetime('now') WHERE id = ?`
      ).run(txn.appointment_id);
    }
  });
  tx();
  res.json({ message: 'Access Bank transfer verified and appointment confirmed.' });
});

app.post('/api/admin/courses', requireAuth, requireRole('admin'), (req, res) => {
  const { scope, college, department, courseCode, courseTitle, level } = req.body || {};
  const cleanCode = String(courseCode || '').replace(/\s+/g, '').toUpperCase();
  const cleanTitle = String(courseTitle || '').trim();
  const cleanLevel = Number(level);

  const isGeneral =
    scope === 'General' ||
    String(college || '').trim() === 'General' ||
    String(department || '').trim() === 'General';

  let cleanCollege = 'General';
  let cleanDept = 'General';

  if (!isGeneral) {
    cleanCollege = String(college || '').trim();
    cleanDept = String(department || '').trim();
    const collegeEntry = COLLEGES_AND_DEPARTMENTS.find((c) => c.college === cleanCollege);
    if (!collegeEntry) {
      res.status(400).json({ error: 'Please select General or a valid Covenant University College.' });
      return;
    }
    if (!(collegeEntry.departments as readonly string[]).includes(cleanDept)) {
      res.status(400).json({ error: `Select a valid department under ${cleanCollege}.` });
      return;
    }
  }

  if (!/^[A-Z]{2,5}\d{3}$/.test(cleanCode) || !cleanTitle || !LEVELS.includes(cleanLevel as any)) {
    res.status(400).json({
      error: 'Valid level, course code (e.g. GET220, GST111), and course name are required.',
    });
    return;
  }
  try {
    const ins = db
      .prepare(
        'INSERT INTO department_courses (college, department, course_code, course_title, level) VALUES (?, ?, ?, ?, ?)'
      )
      .run(cleanCollege, cleanDept, cleanCode, cleanTitle, cleanLevel);
    res.status(201).json({
      id: Number(ins.lastInsertRowid),
      message: `${cleanCode} (${cleanTitle}) added to ${cleanDept === 'General' ? 'General' : `${cleanCollege} · ${cleanDept}`} (${cleanLevel}L).`,
    });
  } catch {
    res.status(409).json({ error: `${cleanCode} already exists in ${cleanDept}.` });
  }
});

app.delete('/api/admin/courses/:id', requireAuth, requireRole('admin'), (req, res) => {
  const courseId = Number(req.params.id);
  if (!Number.isInteger(courseId) || courseId <= 0) {
    res.status(400).json({ error: 'Invalid course ID.' });
    return;
  }
  const existing = db
    .prepare('SELECT id, course_code FROM department_courses WHERE id = ?')
    .get(courseId) as { id: number; course_code: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Course not found.' });
    return;
  }
  db.prepare('DELETE FROM department_courses WHERE id = ?').run(courseId);
  res.json({ message: `${existing.course_code} removed from catalog.` });
});

app.post('/api/admin/saturday-reset', requireAuth, requireRole('admin'), requireMainAdmin, (_req, res) => {
  const count = runSaturdayWeeklyReset(true);
  res.json({ message: `Weekly schedule reset completed for ${count} active tutors.` });
});

// ==========================================
// VITE MIDDLEWARE / STATIC SERVING
// ==========================================

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hebron Learn server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
