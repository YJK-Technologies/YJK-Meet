import { NORMALIZED_API_URL } from '../apiConfig';
import type {
  AcceptAppointmentResponse,
  Appointment,
  CreateAppointmentPayload,
} from '../types';

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof data?.error === 'string' && data.error
        ? data.error
        : `Request failed with status ${response.status}`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchAppointments(): Promise<Appointment[]> {
  const response = await fetch(`${NORMALIZED_API_URL}/api/appointments`);
  const data = await parseJsonOrThrow<{ appointments: Appointment[] }>(response);
  return data.appointments;
}

export async function fetchAppointmentByRoom(roomId: string): Promise<Appointment> {
  const response = await fetch(
    `${NORMALIZED_API_URL}/api/appointments/room/${encodeURIComponent(roomId)}`
  );
  const data = await parseJsonOrThrow<{ appointment: Appointment }>(response);
  return data.appointment;
}

export async function createAppointment(
  payload: CreateAppointmentPayload
): Promise<Appointment> {
  const response = await fetch(`${NORMALIZED_API_URL}/api/appointments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{ appointment: Appointment }>(response);
  return data.appointment;
}

export async function acceptAppointment(
  id: string
): Promise<AcceptAppointmentResponse> {
  const response = await fetch(
    `${NORMALIZED_API_URL}/api/appointments/${encodeURIComponent(id)}/accept`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }
  );
  return parseJsonOrThrow<AcceptAppointmentResponse>(response);
}
