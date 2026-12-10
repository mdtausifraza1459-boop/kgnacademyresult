import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { seedOfficialStudents } from './student-seed.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = process.env.BERMA_DB_PATH
  ? path.resolve(process.cwd(), process.env.BERMA_DB_PATH)
  : path.join(DATA_DIR, 'berma.sqlite');

let dbInstance: DatabaseSync | null = null;

export function getDataDir(): string {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  return DATA_DIR;
}

export function getDbPath(): string {
  return DB_PATH;
}

export interface SessionSuggestion {
  name: string;
  startDate: string;
  endDate: string;
  startYear: number;
  endYear: number;
}

/**
 * Returns the active school academic session based on the current calendar date
 * (April–March Indian academic calendar: e.g. Dec 2026 -> 2026-2027, Apr 2027 -> 2027-2028).
 */
export function getCalendarAcademicSession(now: Date = new Date()): SessionSuggestion {
  const year = now.getFullYear();
  const month = now.getMonth(); // 0 = Jan, 3 = Apr
  const startYear = month >= 3 ? year : year - 1;
  const endYear = startYear + 1;
  return {
    name: `${startYear}-${endYear}`,
    startDate: `${startYear}-04-01`,
    endDate: `${endYear}-03-31`,
    startYear,
    endYear,
  };
}

/**
 * Computes the next sequential session from an existing session name
 * (e.g. "2026-2027" -> "2027-2028", "2026" -> "2027").
 */
export function computeNextSessionInfo(latestName?: string | null, now: Date = new Date()): SessionSuggestion {
  const trimmed = (latestName || '').trim();
  const rangeMatch = /^(\d{4})\s*[-–/]\s*(\d{2,4})$/.exec(trimmed);
  if (rangeMatch) {
    const startYear = Number(rangeMatch[1]) + 1;
    const endYear = startYear + 1;
    return {
      name: `${startYear}-${endYear}`,
      startDate: `${startYear}-04-01`,
      endDate: `${endYear}-03-31`,
      startYear,
      endYear,
    };
  }
  const singleYearMatch = /^(\d{4})$/.exec(trimmed);
  if (singleYearMatch) {
    const nextYear = Number(singleYearMatch[1]) + 1;
    return {
      name: `${nextYear}`,
      startDate: `${nextYear}-01-01`,
      endDate: `${nextYear}-12-31`,
      startYear: nextYear,
      endYear: nextYear,
    };
  }
  const cal = getCalendarAcademicSession(now);
  const nextStart = cal.startYear + 1;
  return {
    name: `${nextStart}-${nextStart + 1}`,
    startDate: `${nextStart}-04-01`,
    endDate: `${nextStart + 1}-03-31`,
    startYear: nextStart,
    endYear: nextStart + 1,
  };
}

function extractSessionStartYear(name: string): number | null {
  const m = /(\d{4})/.exec(name);
  return m ? Number(m[1]) : null;
}

/**
 * Copies standard 3 exams and active teacher assignments into a newly created session.
 */
export function seedSessionDefaults(
  db: DatabaseSync,
  newSessionId: number,
  options: { copyTeacherAssignmentsFromSessionId?: number | null; createDefaultExams?: boolean }
): void {
  if (options.copyTeacherAssignmentsFromSessionId) {
    const prevAssignments = db
      .prepare(
        `SELECT teacher_id, subject_id, class_id, section_id
         FROM teacher_assignments
         WHERE academic_session_id = ? AND is_active = 1`
      )
      .all(options.copyTeacherAssignmentsFromSessionId) as Array<{
      teacher_id: number;
      subject_id: number;
      class_id: number;
      section_id: number | null;
    }>;
    const insTa = db.prepare(
      `INSERT OR IGNORE INTO teacher_assignments (teacher_id, subject_id, class_id, section_id, academic_session_id, is_active)
       VALUES (?, ?, ?, ?, ?, 1)`
    );
    for (const a of prevAssignments) {
      insTa.run(a.teacher_id, a.subject_id, a.class_id, a.section_id, newSessionId);
    }
  }

  if (options.createDefaultExams) {
    const insertExam = db.prepare(
      `INSERT OR IGNORE INTO examinations (academic_session_id, exam_type, name, description, status)
       VALUES (?, ?, ?, '', 'OPEN')`
    );
    const classSubjects = db
      .prepare(
        `SELECT cs.class_id, cs.subject_id, cs.max_marks, cs.passing_marks, cs.is_optional
         FROM class_subjects cs
         JOIN subjects s ON s.id = cs.subject_id
         WHERE s.is_archived = 0`
      )
      .all() as Array<{
      class_id: number;
      subject_id: number;
      max_marks: number;
      passing_marks: number;
      is_optional: number;
    }>;
    const insExamSub = db.prepare(
      `INSERT OR IGNORE INTO examination_subjects (examination_id, class_id, subject_id, max_marks, passing_marks, is_optional)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const defaultExams: Array<['HALF_YEARLY' | 'SECOND_EXAM' | 'ANNUAL', string]> = [
      ['HALF_YEARLY', 'Half-Yearly Examination'],
      ['SECOND_EXAM', 'Second Examination'],
      ['ANNUAL', 'Annual Examination'],
    ];
    for (const [eType, eName] of defaultExams) {
      const info = insertExam.run(newSessionId, eType, eName);
      const examId = Number(info.lastInsertRowid);
      if (examId > 0) {
        for (const cs of classSubjects) {
          insExamSub.run(
            examId,
            cs.class_id,
            cs.subject_id,
            cs.max_marks,
            cs.passing_marks,
            cs.is_optional
          );
        }
      }
    }
  }
}

/**
 * When auto_advance_session is enabled ('1'), automatically creates and activates
 * the current calendar academic session when a new academic year begins, preserving
 * all historical sessions and copying active teacher-subject assignments + 3 exam terms.
 */
export function syncAutoAdvanceSession(db: DatabaseSync): { advanced: boolean; createdName: string | null } {
  const setting = db
    .prepare(`SELECT value FROM school_settings WHERE key = 'auto_advance_session'`)
    .get() as { value: string } | undefined;
  if (setting?.value === '0') {
    return { advanced: false, createdName: null };
  }

  const cal = getCalendarAcademicSession();
  const allSessions = db
    .prepare(`SELECT id, name, is_current FROM academic_sessions ORDER BY id DESC`)
    .all() as Array<{ id: number; name: string; is_current: number }>;

  if (allSessions.length === 0) {
    return { advanced: false, createdName: null };
  }

  const hasCurrentOrNewer = allSessions.some((s) => {
    const startYr = extractSessionStartYear(s.name);
    return startYr !== null && startYr >= cal.startYear;
  });

  if (hasCurrentOrNewer) {
    return { advanced: false, createdName: null };
  }

  const prevCurrent = allSessions.find((s) => s.is_current === 1) || allSessions[0];
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(`UPDATE academic_sessions SET is_current = 0`).run();
    const info = db
      .prepare(
        `INSERT INTO academic_sessions (name, start_date, end_date, is_current, is_locked)
         VALUES (?, ?, ?, 1, 0)`
      )
      .run(cal.name, cal.startDate, cal.endDate);
    const newId = Number(info.lastInsertRowid);
    seedSessionDefaults(db, newId, {
      copyTeacherAssignmentsFromSessionId: prevCurrent?.id ?? null,
      createDefaultExams: true,
    });
    db.exec('COMMIT;');
    return { advanced: true, createdName: cal.name };
  } catch {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors
    }
    return { advanced: false, createdName: null };
  }
}

export function getDb(): DatabaseSync {
  if (dbInstance) {
    return dbInstance;
  }

  const parentDir = path.dirname(DB_PATH);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }

  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');

  initializeSchema(db);
  dbInstance = db;
  return db;
}

export function runTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors if transaction already closed
    }
    throw err;
  }
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE CHECK (code IN ('SUPER_ADMIN', 'TEACHER', 'STUDENT')),
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT DEFAULT NULL,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role_id INTEGER NOT NULL REFERENCES roles(id),
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
      last_login_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      ip_address TEXT DEFAULT NULL,
      user_agent TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS academic_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      start_date TEXT DEFAULT NULL,
      end_date TEXT DEFAULT NULL,
      is_current INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0, 1)),
      is_locked INTEGER NOT NULL DEFAULT 0 CHECK (is_locked IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      numeric_order INTEGER NOT NULL DEFAULT 1,
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
      name TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (class_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_sections_class ON sections(class_id);

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
      full_name TEXT NOT NULL,
      admission_number TEXT NOT NULL UNIQUE COLLATE NOCASE,
      current_class_id INTEGER REFERENCES classes(id) ON DELETE RESTRICT,
      current_section_id INTEGER REFERENCES sections(id) ON DELETE RESTRICT,
      current_roll_number INTEGER DEFAULT NULL,
      date_of_birth TEXT DEFAULT NULL,
      gender TEXT DEFAULT NULL,
      guardian_name TEXT NOT NULL DEFAULT '',
      mother_name TEXT NOT NULL DEFAULT '',
      guardian_phone TEXT NOT NULL DEFAULT '',
      previous_school TEXT NOT NULL DEFAULT '',
      admission_date TEXT DEFAULT NULL,
      address TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE', 'ALUMNI')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_students_class ON students(current_class_id);
    CREATE INDEX IF NOT EXISTS idx_students_status ON students(status);

    CREATE TABLE IF NOT EXISTS student_enrollments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
      academic_session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
      section_id INTEGER REFERENCES sections(id) ON DELETE RESTRICT,
      roll_number INTEGER NOT NULL CHECK (roll_number > 0),
      status TEXT NOT NULL DEFAULT 'ENROLLED' CHECK (status IN ('ENROLLED', 'PROMOTED', 'WITHDRAWN')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (student_id, academic_session_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_enrollment_unique_roll_with_section
      ON student_enrollments(academic_session_id, class_id, section_id, roll_number)
      WHERE section_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_enrollment_unique_roll_no_section
      ON student_enrollments(academic_session_id, class_id, roll_number)
      WHERE section_id IS NULL;
    CREATE INDEX IF NOT EXISTS idx_enrollment_session_class ON student_enrollments(academic_session_id, class_id);

    CREATE TABLE IF NOT EXISTS student_photographs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL UNIQUE REFERENCES students(id) ON DELETE CASCADE,
      storage_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS teachers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      teacher_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
      full_name TEXT NOT NULL,
      qualification TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      photo_filename TEXT DEFAULT NULL,
      photo_mime_type TEXT DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE', 'REMOVED')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      default_max_marks REAL NOT NULL DEFAULT 100 CHECK (default_max_marks > 0),
      default_passing_marks REAL NOT NULL DEFAULT 33 CHECK (default_passing_marks >= 0),
      is_optional INTEGER NOT NULL DEFAULT 0 CHECK (is_optional IN (0, 1)),
      is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS class_subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      max_marks REAL NOT NULL DEFAULT 100 CHECK (max_marks > 0),
      passing_marks REAL NOT NULL DEFAULT 33 CHECK (passing_marks >= 0),
      is_optional INTEGER NOT NULL DEFAULT 0 CHECK (is_optional IN (0, 1)),
      UNIQUE (class_id, subject_id)
    );

    CREATE TABLE IF NOT EXISTS teacher_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
      section_id INTEGER REFERENCES sections(id) ON DELETE RESTRICT,
      academic_session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ta_unique_with_section
      ON teacher_assignments(teacher_id, subject_id, class_id, section_id, academic_session_id)
      WHERE section_id IS NOT NULL AND is_active = 1;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ta_unique_no_section
      ON teacher_assignments(teacher_id, subject_id, class_id, academic_session_id)
      WHERE section_id IS NULL AND is_active = 1;
    CREATE INDEX IF NOT EXISTS idx_ta_teacher ON teacher_assignments(teacher_id, academic_session_id);

    CREATE TABLE IF NOT EXISTS examinations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
      exam_type TEXT NOT NULL CHECK (exam_type IN ('HALF_YEARLY', 'SECOND_EXAM', 'ANNUAL')),
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'LOCKED', 'PUBLISHED')),
      published_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (academic_session_id, exam_type, name)
    );

    CREATE TABLE IF NOT EXISTS examination_subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      max_marks REAL NOT NULL DEFAULT 100 CHECK (max_marks > 0),
      passing_marks REAL NOT NULL DEFAULT 33 CHECK (passing_marks >= 0),
      is_optional INTEGER NOT NULL DEFAULT 0 CHECK (is_optional IN (0, 1)),
      UNIQUE (examination_id, class_id, subject_id)
    );

    CREATE TABLE IF NOT EXISTS marks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE RESTRICT,
      academic_session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
      section_id INTEGER REFERENCES sections(id) ON DELETE RESTRICT,
      max_marks REAL NOT NULL CHECK (max_marks > 0),
      passing_marks REAL NOT NULL CHECK (passing_marks >= 0),
      marks_obtained REAL NOT NULL CHECK (marks_obtained >= 0 AND marks_obtained <= max_marks),
      is_absent INTEGER NOT NULL DEFAULT 0 CHECK (is_absent IN (0, 1)),
      status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PUBLISHED')),
      entered_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      submitted_at TEXT DEFAULT NULL,
      approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      approved_at TEXT DEFAULT NULL,
      remarks TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (student_id, subject_id, examination_id, academic_session_id)
    );
    CREATE INDEX IF NOT EXISTS idx_marks_lookup ON marks(academic_session_id, examination_id, class_id, subject_id);
    CREATE INDEX IF NOT EXISTS idx_marks_student ON marks(student_id, examination_id);

    CREATE TABLE IF NOT EXISTS results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
      examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE RESTRICT,
      academic_session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
      section_id INTEGER REFERENCES sections(id) ON DELETE RESTRICT,
      snapshot_roll_number INTEGER NOT NULL,
      total_max_marks REAL NOT NULL,
      total_obtained_marks REAL NOT NULL,
      overall_percentage REAL NOT NULL,
      final_grade TEXT NOT NULL,
      pass_fail_status TEXT NOT NULL CHECK (pass_fail_status IN ('PASS', 'FAIL')),
      subject_count INTEGER NOT NULL DEFAULT 0,
      merit_rank INTEGER DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (status IN ('APPROVED', 'PUBLISHED')),
      published_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      published_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (student_id, examination_id, academic_session_id)
    );
    CREATE INDEX IF NOT EXISTS idx_results_exam_class ON results(academic_session_id, examination_id, class_id);

    CREATE TABLE IF NOT EXISTS merit_rankings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
      examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE RESTRICT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
      overall_percentage REAL NOT NULL,
      total_obtained_marks REAL NOT NULL,
      total_max_marks REAL NOT NULL,
      rank_position INTEGER NOT NULL,
      ranking_policy TEXT NOT NULL DEFAULT 'COMPETITION' CHECK (ranking_policy IN ('COMPETITION', 'DENSE')),
      is_published INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0, 1)),
      calculated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (academic_session_id, examination_id, class_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS promotion_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
      from_session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
      to_session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
      from_class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
      from_section_id INTEGER REFERENCES sections(id) ON DELETE RESTRICT,
      from_roll_number INTEGER NOT NULL,
      to_class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
      to_section_id INTEGER REFERENCES sections(id) ON DELETE RESTRICT,
      to_roll_number INTEGER NOT NULL,
      source_examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE RESTRICT,
      overall_percentage REAL NOT NULL,
      merit_rank INTEGER NOT NULL,
      promoted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      promoted_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_promo_student ON promotion_history(student_id);

    CREATE TABLE IF NOT EXISTS principal_signature (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL DEFAULT 'Principal',
      storage_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS grading_scales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      grade TEXT NOT NULL,
      min_percentage REAL NOT NULL,
      max_percentage REAL NOT NULL,
      remark TEXT NOT NULL DEFAULT '',
      is_passing INTEGER NOT NULL DEFAULT 1 CHECK (is_passing IN (0, 1)),
      sort_order INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS school_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_username TEXT NOT NULL DEFAULT 'system',
      actor_role TEXT NOT NULL DEFAULT 'SYSTEM',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT DEFAULT NULL,
      summary TEXT NOT NULL,
      details_json TEXT DEFAULT NULL,
      ip_address TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs(created_at DESC);
  `);

  // Seed system lookup roles (idempotent — configuration only, never fake school records)
  const insertRole = db.prepare(
    `INSERT OR IGNORE INTO roles (code, name, description) VALUES (?, ?, ?)`
  );
  insertRole.run('SUPER_ADMIN', 'Super Admin', 'Complete administrative control over BERMA.');
  insertRole.run('TEACHER', 'Teacher', 'Access to assigned classes, subjects, and marks entry.');
  insertRole.run('STUDENT', 'Student', 'Access to personal profile and published examination results.');

  // Seed default grading scale only if table is completely empty
  const scaleCount = db.prepare(`SELECT COUNT(*) AS cnt FROM grading_scales`).get() as { cnt: number };
  if (scaleCount.cnt === 0) {
    const insertGrade = db.prepare(
      `INSERT INTO grading_scales (grade, min_percentage, max_percentage, remark, is_passing, sort_order)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const defaults: Array<[string, number, number, string, number, number]> = [
      ['A+', 90, 100, 'Outstanding', 1, 1],
      ['A', 80, 89.99, 'Excellent', 1, 2],
      ['B+', 70, 79.99, 'Very Good', 1, 3],
      ['B', 60, 69.99, 'Good', 1, 4],
      ['C+', 50, 59.99, 'Above Average', 1, 5],
      ['C', 40, 49.99, 'Satisfactory', 1, 6],
      ['D', 33, 39.99, 'Pass', 1, 7],
      ['F', 0, 32.99, 'Needs Improvement', 0, 8],
    ];
    for (const row of defaults) {
      insertGrade.run(...row);
    }
  }

  // Seed default school settings (idempotent)
  const insertSetting = db.prepare(
    `INSERT OR IGNORE INTO school_settings (key, value) VALUES (?, ?)`
  );
  insertSetting.run('school_name', 'BERMA');
  insertSetting.run('school_subtitle', 'KGN Academy · Education: Faith & Excellence');
  insertSetting.run('school_address', 'Raza Nagar, Berma, Babhandih, Palamu, Jharkhand, 822110');
  insertSetting.run('school_phone', '');
  insertSetting.run('school_email', '');
  insertSetting.run('ranking_policy', 'COMPETITION');
  insertSetting.run('principal_title', 'Principal');
  insertSetting.run('school_logo_filename', '');
  insertSetting.run('school_logo_mime', '');
  insertSetting.run('auto_advance_session', '1');

  // Safe additive column migrations for existing databases (preserves all records)
  const studentCols = db.prepare(`PRAGMA table_info(students)`).all() as Array<{ name: string }>;
  const existingCols = new Set(studentCols.map((c) => c.name));
  if (!existingCols.has('mother_name')) {
    db.exec(`ALTER TABLE students ADD COLUMN mother_name TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingCols.has('previous_school')) {
    db.exec(`ALTER TABLE students ADD COLUMN previous_school TEXT NOT NULL DEFAULT ''`);
  }
  if (!existingCols.has('admission_date')) {
    db.exec(`ALTER TABLE students ADD COLUMN admission_date TEXT DEFAULT NULL`);
  }

  // Safe migration: upgrade existing examinations table CHECK constraint to include SECOND_EXAM
  const examTableMeta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'examinations'`)
    .get() as { sql?: string } | undefined;
  if (examTableMeta?.sql && !examTableMeta.sql.includes('SECOND_EXAM')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE examinations_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          academic_session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE RESTRICT,
          exam_type TEXT NOT NULL CHECK (exam_type IN ('HALF_YEARLY', 'SECOND_EXAM', 'ANNUAL')),
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'LOCKED', 'PUBLISHED')),
          published_at TEXT DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (academic_session_id, exam_type, name)
        );
        INSERT INTO examinations_new (id, academic_session_id, exam_type, name, description, status, published_at, created_at)
        SELECT id, academic_session_id, exam_type, name, description, status, published_at, created_at FROM examinations;
        DROP TABLE examinations;
        ALTER TABLE examinations_new RENAME TO examinations;
      `);
      db.exec('COMMIT;');
    } catch (migrationErr) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure
      }
      throw migrationErr;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Ensure standard class structure (Nursery, LKG, UKG, Class 1–10) is ready when no classes exist yet
  const classCount = db.prepare(`SELECT COUNT(*) AS cnt FROM classes`).get() as { cnt: number };
  if (classCount.cnt === 0) {
    const insertClass = db.prepare(
      `INSERT OR IGNORE INTO classes (name, numeric_order, description, is_active) VALUES (?, ?, '', 1)`
    );
    const defaultClasses: Array<[string, number]> = [
      ['Nursery', 1],
      ['LKG', 2],
      ['UKG', 3],
      ['Class 1', 4],
      ['Class 2', 5],
      ['Class 3', 6],
      ['Class 4', 7],
      ['Class 5', 8],
      ['Class 6', 9],
      ['Class 7', 10],
      ['Class 8', 11],
      ['Class 9', 12],
      ['Class 10', 13],
    ];
    for (const [cName, order] of defaultClasses) {
      insertClass.run(cName, order);
    }
  }

  // Seed current calendar academic session (e.g. 2026-2027, advancing each year) when none exists yet
  const sessionCount = db
    .prepare(`SELECT COUNT(*) AS cnt FROM academic_sessions`)
    .get() as { cnt: number };
  if (sessionCount.cnt === 0) {
    const cal = getCalendarAcademicSession();
    db.prepare(
      `INSERT OR IGNORE INTO academic_sessions (name, start_date, end_date, is_current, is_locked)
       VALUES (?, ?, ?, 1, 0)`
    ).run(cal.name, cal.startDate, cal.endDate);
  }

  // Seed official KGN Academy subject catalog when subjects table is empty (deduplicated)
  const subjectCount = db.prepare(`SELECT COUNT(*) AS cnt FROM subjects`).get() as { cnt: number };
  if (subjectCount.cnt === 0) {
    const insertSubject = db.prepare(
      `INSERT OR IGNORE INTO subjects (code, name, default_max_marks, default_passing_marks, is_optional, is_archived)
       VALUES (?, ?, 100, 33, 0, 0)`
    );
    const defaultSubjects: Array<[string, string]> = [
      ['BK', 'Basic Knowledge'],
      ['COMP', 'Computer'],
      ['EVS', 'EVS'],
      ['GK', 'General Knowledge'],
      ['HIN', 'Hindi'],
      ['MATH', 'Math'],
      ['SST', 'Social Science'],
      ['URDU', 'Urdu'],
      ['ENG', 'English'],
      ['ENG-RHY', 'English + Rhymes'],
      ['MATH-TBL', 'Maths Table'],
      ['GK-COMP', 'G.K. + Computer'],
      ['EVS-COMP', 'EVS + Computer'],
      ['HIN-RHY', 'Hindi + Rhymes/Story'],
      ['EVS-GK', 'EVS + G.K.'],
      ['ENG-SPK', 'Spoken English + Grammar'],
    ];
    for (const [code, name] of defaultSubjects) {
      insertSubject.run(code, name);
    }
  }

  // Seed official KGN Academy teacher-wise subject allocation when teachers table is empty
  // Note: accounts are created with PENDING_SETUP hash so login stays blocked until Admin sets each teacher's password.
  const teacherCount = db.prepare(`SELECT COUNT(*) AS cnt FROM teachers`).get() as { cnt: number };
  if (teacherCount.cnt === 0) {
    const teacherRole = db
      .prepare(`SELECT id FROM roles WHERE code = 'TEACHER'`)
      .get() as { id: number } | undefined;
    const currentSession = db
      .prepare(`SELECT id FROM academic_sessions ORDER BY is_current DESC, id DESC LIMIT 1`)
      .get() as { id: number } | undefined;

    if (teacherRole && currentSession) {
      const classRows = db.prepare(`SELECT id, name FROM classes`).all() as Array<{
        id: number;
        name: string;
      }>;
      const classMap = new Map(classRows.map((c) => [c.name.toLowerCase(), c.id]));

      const subjectRows = db
        .prepare(`SELECT id, code, name, default_max_marks, default_passing_marks, is_optional FROM subjects`)
        .all() as Array<{
        id: number;
        code: string;
        name: string;
        default_max_marks: number;
        default_passing_marks: number;
        is_optional: number;
      }>;
      const subjectByCode = new Map(subjectRows.map((s) => [s.code.toUpperCase(), s]));

      const insertUser = db.prepare(
        `INSERT OR IGNORE INTO users (username, full_name, password_hash, role_id, is_active, must_change_password)
         VALUES (?, ?, 'PENDING_SETUP', ?, 1, 1)`
      );
      const getUser = db.prepare(`SELECT id FROM users WHERE username = ?`);
      const insertTeacher = db.prepare(
        `INSERT OR IGNORE INTO teachers (teacher_code, user_id, full_name, qualification, status)
         VALUES (?, ?, ?, '', 'ACTIVE')`
      );
      const getTeacher = db.prepare(`SELECT id FROM teachers WHERE teacher_code = ?`);
      const insertAssign = db.prepare(
        `INSERT OR IGNORE INTO teacher_assignments (teacher_id, subject_id, class_id, section_id, academic_session_id, is_active)
         VALUES (?, ?, ?, NULL, ?, 1)`
      );
      const insertClassSub = db.prepare(
        `INSERT OR IGNORE INTO class_subjects (class_id, subject_id, max_marks, passing_marks, is_optional)
         VALUES (?, ?, ?, ?, ?)`
      );

      const roster: Array<{
        code: string;
        username: string;
        fullName: string;
        allocations: Array<{ subjectCode: string; classes: string[] }>;
      }> = [
        {
          code: 'TCH-001',
          username: 'asrita',
          fullName: 'Asrita',
          allocations: [
            { subjectCode: 'ENG', classes: ['Nursery', 'LKG', 'UKG'] },
            { subjectCode: 'ENG-RHY', classes: ['Nursery', 'LKG', 'UKG'] },
            { subjectCode: 'BK', classes: ['Nursery'] },
          ],
        },
        {
          code: 'TCH-002',
          username: 'chandsekhar',
          fullName: 'Chand Sekhar',
          allocations: [
            { subjectCode: 'MATH', classes: ['Nursery', 'LKG', 'UKG'] },
            { subjectCode: 'MATH-TBL', classes: ['Nursery', 'LKG', 'UKG'] },
            { subjectCode: 'BK', classes: ['LKG'] },
          ],
        },
        {
          code: 'TCH-003',
          username: 'sameed',
          fullName: 'Sameed',
          allocations: [
            { subjectCode: 'HIN', classes: ['Nursery', 'LKG', 'UKG'] },
            { subjectCode: 'GK', classes: ['UKG'] },
            { subjectCode: 'GK-COMP', classes: ['Class 1'] },
            { subjectCode: 'EVS-COMP', classes: ['Class 2', 'Class 3', 'Class 4', 'Class 5'] },
          ],
        },
        {
          code: 'TCH-004',
          username: 'samidansari',
          fullName: 'Samid Ansari',
          allocations: [
            { subjectCode: 'HIN-RHY', classes: ['Nursery', 'LKG', 'UKG'] },
            { subjectCode: 'EVS', classes: ['Class 1'] },
            { subjectCode: 'EVS-GK', classes: ['Class 2', 'Class 3', 'Class 4', 'Class 5'] },
            { subjectCode: 'URDU', classes: ['Class 2', 'Class 3'] },
          ],
        },
        {
          code: 'TCH-005',
          username: 'faizy',
          fullName: 'Faizy',
          allocations: [
            { subjectCode: 'ENG', classes: ['Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5'] },
            { subjectCode: 'ENG-SPK', classes: ['Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5'] },
            { subjectCode: 'URDU', classes: ['Class 4', 'Class 5'] },
          ],
        },
        {
          code: 'TCH-006',
          username: 'asif',
          fullName: 'Asif',
          allocations: [
            { subjectCode: 'MATH', classes: ['Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5'] },
            { subjectCode: 'HIN', classes: ['Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5'] },
            { subjectCode: 'URDU', classes: ['Class 1'] },
          ],
        },
      ];

      for (const entry of roster) {
        insertUser.run(entry.username, entry.fullName, teacherRole.id);
        const uRow = getUser.get(entry.username) as { id: number } | undefined;
        if (!uRow) continue;
        insertTeacher.run(entry.code, uRow.id, entry.fullName);
        const tRow = getTeacher.get(entry.code) as { id: number } | undefined;
        if (!tRow) continue;

        for (const alloc of entry.allocations) {
          const sub = subjectByCode.get(alloc.subjectCode);
          if (!sub) continue;
          for (const clsName of alloc.classes) {
            const cid = classMap.get(clsName.toLowerCase());
            if (!cid) continue;
            insertAssign.run(tRow.id, sub.id, cid, currentSession.id);
            insertClassSub.run(
              cid,
              sub.id,
              sub.default_max_marks,
              sub.default_passing_marks,
              sub.is_optional
            );
          }
        }
      }
    }
  }

  // Seed the 3 standard examination terms (Half-Yearly, Second Exam, Annual) when examinations table is empty
  const examCount = db.prepare(`SELECT COUNT(*) AS cnt FROM examinations`).get() as { cnt: number };
  if (examCount.cnt === 0) {
    const currentSession = db
      .prepare(`SELECT id FROM academic_sessions ORDER BY is_current DESC, id DESC LIMIT 1`)
      .get() as { id: number } | undefined;
    if (currentSession) {
      const insertExam = db.prepare(
        `INSERT OR IGNORE INTO examinations (academic_session_id, exam_type, name, description, status)
         VALUES (?, ?, ?, '', 'OPEN')`
      );
      const classSubjects = db
        .prepare(
          `SELECT cs.class_id, cs.subject_id, cs.max_marks, cs.passing_marks, cs.is_optional
           FROM class_subjects cs
           JOIN subjects s ON s.id = cs.subject_id
           WHERE s.is_archived = 0`
        )
        .all() as Array<{
        class_id: number;
        subject_id: number;
        max_marks: number;
        passing_marks: number;
        is_optional: number;
      }>;
      const insExamSub = db.prepare(
        `INSERT OR IGNORE INTO examination_subjects (examination_id, class_id, subject_id, max_marks, passing_marks, is_optional)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      const defaultExams: Array<['HALF_YEARLY' | 'SECOND_EXAM' | 'ANNUAL', string]> = [
        ['HALF_YEARLY', 'Half-Yearly Examination'],
        ['SECOND_EXAM', 'Second Examination'],
        ['ANNUAL', 'Annual Examination'],
      ];
      for (const [eType, eName] of defaultExams) {
        const info = insertExam.run(currentSession.id, eType, eName);
        const examId = Number(info.lastInsertRowid);
        if (examId > 0) {
          for (const cs of classSubjects) {
            insExamSub.run(
              examId,
              cs.class_id,
              cs.subject_id,
              cs.max_marks,
              cs.passing_marks,
              cs.is_optional
            );
          }
        }
      }
    }
  }

  seedOfficialStudents(db);
}

export function logActivity(params: {
  actorUserId?: number | null;
  actorUsername?: string;
  actorRole?: string;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  summary: string;
  details?: Record<string, unknown> | null;
  ipAddress?: string | null;
}): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO activity_logs (
      actor_user_id, actor_username, actor_role, action, entity_type, entity_id, summary, details_json, ip_address
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.actorUserId ?? null,
    params.actorUsername ?? 'system',
    params.actorRole ?? 'SYSTEM',
    params.action,
    params.entityType,
    params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
    params.summary,
    params.details ? JSON.stringify(params.details) : null,
    params.ipAddress ?? null
  );
}
