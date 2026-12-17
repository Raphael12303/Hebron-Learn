export const COLLEGES_AND_DEPARTMENTS = [
  {
    college: 'College of Engineering (CoE)',
    departments: [
      'Chemical Engineering',
      'Civil Engineering',
      'Computer Engineering',
      'Electrical and Electronics Engineering',
      'Information and Communication Engineering',
      'Mechanical Engineering',
      'Petroleum Engineering',
    ],
  },
  {
    college: 'College of Science and Technology (CST)',
    departments: [
      'Architecture',
      'Biochemistry & Molecular Biology',
      'Applied Biology and Biotechnology',
      'Microbiology',
      'Building Technology',
      'Industrial Chemistry',
      'Computer Science',
      'Management Information Systems (MIS)',
      'Estate Management',
      'Industrial Mathematics',
      'Industrial Physics',
    ],
  },
  {
    college: 'College of Management and Social Sciences (CMSS)',
    departments: [
      'Accounting',
      'Banking and Finance',
      'Business Administration',
      'Entrepreneurship',
      'Industrial Relations and Human Resource Management',
      'Marketing',
      'Economics',
      'Demography and Social Statistics',
      'Mass Communication',
      'Sociology',
    ],
  },
  {
    college: 'College of Leadership and Development Studies (CLDS)',
    departments: [
      'English',
      'French',
      'International Relations',
      'Policy and Strategic Studies',
      'Political Science',
      'Psychology',
      'Leadership Studies',
    ],
  },
] as const;

export const COLLEGES = COLLEGES_AND_DEPARTMENTS.map((c) => c.college);

export const DEPARTMENTS = COLLEGES_AND_DEPARTMENTS.flatMap((c) => [...c.departments]);

export function getCollegeForDepartment(department: string): string {
  if (department === 'General') return 'General';
  for (const entry of COLLEGES_AND_DEPARTMENTS) {
    if ((entry.departments as readonly string[]).includes(department)) {
      return entry.college;
    }
  }
  return 'General';
}

export const HALLS = [
  'Paul',
  'Peter',
  'Mary',
  'Deborah',
  'John',
  'Daniel',
  'Lydia',
  'Esther',
  'Joseph',
  'Joshua',
] as const;

export const VENUES = [
  'CAF 1',
  'CAF 2',
  'Library',
  'Your Room',
  'Custom Room',
] as const;

export const LEVELS = [100, 200, 300, 400, 500] as const;

export const DAYS_OF_WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export const HOURLY_SLOTS = [
  '08:00',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
  '18:00',
  '19:00',
  '20:00',
] as const;

export const MAX_HOURLY_RATE = 3000;
export const PAYMENT_WINDOW_MINUTES = 30;
export const ALLOWED_EMAIL_DOMAIN = '@stu.cu.edu.ng';

export const BANK_TRANSFER_DETAILS = {
  bankName: 'Access Bank',
  accountNumber: '18199907742',
  accountName: 'Hebron Learn Campus Escrow',
} as const;

export type UserRole = 'student' | 'tutor' | 'admin';
export type AdminTier = 'main' | 'sub';

export type AppointmentStatus =
  | 'awaiting_tutor'
  | 'awaiting_payment'
  | 'confirmed'
  | 'declined'
  | 'expired';

export type WeeklyAvailability = Record<string, string[]>;

export interface UserProfile {
  id: number;
  username: string;
  fullName: string;
  email: string;
  role: UserRole;
  adminTier: AdminTier | null;
  regNumber: string;
  department: string;
  level: number;
  hall: string;
  roomNumber: string;
  isVerified: boolean;
  hasTutorProfile: boolean;
  tutorProfileId: number | null;
}

export interface TutorCardData {
  id: number;
  userId: number;
  username: string;
  fullName: string;
  email: string;
  department: string;
  level: number;
  hall: string;
  bio: string;
  hourlyRate: number;
  courses: string[];
  weeklyAvailability: WeeklyAvailability;
  photoData: string | null;
  avgRating: number;
  reviewCount: number;
  isActive: boolean;
}

export interface ReviewItem {
  id: number;
  appointmentId: number | null;
  studentName: string;
  studentHall: string;
  rating: number;
  comment: string;
  courseCode: string;
  createdAt: string;
}

export interface TransactionData {
  id: number;
  appointmentId: number | null;
  reference: string;
  virtualAccountNumber: string;
  virtualBankName: string;
  virtualAccountName: string;
  expectedAmount: number;
  paidAmount: number;
  status: 'pending' | 'success' | 'failed' | 'expired';
  gatewayProvider: string;
  webhookSignatureValid: boolean;
  studentPaidAt: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

export interface AppointmentItem {
  id: number;
  bookingRef: string;
  studentId: number;
  studentName: string;
  studentEmail: string;
  studentHall: string;
  studentRoom: string;
  studentDepartment: string;
  tutorId: number;
  tutorName: string;
  tutorEmail: string;
  tutorHall: string;
  tutorDepartment: string;
  tutorPhoto: string | null;
  courseCode: string;
  venue: string;
  customVenueDetail: string | null;
  sessionDate: string;
  timeSlots: string[];
  durationHours: number;
  hourlyRateSnapshot: number;
  totalCost: number;
  status: AppointmentStatus;
  paymentDeadline: string | null;
  notes: string | null;
  createdAt: string;
  transaction: TransactionData | null;
  hasReview: boolean;
  reviewRating?: number;
}

export interface CourseItem {
  id: number;
  college: string;
  department: string;
  courseCode: string;
  courseTitle: string;
  level: number;
}

export interface TutorApplicationItem {
  id: number;
  userId: number;
  username: string;
  fullName: string;
  email: string;
  department: string;
  level: number;
  hall: string;
  bio: string;
  hourlyRate: number;
  courses: string[];
  weeklyAvailability: WeeklyAvailability;
  photoData: string | null;
  status: 'pending' | 'approved' | 'rejected';
  reviewerNote: string | null;
  createdAt: string;
}
