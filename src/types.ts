//types.ts
export interface AttendanceEntry {
  id: string;
  name: string;
  role: 'host' | 'guest';
  email?: string;
  joinedAt: string;
  leftAt: string;
  durationSeconds: number;
}

export interface Appointment {
  id: string;
  fullName: string;
  mobileNumber: string;
  email: string;
  emails?: string[];
  date: string;
  time: string;
  description: string;
  status: 'Pending' | 'Accepted';
  roomId: string | null;
  meetingLink: string | null;
  userJoined: boolean;
  userWaiting?: boolean;
  hasJoinedOnce?: boolean;
  meetingExpired?: boolean;
  meetingStartedAt?: string | null;
  meetingEndedAt?: string | null;
  overallDurationSeconds?: number;
  attendanceLog?: AttendanceEntry[];
  createdAt: string;
  acceptedAt: string | null;
}

export interface WaitingParticipant {
  socketId: string;
  roomId: string;
  name: string;
  email?: string;
  requestedAt: string;
}

export interface NotificationChannelResult {
  channel: 'email' | 'whatsapp';
  status: 'sent' | 'skipped' | 'failed';
  detail: string;
}

export interface NotificationSummary {
  email: NotificationChannelResult;
  whatsapp: NotificationChannelResult;
}

export interface CreateAppointmentPayload {
  fullName: string;
  mobileNumber: string;
  email: string;
  date: string;
  time: string;
  description: string;
}

export interface AcceptAppointmentResponse {
  appointment: Appointment;
  notifications: NotificationSummary | null;
  emailSent?: boolean;
}