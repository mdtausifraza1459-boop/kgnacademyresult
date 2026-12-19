export type RoleCode = 'SUPER_ADMIN' | 'TEACHER' | 'STUDENT';
export type ExamType = 'HALF_YEARLY' | 'SECOND_EXAM' | 'ANNUAL';

export interface AuthUser {
  userId: number;
  username: string;
  fullName: string;
  email: string | null;
  role: RoleCode;
  mustChangePassword: boolean;
  teacherId: number | null;
  studentId: number | null;
}

export interface BrandInfo {
  schoolName: string;
  schoolSubtitle: string;
  schoolAddress: string;
  hasCustomLogo: boolean;
  logoVersion: number;
  currentSessionName?: string;
  studentCount?: number;
  teacherCount?: number;
  classCount?: number;
}

export interface AcademicSession {
  id: number;
  name: string;
  start_date: string | null;
  end_date: string | null;
  is_current: number;
  is_locked: number;
  enrollment_count?: number;
  exam_count?: number;
  created_at: string;
}

export interface SectionRecord {
  id: number;
  class_id: number;
  name: string;
  is_active: number;
}

export interface ClassRecord {
  id: number;
  name: string;
  numeric_order: number;
  description: string;
  is_active: number;
  active_student_count: number;
  total_student_count: number;
  subject_count: number;
  sections: SectionRecord[];
}

export interface StudentRecord {
  id: number;
  student_code: string;
  user_id: number;
  full_name: string;
  admission_number: string;
  current_class_id: number | null;
  current_section_id: number | null;
  current_roll_number: number | null;
  class_name: string | null;
  section_name: string | null;
  date_of_birth: string | null;
  gender: string | null;
  guardian_name: string;
  mother_name?: string;
  guardian_phone: string;
  previous_school?: string;
  admission_date?: string | null;
  address: string;
  status: 'ACTIVE' | 'INACTIVE' | 'ALUMNI';
  username: string;
  account_active: number;
  last_login_at: string | null;
  has_photo: number;
  photo_updated_at?: string | null;
  created_at: string;
}

export interface TeacherAssignmentItem {
  id: number;
  teacher_id: number;
  subject_id: number;
  class_id: number;
  section_id: number | null;
  academic_session_id: number;
  subject_name: string;
  subject_code: string;
  class_name: string;
  class_numeric_order?: number;
  section_name: string | null;
  session_name: string;
  is_current?: number;
  is_locked?: number;
  student_count?: number;
}

export interface TeacherRecord {
  id: number;
  teacher_code: string;
  user_id: number;
  full_name: string;
  qualification: string;
  phone: string;
  email: string;
  address: string;
  status: 'ACTIVE' | 'INACTIVE' | 'REMOVED';
  has_photo: number;
  username: string;
  account_active: number;
  last_login_at: string | null;
  historical_marks_count: number;
  assignments: TeacherAssignmentItem[];
  created_at: string;
}

export interface SubjectRecord {
  id: number;
  code: string;
  name: string;
  default_max_marks: number;
  default_passing_marks: number;
  is_optional: number;
  is_archived: number;
  historical_marks_count: number;
  assignedClasses: Array<{
    id: number;
    class_id: number;
    subject_id: number;
    class_name: string;
    max_marks: number;
    passing_marks: number;
    is_optional: number;
  }>;
  assignedTeachers: Array<{
    id: number;
    teacher_id: number;
    teacher_name: string;
    class_id: number;
    class_name: string;
    session_name: string;
  }>;
}

export interface ExaminationRecord {
  id: number;
  academic_session_id: number;
  session_name: string;
  exam_type: ExamType;
  name: string;
  description: string;
  status: 'OPEN' | 'LOCKED' | 'PUBLISHED';
  published_at: string | null;
  draft_count?: number;
  submitted_count?: number;
  approved_count?: number;
  published_marks_count?: number;
  published_results_count?: number;
}

export interface MarksSheetRow {
  student_id: number;
  roll_number: number;
  section_id: number | null;
  section_name: string | null;
  full_name: string;
  admission_number: string;
  student_code?: string;
  mark_id: number | null;
  max_marks: number;
  passing_marks: number;
  marks_obtained: number | null;
  is_absent: number | null;
  percentage: number | null;
  grade: string | null;
  status: 'NOT_ENTERED' | 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'PUBLISHED';
  remarks: string | null;
  updated_at: string | null;
  entered_by_username?: string | null;
  approved_by_username?: string | null;
}

export interface ReportCardPayload {
  school: {
    name: string;
    subtitle: string;
    address: string;
    phone: string;
    email: string;
    hasCustomLogo: boolean;
    principalTitle: string;
    hasPrincipalSignature: boolean;
  };
  examination: {
    id: number;
    name: string;
    examType: ExamType;
    academicSessionId: number;
    academicSessionName: string;
    status: string;
    publishedAt: string | null;
  };
  student: {
    id: number;
    studentCode: string;
    fullName: string;
    admissionNumber: string;
    classId: number;
    className: string;
    sectionName: string | null;
    rollNumber: number;
    dateOfBirth: string | null;
    gender: string | null;
    guardianName: string;
    guardianPhone: string;
    address: string;
    hasPhoto: boolean;
  };
  subjects: Array<{
    subjectId: number;
    subjectCode: string;
    subjectName: string;
    maxMarks: number;
    passingMarks: number;
    marksObtained: number;
    isAbsent: boolean;
    isOptional: boolean;
    percentage: number;
    grade: string;
    remark: string;
    status: 'PASS' | 'FAIL' | 'ABSENT';
  }>;
  summary: {
    totalMaxMarks: number;
    totalObtainedMarks: number;
    overallPercentage: number;
    finalGrade: string;
    passFailStatus: 'PASS' | 'FAIL';
    meritRank: number | null;
    classTotalRanked: number;
    subjectCount: number;
  };
  gradingScale: Array<{
    grade: string;
    minPercentage: number;
    maxPercentage: number;
    remark: string;
    isPassing: boolean;
  }>;
}

export interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

export interface IdCardTemplateConfig {
  templateVersion?: number;
  headerTitle: string;
  headerSubtitle: string;
  validThru: string;
  idLabel: string;
  principalTitle: string;
  footerText: string;
  defaultAddress: string;
  applyDefaultAddressToAll: boolean;
  headerBg: string;
  headerTextColor: string;
  subtitleColor: string;
  accentColor: string;
  cardBg: string;
  nameColor: string;
  showIdNo: boolean;
  showClassRoll: boolean;
  showBloodGroup: boolean;
  showGuardian: boolean;
  showPhone: boolean;
  showDob: boolean;
  showAddress: boolean;
  showValidThru: boolean;
  showPrincipalSign: boolean;
  showBarcode: boolean;
}

export interface IdCardStudentOverride {
  bloodGroup?: string;
  customSubtitle?: string;
  validThru?: string;
}


