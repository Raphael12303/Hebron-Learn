import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';
import {
  DAYS_OF_WEEK,
  getCollegeForDepartment,
  type WeeklyAvailability,
} from '../shared/constants.ts';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'hebron_learn.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'tutor', 'admin')),
      admin_tier TEXT NOT NULL DEFAULT 'sub' CHECK (admin_tier IN ('main', 'sub')),
      reg_number TEXT NOT NULL,
      department TEXT NOT NULL,
      level INTEGER NOT NULL CHECK (level IN (100, 200, 300, 400, 500)),
      hall TEXT NOT NULL,
      room_number TEXT NOT NULL,
      is_verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS otp_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      consumed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tutor_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      bio TEXT NOT NULL,
      hourly_rate INTEGER NOT NULL CHECK (hourly_rate > 0 AND hourly_rate <= 3000),
      hall TEXT NOT NULL,
      courses_json TEXT NOT NULL,
      weekly_availability_json TEXT NOT NULL,
      default_weekly_availability_json TEXT NOT NULL,
      photo_data TEXT,
      avg_rating REAL NOT NULL DEFAULT 0,
      review_count INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_reset_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS availability_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tutor_id INTEGER NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
      override_date TEXT NOT NULL,
      slots_json TEXT NOT NULL,
      note TEXT,
      UNIQUE(tutor_id, override_date)
    );

    CREATE TABLE IF NOT EXISTS tutor_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      bio TEXT NOT NULL,
      hourly_rate INTEGER NOT NULL CHECK (hourly_rate > 0 AND hourly_rate <= 3000),
      hall TEXT NOT NULL,
      courses_json TEXT NOT NULL,
      weekly_availability_json TEXT NOT NULL,
      photo_data TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      reviewer_note TEXT,
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_ref TEXT NOT NULL UNIQUE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tutor_id INTEGER NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
      course_code TEXT NOT NULL,
      venue TEXT NOT NULL,
      custom_venue_detail TEXT,
      session_date TEXT NOT NULL,
      time_slots_json TEXT NOT NULL,
      duration_hours INTEGER NOT NULL,
      hourly_rate_snapshot INTEGER NOT NULL,
      total_cost INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'awaiting_tutor'
        CHECK (status IN ('awaiting_tutor', 'awaiting_payment', 'confirmed', 'declined', 'expired')),
      payment_deadline TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      appointment_id INTEGER UNIQUE REFERENCES appointments(id) ON DELETE SET NULL,
      reference TEXT NOT NULL UNIQUE,
      virtual_account_number TEXT NOT NULL,
      virtual_bank_name TEXT NOT NULL DEFAULT 'Access Bank',
      virtual_account_name TEXT NOT NULL,
      expected_amount INTEGER NOT NULL,
      paid_amount INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed', 'expired')),
      gateway_provider TEXT NOT NULL DEFAULT 'access_bank_manual',
      webhook_payload_json TEXT,
      webhook_signature_valid INTEGER NOT NULL DEFAULT 0,
      student_paid_at TEXT,
      booking_ref_snapshot TEXT,
      course_code_snapshot TEXT,
      student_name_snapshot TEXT,
      tutor_name_snapshot TEXT,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      appointment_id INTEGER UNIQUE REFERENCES appointments(id) ON DELETE SET NULL,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tutor_id INTEGER NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
      course_code TEXT NOT NULL DEFAULT '',
      rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
      comment TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS department_courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      college TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL,
      course_code TEXT NOT NULL,
      course_title TEXT NOT NULL,
      level INTEGER NOT NULL,
      UNIQUE(department, course_code)
    );

    CREATE INDEX IF NOT EXISTS idx_appointments_tutor_date ON appointments(tutor_id, session_date, status);
    CREATE INDEX IF NOT EXISTS idx_appointments_student ON appointments(student_id, status);
    CREATE INDEX IF NOT EXISTS idx_transactions_ref ON transactions(reference);
  `);

  // Safe migration for existing SQLite databases: add admin_tier if missing
  const userColumns = db.prepare(`PRAGMA table_info(users)`).all() as Array<{ name: string }>;
  if (!userColumns.some((c) => c.name === 'admin_tier')) {
    db.exec(`ALTER TABLE users ADD COLUMN admin_tier TEXT NOT NULL DEFAULT 'sub'`);
  }

  // Safe migration for reviews: make appointment_id nullable ON DELETE SET NULL & keep course_code
  const reviewsSchemaRow = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'reviews'`)
    .get() as { sql: string } | undefined;
  if (reviewsSchemaRow && /ON DELETE CASCADE/i.test(reviewsSchemaRow.sql.split('student_id')[0] || '')) {
    db.pragma('foreign_keys = OFF');
    const migrateReviews = db.transaction(() => {
      db.exec(`
        CREATE TABLE reviews_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          appointment_id INTEGER UNIQUE REFERENCES appointments(id) ON DELETE SET NULL,
          student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          tutor_id INTEGER NOT NULL REFERENCES tutor_profiles(id) ON DELETE CASCADE,
          course_code TEXT NOT NULL DEFAULT '',
          rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
          comment TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO reviews_new (id, appointment_id, student_id, tutor_id, course_code, rating, comment, created_at)
        SELECT rv.id, rv.appointment_id, rv.student_id, rv.tutor_id, COALESCE(a.course_code, ''), rv.rating, rv.comment, rv.created_at
        FROM reviews rv
        LEFT JOIN appointments a ON rv.appointment_id = a.id;
        DROP TABLE reviews;
        ALTER TABLE reviews_new RENAME TO reviews;
      `);
    });
    migrateReviews();
    db.pragma('foreign_keys = ON');
  } else {
    const reviewCols = db.prepare(`PRAGMA table_info(reviews)`).all() as Array<{ name: string }>;
    if (!reviewCols.some((c) => c.name === 'course_code')) {
      db.exec(`ALTER TABLE reviews ADD COLUMN course_code TEXT NOT NULL DEFAULT ''`);
    }
  }

  // Safe migration for transactions: support student_paid_at, snapshot columns, and ON DELETE SET NULL
  const txnSchemaRow = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'transactions'`)
    .get() as { sql: string } | undefined;
  if (txnSchemaRow && /ON DELETE CASCADE/i.test(txnSchemaRow.sql.split('reference')[0] || '')) {
    db.pragma('foreign_keys = OFF');
    const migrateTxns = db.transaction(() => {
      db.exec(`
        CREATE TABLE transactions_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          appointment_id INTEGER UNIQUE REFERENCES appointments(id) ON DELETE SET NULL,
          reference TEXT NOT NULL UNIQUE,
          virtual_account_number TEXT NOT NULL,
          virtual_bank_name TEXT NOT NULL DEFAULT 'Access Bank',
          virtual_account_name TEXT NOT NULL,
          expected_amount INTEGER NOT NULL,
          paid_amount INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed', 'expired')),
          gateway_provider TEXT NOT NULL DEFAULT 'access_bank_manual',
          webhook_payload_json TEXT,
          webhook_signature_valid INTEGER NOT NULL DEFAULT 0,
          student_paid_at TEXT,
          booking_ref_snapshot TEXT,
          course_code_snapshot TEXT,
          student_name_snapshot TEXT,
          tutor_name_snapshot TEXT,
          verified_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO transactions_new (
          id, appointment_id, reference, virtual_account_number, virtual_bank_name, virtual_account_name,
          expected_amount, paid_amount, status, gateway_provider, webhook_payload_json, webhook_signature_valid,
          booking_ref_snapshot, course_code_snapshot, student_name_snapshot, tutor_name_snapshot, verified_at, created_at
        )
        SELECT t.id, t.appointment_id, t.reference, t.virtual_account_number, t.virtual_bank_name, t.virtual_account_name,
               t.expected_amount, t.paid_amount, t.status, t.gateway_provider, t.webhook_payload_json, t.webhook_signature_valid,
               a.booking_ref, a.course_code, su.full_name, tu.full_name, t.verified_at, t.created_at
        FROM transactions t
        LEFT JOIN appointments a ON t.appointment_id = a.id
        LEFT JOIN users su ON a.student_id = su.id
        LEFT JOIN tutor_profiles tp ON a.tutor_id = tp.id
        LEFT JOIN users tu ON tp.user_id = tu.id;
        DROP TABLE transactions;
        ALTER TABLE transactions_new RENAME TO transactions;
        CREATE INDEX IF NOT EXISTS idx_transactions_ref ON transactions(reference);
      `);
    });
    migrateTxns();
    db.pragma('foreign_keys = ON');
  } else {
    const txnCols = db.prepare(`PRAGMA table_info(transactions)`).all() as Array<{ name: string }>;
    if (!txnCols.some((c) => c.name === 'student_paid_at')) {
      db.exec(`ALTER TABLE transactions ADD COLUMN student_paid_at TEXT`);
    }
    if (!txnCols.some((c) => c.name === 'booking_ref_snapshot')) {
      db.exec(`ALTER TABLE transactions ADD COLUMN booking_ref_snapshot TEXT`);
    }
    if (!txnCols.some((c) => c.name === 'course_code_snapshot')) {
      db.exec(`ALTER TABLE transactions ADD COLUMN course_code_snapshot TEXT`);
    }
    if (!txnCols.some((c) => c.name === 'student_name_snapshot')) {
      db.exec(`ALTER TABLE transactions ADD COLUMN student_name_snapshot TEXT`);
    }
    if (!txnCols.some((c) => c.name === 'tutor_name_snapshot')) {
      db.exec(`ALTER TABLE transactions ADD COLUMN tutor_name_snapshot TEXT`);
    }
  }

  // Ensure the primary admin account is marked as main admin
  const mainAdminExists = db
    .prepare(`SELECT id FROM users WHERE role = 'admin' AND admin_tier = 'main' LIMIT 1`)
    .get();
  if (!mainAdminExists) {
    const primaryByEmail = db
      .prepare(`SELECT id FROM users WHERE lower(email) = 'rogwanighie.2402036@stu.cu.edu.ng' LIMIT 1`)
      .get() as { id: number } | undefined;
    if (primaryByEmail) {
      db.prepare(`UPDATE users SET role = 'admin', admin_tier = 'main', is_verified = 1 WHERE id = ?`).run(
        primaryByEmail.id
      );
    } else {
      const firstAdmin = db.prepare(`SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1`).get() as
        | { id: number }
        | undefined;
      if (firstAdmin) {
        db.prepare(`UPDATE users SET admin_tier = 'main' WHERE id = ?`).run(firstAdmin.id);
      }
    }
  }

  // Safe migration for department_courses: add college column & normalize department names
  const courseCols = db.prepare(`PRAGMA table_info(department_courses)`).all() as Array<{ name: string }>;
  if (!courseCols.some((c) => c.name === 'college')) {
    db.exec(`ALTER TABLE department_courses ADD COLUMN college TEXT NOT NULL DEFAULT ''`);
  }

  db.prepare(`UPDATE users SET department = 'Electrical and Electronics Engineering' WHERE department = 'Electrical & Electronics Engineering'`).run();
  db.prepare(`UPDATE users SET department = 'Management Information Systems (MIS)' WHERE department = 'Management Information System (MIS)'`).run();
  db.prepare(`UPDATE department_courses SET department = 'Electrical and Electronics Engineering' WHERE department = 'Electrical & Electronics Engineering'`).run();
  db.prepare(`UPDATE department_courses SET department = 'Management Information Systems (MIS)' WHERE department = 'Management Information System (MIS)'`).run();

  const coursesMissingCollege = db
    .prepare(`SELECT id, department FROM department_courses WHERE college = '' OR college IS NULL`)
    .all() as Array<{ id: number; department: string }>;
  if (coursesMissingCollege.length > 0) {
    const updateCourseCollege = db.prepare(`UPDATE department_courses SET college = ? WHERE id = ?`);
    const backfillTx = db.transaction(() => {
      for (const row of coursesMissingCollege) {
        updateCourseCollege.run(getCollegeForDepartment(row.department), row.id);
      }
    });
    backfillTx();
  }

  const generalCount = db
    .prepare(`SELECT COUNT(*) as c FROM department_courses WHERE college = 'General' OR department = 'General'`)
    .get() as { c: number };
  if (generalCount.c === 0) {
    const insertGeneral = db.prepare(
      'INSERT OR IGNORE INTO department_courses (college, department, course_code, course_title, level) VALUES (?, ?, ?, ?, ?)'
    );
    insertGeneral.run('General', 'General', 'GST111', 'Communication in English I', 100);
    insertGeneral.run('General', 'General', 'TMC111', 'Total Man Concept I', 100);
    insertGeneral.run('General', 'General', 'EDS211', 'Entrepreneurial Development Studies II', 200);
  }

  seedInitialData();
  cleanupExpiredOldAppointments();
}

function seedInitialData(): void {
  const courseCount = db.prepare('SELECT COUNT(*) as c FROM department_courses').get() as { c: number };
  if (courseCount.c === 0) {
    const insertCourse = db.prepare(
      'INSERT OR IGNORE INTO department_courses (college, department, course_code, course_title, level) VALUES (?, ?, ?, ?, ?)'
    );
    const courses: Array<[string, string, string, string, number]> = [
      ['General', 'General', 'GST111', 'Communication in English I', 100],
      ['General', 'General', 'TMC111', 'Total Man Concept I', 100],
      ['General', 'General', 'EDS211', 'Entrepreneurial Development Studies II', 200],
      ['College of Engineering (CoE)', 'Civil Engineering', 'GET220', 'Engineering Mechanics & Statics', 200],
      ['College of Engineering (CoE)', 'Civil Engineering', 'CVE311', 'Structural Analysis I', 300],
      ['College of Engineering (CoE)', 'Civil Engineering', 'CVE322', 'Soil Mechanics & Geotechnics', 300],
      ['College of Engineering (CoE)', 'Mechanical Engineering', 'GET242', 'Strength of Materials', 200],
      ['College of Engineering (CoE)', 'Mechanical Engineering', 'MCE311', 'Engineering Thermodynamics', 300],
      ['College of Engineering (CoE)', 'Mechanical Engineering', 'MCE324', 'Fluid Mechanics II', 300],
      ['College of Engineering (CoE)', 'Electrical and Electronics Engineering', 'EIE221', 'Basic Electrical Engineering', 200],
      ['College of Engineering (CoE)', 'Electrical and Electronics Engineering', 'EIE311', 'Electromagnetic Fields & Waves', 300],
      ['College of Engineering (CoE)', 'Electrical and Electronics Engineering', 'EIE324', 'Digital Electronics & Microprocessors', 300],
      ['College of Engineering (CoE)', 'Computer Engineering', 'CEN314', 'Computer Architecture & Organization', 300],
      ['College of Engineering (CoE)', 'Computer Engineering', 'CEN322', 'Embedded Systems Design', 300],
      ['College of Science and Technology (CST)', 'Computer Science', 'CSC221', 'Data Structures & Algorithms', 200],
      ['College of Science and Technology (CST)', 'Computer Science', 'MTH210', 'Linear Algebra & Differential Equations', 200],
      ['College of Science and Technology (CST)', 'Computer Science', 'CSC312', 'Operating Systems & Concurrency', 300],
      ['College of Science and Technology (CST)', 'Management Information Systems (MIS)', 'CIT220', 'Database Management Systems', 200],
      ['College of Science and Technology (CST)', 'Management Information Systems (MIS)', 'MIS314', 'Enterprise Systems Architecture', 300],
      ['College of Science and Technology (CST)', 'Architecture', 'ARC211', 'Architectural Graphics & CAD', 200],
      ['College of Science and Technology (CST)', 'Architecture', 'ARC312', 'Environmental Science & Building Physics', 300],
      ['College of Management and Social Sciences (CMSS)', 'Accounting', 'ACC211', 'Financial Accounting II', 200],
      ['College of Management and Social Sciences (CMSS)', 'Accounting', 'ACC314', 'Cost & Management Accounting', 300],
    ];
    const insertManyCourses = db.transaction(() => {
      for (const row of courses) {
        insertCourse.run(row[0], row[1], row[2], row[3], row[4]);
      }
    });
    insertManyCourses();
  }

  const tutorCount = db.prepare('SELECT COUNT(*) as c FROM tutor_profiles').get() as { c: number };
  if (tutorCount.c === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (username, full_name, email, password_hash, role, reg_number, department, level, hall, room_number, is_verified)
      VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 1)
    `);

    const insertTutor = db.prepare(`
      INSERT INTO tutor_profiles (
        user_id, bio, hourly_rate, hall, courses_json, weekly_availability_json,
        default_weekly_availability_json, photo_data, avg_rating, review_count, is_active, last_reset_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 1, datetime('now'))
    `);

    const defaultScheduleA: WeeklyAvailability = {
      Mon: ['15:00', '16:00', '17:00', '18:00'],
      Tue: ['14:00', '15:00', '16:00'],
      Wed: ['15:00', '16:00', '17:00', '19:00'],
      Thu: ['16:00', '17:00', '18:00'],
      Fri: ['14:00', '15:00', '16:00'],
      Sat: ['10:00', '11:00', '12:00', '15:00'],
      Sun: ['16:00', '17:00'],
    };

    const defaultScheduleB: WeeklyAvailability = {
      Mon: ['10:00', '11:00', '16:00', '17:00'],
      Tue: ['15:00', '16:00', '18:00', '19:00'],
      Wed: ['14:00', '15:00', '16:00'],
      Thu: ['10:00', '11:00', '16:00', '17:00'],
      Fri: ['15:00', '16:00', '17:00'],
      Sat: ['09:00', '10:00', '11:00'],
      Sun: [],
    };

    const seedTutors = [
      {
        username: 'chidi.eie',
        fullName: 'Chidiogo Nwachukwu',
        email: 'chidiogo.nwachukwu@stu.cu.edu.ng',
        role: 'tutor',
        regNumber: '22CG031401',
        department: 'Electrical and Electronics Engineering',
        level: 400,
        hall: 'Deborah',
        roomNumber: 'D204',
        bio: 'First-class 400L EIE scholar specializing in circuit theorems, AC/DC network analysis, and electromagnetics. Clear step-by-step past question drills.',
        hourlyRate: 2500,
        courses: ['EIE221', 'EIE311', 'GET220', 'MTH210'],
        schedule: defaultScheduleA,
        avgRating: 4.9,
        reviewCount: 14,
      },
      {
        username: 'temi.csc',
        fullName: 'Temiloluwa Adeyemi',
        email: 'temiloluwa.adeyemi@stu.cu.edu.ng',
        role: 'tutor',
        regNumber: '22CH032118',
        department: 'Computer Science',
        level: 400,
        hall: 'Daniel',
        roomNumber: 'C112',
        bio: 'ACM ICPC campus finalist helping 200L–300L students master recursion, trees, dynamic programming, SQL normalization, and linear algebra.',
        hourlyRate: 2800,
        courses: ['CSC221', 'MTH210', 'CIT220', 'CSC312'],
        schedule: defaultScheduleB,
        avgRating: 4.95,
        reviewCount: 19,
      },
      {
        username: 'kene.cve',
        fullName: 'Kenechukwu Okafor',
        email: 'kenechukwu.okafor@stu.cu.edu.ng',
        role: 'tutor',
        regNumber: '21CE029411',
        department: 'Civil Engineering',
        level: 500,
        hall: 'Paul',
        roomNumber: 'B308',
        bio: '500L Civil Engineering mentor breaking down shear force diagrams, bending moments, Mohr circles, and structural matrix methods.',
        hourlyRate: 2200,
        courses: ['GET220', 'GET242', 'CVE311', 'CVE322'],
        schedule: defaultScheduleA,
        avgRating: 4.8,
        reviewCount: 11,
      },
      {
        username: 'amara.mis',
        fullName: 'Amara Ezeokoli',
        email: 'amara.ezeokoli@stu.cu.edu.ng',
        role: 'tutor',
        regNumber: '23CM034102',
        department: 'Management Information Systems (MIS)',
        level: 300,
        hall: 'Mary',
        roomNumber: 'A118',
        bio: 'Practical database modeling, ER diagrams, SQL joins, and enterprise architecture tutoring tailored for MIS & CS coursework.',
        hourlyRate: 2000,
        courses: ['CIT220', 'MIS314', 'CSC221'],
        schedule: defaultScheduleB,
        avgRating: 4.85,
        reviewCount: 9,
      },
      {
        username: 'bolaji.mce',
        fullName: 'Bolaji Ogunleye',
        email: 'bolaji.ogunleye@stu.cu.edu.ng',
        role: 'tutor',
        regNumber: '22ME031099',
        department: 'Mechanical Engineering',
        level: 400,
        hall: 'Peter',
        roomNumber: 'E215',
        bio: 'Hands-on thermodynamics, Carnot cycles, stress-strain tensors, and engineering statics coaching with worked tutorial sheets.',
        hourlyRate: 2400,
        courses: ['GET242', 'GET220', 'MCE311', 'MCE324'],
        schedule: defaultScheduleA,
        avgRating: 4.75,
        reviewCount: 8,
      },
      {
        username: 'simi.acc',
        fullName: 'Simisola Balogun',
        email: 'simisola.balogun@stu.cu.edu.ng',
        role: 'tutor',
        regNumber: '22AC030844',
        department: 'Accounting',
        level: 400,
        hall: 'Lydia',
        roomNumber: 'B106',
        bio: 'ICAN student prize winner guiding Accounting and MIS students through IFRS consolidation, variance analysis, and ledger reconciliation.',
        hourlyRate: 1800,
        courses: ['ACC211', 'ACC314', 'CIT220'],
        schedule: defaultScheduleB,
        avgRating: 4.9,
        reviewCount: 12,
      },
    ];

    const seedTx = db.transaction(() => {
      const tutorIds: number[] = [];
      for (const t of seedTutors) {
        const uRes = insertUser.run(
          t.username,
          t.fullName,
          t.email,
          t.role,
          t.regNumber,
          t.department,
          t.level,
          t.hall,
          t.roomNumber
        );
        const userId = Number(uRes.lastInsertRowid);
        const schedJson = JSON.stringify(t.schedule);
        const tRes = insertTutor.run(
          userId,
          t.bio,
          t.hourlyRate,
          t.hall,
          JSON.stringify(t.courses),
          schedJson,
          schedJson,
          t.avgRating,
          t.reviewCount
        );
        tutorIds.push(Number(tRes.lastInsertRowid));
      }

      // Seed a sample verified student and a pending tutor application for Admin testing
      const applicantRes = insertUser.run(
        'david.cen',
        'David Adesina',
        'david.adesina@stu.cu.edu.ng',
        'student',
        '23CE033512',
        'Computer Engineering',
        300,
        'Joseph',
        'C209'
      );
      const applicantId = Number(applicantRes.lastInsertRowid);

      db.prepare(`
        INSERT INTO tutor_applications (
          user_id, bio, hourly_rate, hall, courses_json, weekly_availability_json, status
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending')
      `).run(
        applicantId,
        '300L Computer Engineering student with 4.82 CGPA. Experienced in digital logic, assembly, and C/embedded labs.',
        2300,
        'Joseph',
        JSON.stringify(['CEN314', 'CEN322', 'EIE221']),
        JSON.stringify(defaultScheduleB)
      );

      // Seed a couple of realistic reviews linked to past-dated sample appointments
      const reviewerRes = insertUser.run(
        'tobi.student',
        'Oluwatobi Martins',
        'oluwatobi.martins@stu.cu.edu.ng',
        'student',
        '24CS035012',
        'Computer Science',
        200,
        'John',
        'A104'
      );
      const reviewerId = Number(reviewerRes.lastInsertRowid);

      const pastAppt1 = db.prepare(`
        INSERT INTO appointments (
          booking_ref, student_id, tutor_id, course_code, venue, session_date,
          time_slots_json, duration_hours, hourly_rate_snapshot, total_cost, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed')
      `).run(
        'HL-SEED-1001',
        reviewerId,
        tutorIds[0],
        'EIE221',
        'CAF 1',
        '2026-11-10',
        JSON.stringify(['16:00', '17:00']),
        2,
        2500,
        5000
      );

      db.prepare(`
        INSERT INTO transactions (
          appointment_id, reference, virtual_account_number, virtual_bank_name,
          virtual_account_name, expected_amount, paid_amount, status, webhook_signature_valid, verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'success', 1, '2026-11-09T18:12:00Z')
      `).run(
        Number(pastAppt1.lastInsertRowid),
        'PSK-SEED-1001',
        '9910482910',
        'Paystack Titan (Wema)',
        'HL/Oluwatobi Martins/HL-SEED-1001',
        5000,
        5000
      );

      db.prepare(`
        INSERT INTO reviews (appointment_id, student_id, tutor_id, course_code, rating, comment)
        VALUES (?, ?, ?, 'EIE221', 5, 'Super clear explanation of Thevenin equivalents before our EIE221 mid-semester test.')
      `).run(Number(pastAppt1.lastInsertRowid), reviewerId, tutorIds[0]);
    });

    seedTx();
  }
}

export function expireStalePayments(): number {
  const nowIso = new Date().toISOString();
  const stale = db
    .prepare(
      `SELECT a.id
       FROM appointments a
       LEFT JOIN transactions t ON t.appointment_id = a.id
       WHERE a.status = 'awaiting_payment'
         AND a.payment_deadline IS NOT NULL
         AND a.payment_deadline < ?
         AND (t.id IS NULL OR t.student_paid_at IS NULL)`
    )
    .all(nowIso) as Array<{ id: number }>;

  if (stale.length === 0) return 0;

  const tx = db.transaction(() => {
    const updateAppt = db.prepare(
      `UPDATE appointments SET status = 'expired', updated_at = datetime('now') WHERE id = ?`
    );
    const updateTxn = db.prepare(
      `UPDATE transactions SET status = 'expired' WHERE appointment_id = ? AND status = 'pending'`
    );
    for (const row of stale) {
      updateAppt.run(row.id);
      updateTxn.run(row.id);
    }
  });
  tx();
  return stale.length;
}

export function cleanupExpiredOldAppointments(): number {
  const cutoffDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const oldAppointments = db
    .prepare(`SELECT id FROM appointments WHERE session_date <= ?`)
    .all(cutoffDate) as Array<{ id: number }>;

  if (oldAppointments.length === 0) return 0;

  const tx = db.transaction(() => {
    // Preserve snapshot details on settled transactions and remove non-settled transactions for deleted appointments
    db.prepare(
      `DELETE FROM transactions
       WHERE appointment_id IN (SELECT id FROM appointments WHERE session_date <= ?)
         AND status != 'success'`
    ).run(cutoffDate);

    db.prepare(
      `UPDATE transactions
       SET booking_ref_snapshot = COALESCE(booking_ref_snapshot, (SELECT a.booking_ref FROM appointments a WHERE a.id = transactions.appointment_id)),
           course_code_snapshot = COALESCE(course_code_snapshot, (SELECT a.course_code FROM appointments a WHERE a.id = transactions.appointment_id)),
           student_name_snapshot = COALESCE(student_name_snapshot, (SELECT su.full_name FROM appointments a JOIN users su ON a.student_id = su.id WHERE a.id = transactions.appointment_id)),
           tutor_name_snapshot = COALESCE(tutor_name_snapshot, (SELECT tu.full_name FROM appointments a JOIN tutor_profiles tp ON a.tutor_id = tp.id JOIN users tu ON tp.user_id = tu.id WHERE a.id = transactions.appointment_id))
       WHERE appointment_id IN (SELECT id FROM appointments WHERE session_date <= ?)
         AND status = 'success'`
    ).run(cutoffDate);

    db.prepare(`DELETE FROM appointments WHERE session_date <= ?`).run(cutoffDate);
  });
  tx();
  return oldAppointments.length;
}

export function runSaturdayWeeklyReset(force = false): number {
  const now = new Date();
  const isSaturday = now.getDay() === 6;
  if (!force && !isSaturday) return 0;

  const todayPrefix = now.toISOString().slice(0, 10);
  const tutors = db
    .prepare(`SELECT id, default_weekly_availability_json, last_reset_at FROM tutor_profiles`)
    .all() as Array<{
    id: number;
    default_weekly_availability_json: string;
    last_reset_at: string | null;
  }>;

  let count = 0;
  const update = db.prepare(
    `UPDATE tutor_profiles SET weekly_availability_json = ?, last_reset_at = ? WHERE id = ?`
  );
  const cleanupOverrides = db.prepare(
    `DELETE FROM availability_overrides WHERE override_date < ?`
  );

  const tx = db.transaction(() => {
    for (const t of tutors) {
      const alreadyResetToday = t.last_reset_at?.startsWith(todayPrefix);
      if (force || !alreadyResetToday) {
        update.run(t.default_weekly_availability_json, now.toISOString(), t.id);
        count += 1;
      }
    }
    cleanupOverrides.run(todayPrefix);
  });
  tx();
  return count;
}

export function getDayKeyFromDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const jsDay = dt.getUTCDay(); // 0=Sun..6=Sat
  const map = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return map[jsDay] || DAYS_OF_WEEK[0];
}

export function getAvailableSlotsForTutor(
  tutorId: number,
  dateStr: string
): { openSlots: string[]; bookedSlots: string[]; scheduledSlots: string[] } {
  cleanupExpiredOldAppointments();
  expireStalePayments();

  const tutor = db
    .prepare(`SELECT weekly_availability_json, is_active FROM tutor_profiles WHERE id = ?`)
    .get(tutorId) as { weekly_availability_json: string; is_active: number } | undefined;

  if (!tutor || !tutor.is_active) {
    return { openSlots: [], bookedSlots: [], scheduledSlots: [] };
  }

  const override = db
    .prepare(`SELECT slots_json FROM availability_overrides WHERE tutor_id = ? AND override_date = ?`)
    .get(tutorId, dateStr) as { slots_json: string } | undefined;

  let scheduledSlots: string[] = [];
  if (override) {
    scheduledSlots = JSON.parse(override.slots_json);
  } else {
    const weekly = JSON.parse(tutor.weekly_availability_json) as WeeklyAvailability;
    const dayKey = getDayKeyFromDate(dateStr);
    scheduledSlots = Array.isArray(weekly[dayKey]) ? weekly[dayKey] : [];
  }

  const activeBookings = db
    .prepare(
      `SELECT time_slots_json FROM appointments
       WHERE tutor_id = ? AND session_date = ?
       AND status IN ('awaiting_tutor', 'awaiting_payment', 'confirmed')`
    )
    .all(tutorId, dateStr) as Array<{ time_slots_json: string }>;

  const bookedSet = new Set<string>();
  for (const b of activeBookings) {
    const slots = JSON.parse(b.time_slots_json) as string[];
    for (const s of slots) bookedSet.add(s);
  }

  const openSlots = scheduledSlots.filter((s) => !bookedSet.has(s));
  return {
    openSlots,
    bookedSlots: Array.from(bookedSet),
    scheduledSlots,
  };
}

export function recalculateTutorRating(tutorId: number): void {
  const row = db
    .prepare(
      `SELECT COALESCE(AVG(rating), 0) as avg_rating, COUNT(*) as review_count FROM reviews WHERE tutor_id = ?`
    )
    .get(tutorId) as { avg_rating: number; review_count: number };

  db.prepare(`UPDATE tutor_profiles SET avg_rating = ?, review_count = ? WHERE id = ?`).run(
    Math.round(row.avg_rating * 100) / 100,
    row.review_count,
    tutorId
  );
}
