import type { DatabaseSync } from 'node:sqlite';

interface StudentSeedRow {
  className: 'Nursery' | 'LKG' | 'UKG' | 'Class 1';
  admissionNumber: string;
  fullName: string;
  fatherName: string;
}

const OFFICIAL_STUDENT_ROSTER: StudentSeedRow[] = [
  // Nursery (47 students)
  { className: 'Nursery', admissionNumber: '91', fullName: 'HINA PRAWEN', fatherName: 'TARIF HUSSAIN' },
  { className: 'Nursery', admissionNumber: '92', fullName: 'NURE ALAM', fatherName: 'TARIF HUSSAIN' },
  { className: 'Nursery', admissionNumber: '93', fullName: 'OMAIRA KHATUN', fatherName: 'FAIZAN ANSARI' },
  { className: 'Nursery', admissionNumber: '94', fullName: 'ROUNAK KHATUN', fatherName: 'FAIJULLAH ANSARI' },
  { className: 'Nursery', admissionNumber: '125', fullName: 'SAMINA KHATUN', fatherName: 'NAJRUDDIN ANSARI' },
  { className: 'Nursery', admissionNumber: '127', fullName: 'SAHANA KHATUN', fatherName: 'SHAMIM ANSARI' },
  { className: 'Nursery', admissionNumber: '128', fullName: 'ASIYA PRAWEEN', fatherName: 'MAHTAB ANSARI' },
  { className: 'Nursery', admissionNumber: '129', fullName: 'IMRAN ANSARI', fatherName: '' },
  { className: 'Nursery', admissionNumber: '130', fullName: 'SAIF ALI', fatherName: 'SAFIK ANSARI' },
  { className: 'Nursery', admissionNumber: '133', fullName: 'BELAL ANSARI', fatherName: 'ASIR MOHAMMAD ANSARI' },
  { className: 'Nursery', admissionNumber: '134', fullName: 'ABHINANDAN KUMAR', fatherName: 'LALAN RAM' },
  { className: 'Nursery', admissionNumber: '136', fullName: 'NAWAZ RAZA', fatherName: 'MD SAMFARZ ANSARI' },
  { className: 'Nursery', admissionNumber: '137', fullName: 'SAJINA PRAWEEN', fatherName: 'SAFRARAJ ANSARI' },
  { className: 'Nursery', admissionNumber: '138', fullName: 'NAUSHAD ANSARI', fatherName: 'SHABIR ANSARI' },
  { className: 'Nursery', admissionNumber: '139', fullName: 'RIHAN RAZA', fatherName: 'MD NAUSHAD ANSARI' },
  { className: 'Nursery', admissionNumber: '140', fullName: 'NAVINA PRAWEEN', fatherName: 'NAUSHAD ANSARI' },
  { className: 'Nursery', admissionNumber: '141', fullName: 'ATIF RAZA', fatherName: 'SABIR ANSARI' },
  { className: 'Nursery', admissionNumber: '142', fullName: 'RIFAT KHATUN', fatherName: 'OSTAJ ANSARI' },
  { className: 'Nursery', admissionNumber: '145', fullName: 'DANIS RAZA', fatherName: 'NEJABUL ANSARI' },
  { className: 'Nursery', admissionNumber: '146', fullName: 'AFROJ ANSARI', fatherName: '' },
  { className: 'Nursery', admissionNumber: '147', fullName: 'SHAAAD RAZA', fatherName: 'JISHAN ANSARI' },
  { className: 'Nursery', admissionNumber: '148', fullName: 'SHAHBAN ANSARI', fatherName: 'AJMER ANSARI' },
  { className: 'Nursery', admissionNumber: '149', fullName: 'SAJID RAZA', fatherName: 'SARWAR ANSARI' },
  { className: 'Nursery', admissionNumber: '143', fullName: 'SHAHNWAZ', fatherName: 'MD SAJJAD ANSARI' },
  { className: 'Nursery', admissionNumber: '144', fullName: 'TAMEER RAZA', fatherName: 'MUSTAK ANSARI' },
  { className: 'Nursery', admissionNumber: '150', fullName: 'NEHA NAAZ', fatherName: 'MD MURSHID ANSARI' },
  { className: 'Nursery', admissionNumber: '151', fullName: 'NOOR MOHAMMAD ANSARI', fatherName: 'MD MURSHID ANSARI' },
  { className: 'Nursery', admissionNumber: '152', fullName: 'KAASIR ANSARI', fatherName: 'FAIJULLAH ANSARI' },
  { className: 'Nursery', admissionNumber: '164', fullName: 'TRANNUM KHATUN', fatherName: 'NAJIR ANSARI' },
  { className: 'Nursery', admissionNumber: '165', fullName: 'JUNAID RAZA', fatherName: 'GUMBAD ANSARI' },
  { className: 'Nursery', admissionNumber: '166', fullName: 'HASNAT RAZA', fatherName: 'NURSHID ANSARI' },
  { className: 'Nursery', admissionNumber: '167', fullName: 'MD FAIZAN RAZA', fatherName: 'MASUK ANSARI' },
  { className: 'Nursery', admissionNumber: '168', fullName: 'TRANNUM KHATUN', fatherName: 'IQBAL ANSARI' },
  { className: 'Nursery', admissionNumber: '169', fullName: 'AFIFA PRAWEEN', fatherName: 'SADRE ALAM' },
  { className: 'Nursery', admissionNumber: '170', fullName: 'IRFAN ANSARI', fatherName: 'MOJAHID ANSARI' },
  { className: 'Nursery', admissionNumber: '171', fullName: 'SAKINA BANO', fatherName: 'NURSHID ANSARI' },
  { className: 'Nursery', admissionNumber: '172', fullName: 'RUKSAR KHATUN', fatherName: 'MOJASSAM ANSARI' },
  { className: 'Nursery', admissionNumber: '173', fullName: 'SABIHA KHATUN', fatherName: 'MD EJAJ ANSARI' },
  { className: 'Nursery', admissionNumber: '174', fullName: 'MD HASSAN RAZA', fatherName: 'MD RIZWAN ANSARI' },
  { className: 'Nursery', admissionNumber: '175', fullName: 'TOUSIN RAZA', fatherName: 'TOUFIQ ANSARI' },
  { className: 'Nursery', admissionNumber: '176', fullName: 'SARWARE ALAM', fatherName: 'ASHIB ANSARI' },
  { className: 'Nursery', admissionNumber: '197', fullName: 'NAJIYA KHATUN', fatherName: 'SABIR ANSARI' },
  { className: 'Nursery', admissionNumber: '198', fullName: 'AASIYA PRAWEEN', fatherName: 'SARAFUL ANSARI' },
  { className: 'Nursery', admissionNumber: '199', fullName: 'GOUSHIYA NOORI', fatherName: 'SARFUL ANSARI' },
  { className: 'Nursery', admissionNumber: '200', fullName: 'PYARE ALI', fatherName: 'MANSUR ANSARI' },
  { className: 'Nursery', admissionNumber: '201', fullName: 'ALTAF ANSARI', fatherName: 'MUHAB ANSARI' },
  { className: 'Nursery', admissionNumber: '202', fullName: 'AQIB ANSARI', fatherName: '' },

  // LKG (47 students)
  { className: 'LKG', admissionNumber: '001', fullName: 'MAHENOOR', fatherName: 'SADRE ALAM' },
  { className: 'LKG', admissionNumber: '02', fullName: 'ABDUL BASIT RAZA', fatherName: 'MD WASIM AKRAM' },
  { className: 'LKG', admissionNumber: '03', fullName: 'MD ALISHAN', fatherName: 'HAIDAR ANSARI' },
  { className: 'LKG', admissionNumber: '04', fullName: 'WASHIF RAZA', fatherName: 'SHAMIMA ANSARI' },
  { className: 'LKG', admissionNumber: '06', fullName: 'ALTAMSH', fatherName: 'MASROOF ANSARI' },
  { className: 'LKG', admissionNumber: '31', fullName: 'KHAIRUN KHATUN', fatherName: 'ISMIAL ANSARI' },
  { className: 'LKG', admissionNumber: '34', fullName: 'SAYYAD SHAH ANSARI', fatherName: 'TAJ MOHAMMAD ANSARI' },
  { className: 'LKG', admissionNumber: '38', fullName: 'ESRAT NAJ', fatherName: 'RAJAB ALI' },
  { className: 'LKG', admissionNumber: '41', fullName: 'SAKIB RAZA', fatherName: 'GUFRAN ANSARI' },
  { className: 'LKG', admissionNumber: '66', fullName: 'NISHRAT KHATUN', fatherName: 'AIBUL ANSARI' },
  { className: 'LKG', admissionNumber: '68', fullName: 'HAMJALA RAZA', fatherName: 'MD SAFIK ANSARI' },
  { className: 'LKG', admissionNumber: '69', fullName: 'FARHAN ANSARI', fatherName: 'RIZWAN ANSARI' },
  { className: 'LKG', admissionNumber: '70', fullName: 'MOHAMMAD RAZA', fatherName: 'IMRAN ANSARI' },
  { className: 'LKG', admissionNumber: '71', fullName: 'NEJAT ANSARI', fatherName: 'FAIZAN ANSARI' },
  { className: 'LKG', admissionNumber: '72', fullName: 'AFREEN KHATUN', fatherName: 'NAWAB ANSARI' },
  { className: 'LKG', admissionNumber: '73', fullName: 'AALIYA PRAWEEN', fatherName: 'TAJUDDIN ANSARI' },
  { className: 'LKG', admissionNumber: '74', fullName: 'AMAN RAZA', fatherName: 'NASIM ANSARI' },
  { className: 'LKG', admissionNumber: '75', fullName: 'TOFHA NOOR', fatherName: 'JAHID ANSARI' },
  { className: 'LKG', admissionNumber: '76', fullName: 'SABBU KHATUN', fatherName: 'JAHID ANSARI' },
  { className: 'LKG', admissionNumber: '77', fullName: 'SUNAINA KHATUN', fatherName: 'TAJMUDDIN ANSARI' },
  { className: 'LKG', admissionNumber: '78', fullName: 'ALFIYA NAAZ', fatherName: 'MD SAIF RAZA' },
  { className: 'LKG', admissionNumber: '79', fullName: 'UMULKHAIRA FATMA', fatherName: 'SHABE ALAM' },
  { className: 'LKG', admissionNumber: '80', fullName: 'MAHINOOR', fatherName: 'SAIMUL ANSARI' },
  { className: 'LKG', admissionNumber: '177', fullName: 'TAMIM ANSARI', fatherName: 'TAUFIQ ANSARI' },
  { className: 'LKG', admissionNumber: '178', fullName: 'IRSHAD ANSARI', fatherName: 'ASIK ANSARI' },
  { className: 'LKG', admissionNumber: '179', fullName: 'AKASH BHUIYA', fatherName: 'DHARMENDRA BHUIYA' },
  { className: 'LKG', admissionNumber: '180', fullName: 'ANISHA KHATUN', fatherName: 'TABREJ ANSARI' },
  { className: 'LKG', admissionNumber: '181', fullName: 'UMAIR RAZA', fatherName: 'AURANGJEB ANSARI' },
  { className: 'LKG', admissionNumber: '182', fullName: 'FARJANA KHATUN', fatherName: 'MASUK ANSARI' },
  { className: 'LKG', admissionNumber: '183', fullName: 'NURI SABA', fatherName: 'KHUSHBUDIN ANSARI' },
  { className: 'LKG', admissionNumber: '184', fullName: 'GAFRAN ANSARI', fatherName: 'INTIJAR ANSARI' },
  { className: 'LKG', admissionNumber: '195', fullName: 'ABULESH ANSARI', fatherName: 'KAUSAHR ANSARI' },
  { className: 'LKG', admissionNumber: '203', fullName: 'CHANDANI KUMARI', fatherName: 'SITA RAM BHUIYAN' },
  { className: 'LKG', admissionNumber: '204', fullName: 'FAIZAN ANSARI', fatherName: 'IBRUL ANSARI' },
  { className: 'LKG', admissionNumber: '205', fullName: 'AMBIYA KHATOON', fatherName: 'JAMI AKHTAR ANSARI' },
  { className: 'LKG', admissionNumber: '206', fullName: 'FARHAN AKHATAR', fatherName: 'MUNASIR ANSARI' },
  { className: 'LKG', admissionNumber: '207', fullName: 'NASIHA PRAWEEN', fatherName: 'IJRAIL ANSARI' },
  { className: 'LKG', admissionNumber: '208', fullName: 'MD GULAM MUSTAFA', fatherName: 'IJRAIL ANSARI' },
  { className: 'LKG', admissionNumber: '209', fullName: 'MD ADNAN ALAM', fatherName: 'SAIMUL ANSARI' },
  { className: 'LKG', admissionNumber: '210', fullName: 'KASIF ANSARI', fatherName: 'MD MONIF ANSARI' },
  { className: 'LKG', admissionNumber: '211', fullName: 'SABBU NOORI', fatherName: 'NAJRUDDIN ANSARI' },
  { className: 'LKG', admissionNumber: '212', fullName: 'ALFIYA NAAZ', fatherName: 'MD SAIF ALI' },
  { className: 'LKG', admissionNumber: '213', fullName: 'JAINAB PRAWEEN', fatherName: 'RAJIULLAH ANSARI' },
  { className: 'LKG', admissionNumber: '214', fullName: 'JINAT PRAWEEN', fatherName: 'MD FAIZ ANSARI' },
  { className: 'LKG', admissionNumber: '215', fullName: 'NOOR SABBA', fatherName: 'TOUFIQ ANSARI' },
  { className: 'LKG', admissionNumber: '216', fullName: 'ZISHAN RAZA', fatherName: 'SHAMSHER ALAM' },
  { className: 'LKG', admissionNumber: '217', fullName: 'RUKAIYA PRAWEEN', fatherName: 'SARWAR ANSARI' },

  // UKG (38 students)
  { className: 'UKG', admissionNumber: '13', fullName: 'JINNAT PRAWEEN', fatherName: 'MD FAIZ ANSARI' },
  { className: 'UKG', admissionNumber: '39', fullName: 'JASMIN KHATUN', fatherName: 'TAJMUDDIN ANSARI' },
  { className: 'UKG', admissionNumber: '42', fullName: 'NUJHAT FATMA', fatherName: 'AHSAN ANSARI' },
  { className: 'UKG', admissionNumber: '43', fullName: 'SHAMMA KHATOON', fatherName: 'MD IMRAN ANSRI' },
  { className: 'UKG', admissionNumber: '44', fullName: 'SOGRA KHATUN', fatherName: 'SHAHID RAZA' },
  { className: 'UKG', admissionNumber: '46', fullName: 'AYAN RAZA', fatherName: 'MUMTAJ ANSARI' },
  { className: 'UKG', admissionNumber: '47', fullName: 'SAKIB ANSARI', fatherName: 'IBRUL ANSARI' },
  { className: 'UKG', admissionNumber: '48', fullName: 'NUMAN RAZA', fatherName: 'SAMIULLAH ANSARI' },
  { className: 'UKG', admissionNumber: '49', fullName: 'KHADIJA KHATUN', fatherName: 'ISMAIL ANSARI' },
  { className: 'UKG', admissionNumber: '50', fullName: 'SAKLAIN RAZA', fatherName: 'HABIBI ANSARI' },
  { className: 'UKG', admissionNumber: '51', fullName: 'HASIM RAZA ANSARI', fatherName: 'MD MONIF ANSARI' },
  { className: 'UKG', admissionNumber: '52', fullName: 'FAKHRE ALAM', fatherName: 'MOBIN ANSARI' },
  { className: 'UKG', admissionNumber: '53', fullName: 'MD NABUAT ANSARI', fatherName: 'JAMIL AKHTAR ANSARI' },
  { className: 'UKG', admissionNumber: '54', fullName: 'ASMA KHATUN', fatherName: 'IMAMUL ANSARI' },
  { className: 'UKG', admissionNumber: '55', fullName: 'RUKSAR KHATUN', fatherName: 'JAMIL AKHTAR' },
  { className: 'UKG', admissionNumber: '56', fullName: 'SAHIL ANSARI', fatherName: 'HAIDAR ANSARI' },
  { className: 'UKG', admissionNumber: '57', fullName: 'HINA ANJUM', fatherName: 'SAIDUL ANSARI' },
  { className: 'UKG', admissionNumber: '58', fullName: 'GULAM GAUS', fatherName: 'GOLDEN ANSARI' },
  { className: 'UKG', admissionNumber: '59', fullName: 'RABIYA KHATUN', fatherName: 'NAJRUDDIN ANSARI' },
  { className: 'UKG', admissionNumber: '60', fullName: 'SAIRA BANO', fatherName: 'SHAMIM ANSARI' },
  { className: 'UKG', admissionNumber: '64', fullName: 'TABANA KHATUN', fatherName: 'NOOR MUHAMMAD ANSARI' },
  { className: 'UKG', admissionNumber: '111', fullName: 'SABANA KHATUN', fatherName: 'AYUB ANSARI' },
  { className: 'UKG', admissionNumber: '112', fullName: 'NAZIA KHATUN', fatherName: 'SHABBIR ANSARI' },
  { className: 'UKG', admissionNumber: '113', fullName: 'TAUSIF ANSARI', fatherName: 'MD ISRAT ANSARI' },
  { className: 'UKG', admissionNumber: '114', fullName: 'AARIF RAZA', fatherName: 'EADU ANSARI' },
  { className: 'UKG', admissionNumber: '115', fullName: 'SANA PRAWEEN', fatherName: 'AKLIM ANSARI' },
  { className: 'UKG', admissionNumber: '116', fullName: 'RAZIYA KHATUN', fatherName: 'JAMRUDDDIN ANSARI' },
  { className: 'UKG', admissionNumber: '117', fullName: 'SAIF RAZA', fatherName: 'SARWAR ANSARI' },
  { className: 'UKG', admissionNumber: '131', fullName: 'MAHMUD RAZA', fatherName: 'JAHID ANSARI' },
  { className: 'UKG', admissionNumber: '132', fullName: 'WARIS RAZA', fatherName: 'ALIM ANSARI' },
  { className: 'UKG', admissionNumber: '185', fullName: 'SHIVAM KUMAR', fatherName: 'RAJESH KUMAR' },
  { className: 'UKG', admissionNumber: '186', fullName: 'REHANA KHATUN', fatherName: 'MASUK ANSARI' },
  { className: 'UKG', admissionNumber: '187', fullName: 'SAKINA KHATUN', fatherName: 'OSTAJ ANSARI' },
  { className: 'UKG', admissionNumber: '188', fullName: 'SHABNAM KHATUN', fatherName: 'ASHIK ANSARI' },
  { className: 'UKG', admissionNumber: '189', fullName: 'AFREEN PRAWEEN', fatherName: 'RAEES KOUSAR' },
  { className: 'UKG', admissionNumber: '190', fullName: 'ASHRIN KHATUN', fatherName: 'RAEES KAUSAR' },
  { className: 'UKG', admissionNumber: '193', fullName: 'INTAF ANSARI', fatherName: 'MUHAB ANSARI' },
  { className: 'UKG', admissionNumber: '194', fullName: 'SARIYAM KHATOON', fatherName: '' },

  // Class 1 (24 students)
  { className: 'Class 1', admissionNumber: '32', fullName: 'NURAISHA KAHTUN', fatherName: 'MAJBUL ANSARI' },
  { className: 'Class 1', admissionNumber: '33', fullName: 'KASHIF RAZA', fatherName: 'SADDAM ANSARI' },
  { className: 'Class 1', admissionNumber: '37', fullName: 'MUNNI KHATUN', fatherName: 'FIROZ ANSARI' },
  { className: 'Class 1', admissionNumber: '45', fullName: 'SAJAN BANO', fatherName: 'MANSUR ANSARI' },
  { className: 'Class 1', admissionNumber: '67', fullName: 'SAIBA KHATUN', fatherName: 'SHAUKAT ANSARI' },
  { className: 'Class 1', admissionNumber: '98', fullName: 'MUSKAN ANSARI', fatherName: '' },
  { className: 'Class 1', admissionNumber: '100', fullName: 'NOORI FATMA', fatherName: 'MANSUR ANSARI' },
  { className: 'Class 1', admissionNumber: '101', fullName: 'HALIMA KHATUN', fatherName: '' },
  { className: 'Class 1', admissionNumber: '102', fullName: 'KHUSNUMA KHATUN', fatherName: 'MUSTAK ANSARI' },
  { className: 'Class 1', admissionNumber: '103', fullName: 'NAWAJISH ANSARI', fatherName: 'SABIR ANSARI' },
  { className: 'Class 1', admissionNumber: '104', fullName: 'NUSRAT KHATUN', fatherName: '' },
  { className: 'Class 1', admissionNumber: '105', fullName: 'SHIFA FATMA', fatherName: '' },
  { className: 'Class 1', admissionNumber: '106', fullName: 'AFROZ ANSARI', fatherName: '' },
  { className: 'Class 1', admissionNumber: '107', fullName: 'EHSAN ASNARI', fatherName: '' },
  { className: 'Class 1', admissionNumber: '108', fullName: 'ASMAD ANSARI', fatherName: '' },
  { className: 'Class 1', admissionNumber: '126', fullName: 'ROKSAR KHATUN', fatherName: '' },
  { className: 'Class 1', admissionNumber: '153', fullName: 'GOUSHUYA KAHTUN', fatherName: '' },
  { className: 'Class 1', admissionNumber: '155', fullName: 'TANBEER ANSARI', fatherName: '' },
  { className: 'Class 1', admissionNumber: '156', fullName: 'TAYYAB ANSARI', fatherName: '' },
  { className: 'Class 1', admissionNumber: '157', fullName: 'ASMIAN KHATUN', fatherName: '' },
  { className: 'Class 1', admissionNumber: '162', fullName: 'ISRAR ANSARI', fatherName: '' },
  { className: 'Class 1', admissionNumber: '163', fullName: 'LADLE HASAN', fatherName: 'MANSUR ANSARI' },
  { className: 'Class 1', admissionNumber: '191', fullName: 'TAMIM ANSARI', fatherName: '' },
  { className: 'Class 1', admissionNumber: '192', fullName: 'CHAND RAZA', fatherName: '' },
];

/**
 * Seeds official KGN Academy Nursery, LKG, UKG, and Class 1 student rosters
 * when the database has no students yet. Accounts use PENDING_SETUP so login
 * remains locked until Admin assigns passwords via Reset PW.
 */
export function seedOfficialStudents(db: DatabaseSync): void {
  const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM students`).get() as { cnt: number };
  const seededRow = db
    .prepare(`SELECT value FROM school_settings WHERE key = 'students_roster_seeded_v1'`)
    .get() as { value: string } | undefined;

  if (countRow.cnt > 0 || seededRow?.value === '1') {
    return;
  }

  const studentRole = db
    .prepare(`SELECT id FROM roles WHERE code = 'STUDENT'`)
    .get() as { id: number } | undefined;
  const currentSession = db
    .prepare(`SELECT id FROM academic_sessions ORDER BY is_current DESC, id DESC LIMIT 1`)
    .get() as { id: number } | undefined;

  if (!studentRole || !currentSession) {
    return;
  }

  const classRows = db.prepare(`SELECT id, name FROM classes`).all() as Array<{
    id: number;
    name: string;
  }>;
  const classMap = new Map(classRows.map((c) => [c.name.toLowerCase(), c.id]));

  const checkAdm = db.prepare(`SELECT id FROM students WHERE lower(admission_number) = lower(?)`);
  const checkUser = db.prepare(`SELECT id FROM users WHERE lower(username) = lower(?)`);
  const insertUser = db.prepare(
    `INSERT INTO users (username, email, full_name, password_hash, role_id, is_active, must_change_password)
     VALUES (?, NULL, ?, 'PENDING_SETUP', ?, 1, 1)`
  );
  const insertStudent = db.prepare(
    `INSERT INTO students (
      student_code, user_id, full_name, admission_number, current_class_id,
      current_section_id, current_roll_number, guardian_name, admission_date, status
     ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, '2026-04-01', 'ACTIVE')`
  );
  const insertEnrollment = db.prepare(
    `INSERT INTO student_enrollments (
      student_id, academic_session_id, class_id, section_id, roll_number, status
     ) VALUES (?, ?, ?, NULL, ?, 'ENROLLED')`
  );

  const rollByClass = new Map<number, number>();
  let codeSeq = 0;

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const row of OFFICIAL_STUDENT_ROSTER) {
      const classId = classMap.get(row.className.toLowerCase());
      if (!classId) continue;

      const username = `kgn${row.admissionNumber}`;
      if (checkAdm.get(row.admissionNumber) || checkUser.get(username)) {
        continue;
      }

      const rollNumber = (rollByClass.get(classId) ?? 0) + 1;
      rollByClass.set(classId, rollNumber);

      codeSeq += 1;
      const studentCode = `STD-${String(codeSeq).padStart(3, '0')}`;

      const uRes = insertUser.run(username, row.fullName, studentRole.id);
      const userId = Number(uRes.lastInsertRowid);

      const sRes = insertStudent.run(
        studentCode,
        userId,
        row.fullName,
        row.admissionNumber,
        classId,
        rollNumber,
        row.fatherName
      );
      const studentId = Number(sRes.lastInsertRowid);

      insertEnrollment.run(studentId, currentSession.id, classId, rollNumber);
    }

    db.prepare(
      `INSERT INTO school_settings (key, value)
       VALUES ('students_roster_seeded_v1', '1')
       ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')`
    ).run();

    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}
