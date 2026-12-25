// BookingPage.tsx
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, CheckCircle2, Clock, Video } from 'lucide-react';
import { createAppointment } from '../lib/api';
import type { Appointment } from '../types';

const STUDIO_IMAGE_PATH = `${process.env.PUBLIC_URL || ''}/images/consultation_studio_space.jpg`;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getTodayDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function validateMultipleEmails(raw: string): {
  validEmails: string[];
  invalidEmails: string[];
} {
  const parts = raw
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const validEmails: string[] = [];
  const invalidEmails: string[] = [];

  for (const item of parts) {
    if (!EMAIL_REGEX.test(item)) {
      invalidEmails.push(item);
    } else {
      const lower = item.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        validEmails.push(item);
      }
    }
  }

  return { validEmails, invalidEmails };
}

export function BookingPage() {
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [date, setDate] = useState(getTodayDateString());
  const [time, setTime] = useState('10:00');
  const [description, setDescription] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedAppointment, setConfirmedAppointment] =
    useState<Appointment | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (
      !fullName.trim() ||
      !mobileNumber.trim() ||
      !email.trim() ||
      !date ||
      !time
    ) {
      setError('Please complete all required fields before submitting.');
      return;
    }

    const { validEmails, invalidEmails } = validateMultipleEmails(email);
    if (invalidEmails.length > 0) {
      setError(
        `Invalid email address${
          invalidEmails.length > 1 ? 'es' : ''
        }: ${invalidEmails.join(', ')}`
      );
      return;
    }
    if (validEmails.length === 0) {
      setError('Please enter at least one valid email address.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await createAppointment({
        fullName: fullName.trim(),
        mobileNumber: mobileNumber.trim(),
        email: validEmails.join(', '),
        date,
        time,
        description: description.trim(),
      });
      setConfirmedAppointment(created);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to submit your appointment. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setConfirmedAppointment(null);
    setFullName('');
    setMobileNumber('');
    setEmail('');
    setDate(getTodayDateString());
    setTime('10:00');
    setDescription('');
    setError(null);
  };

  return (
    <main className="max-w-6xl mx-auto px-6 py-10 lg:py-14">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
        <section className="lg:col-span-5 flex flex-col justify-between gap-8">
          <div className="space-y-4">
            <p className="text-xs font-semibold tracking-wide text-blue-600">
              Direct Video Consultations
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight [text-wrap:balance]">
              Schedule a private video session in seconds.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-md">
              Request an appointment time that works for you. Once approved by
              the host, personalized YJK Meet room links arrive by email—no
              downloads or external apps required.
            </p>
          </div>

          <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100 aspect-[4/3]">
            {!imageFailed ? (
              <img
                src={STUDIO_IMAGE_PATH}
                alt="YJK Meet minimalist consultation studio"
                referrerPolicy="no-referrer"
                onError={() => setImageFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 bg-gradient-to-br from-slate-100 to-slate-200 text-slate-600">
                <Video className="w-8 h-8 text-blue-600" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-700">
                  YJK Meet Private Video Room
                </p>
              </div>
            )}
          </div>

          <div className="border-t border-slate-200 pt-6 grid grid-cols-1 gap-4 text-sm">
            <div className="flex items-baseline justify-between gap-4">
              <span className="font-semibold text-slate-900">
                01. Request a Slot
              </span>
              <span className="text-slate-500 text-right">
                Pick date, time, and add one or more emails
              </span>
            </div>
            <div className="border-t border-slate-100 pt-3 flex items-baseline justify-between gap-4">
              <span className="font-semibold text-slate-900">
                02. Host Confirmation
              </span>
              <span className="text-slate-500 text-right">
                Personalized YJK room links emailed to every attendee
              </span>
            </div>
            <div className="border-t border-slate-100 pt-3 flex items-baseline justify-between gap-4">
              <span className="font-semibold text-slate-900">
                03. Live Browser Call
              </span>
              <span className="text-slate-500 text-right">
                Encrypted peer-to-peer WebRTC audio & video
              </span>
            </div>
          </div>
        </section>

        <section className="lg:col-span-7 flex">
          <div className="w-full bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-center">
            {confirmedAppointment ? (
              <div className="space-y-6">
                <div className="flex items-start gap-4">
                  <div className="w-11 h-11 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                    <CheckCircle2
                      className="w-6 h-6 text-emerald-600"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="space-y-1">
                    <h2 className="font-display text-2xl font-bold text-slate-900">
                      Appointment Request Confirmed
                    </h2>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      Thank you,{' '}
                      <span className="font-semibold text-slate-900">
                        {confirmedAppointment.fullName}
                      </span>
                      . As soon as the host accepts it, personalized meeting
                      links will be delivered to{' '}
                      <span className="font-medium text-slate-900">
                        {confirmedAppointment.email}
                      </span>
                      .
                    </p>
                  </div>
                </div>

                <div className="border-t border-b border-slate-200 py-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-xs font-medium text-slate-500">
                      Booking Reference
                    </p>
                    <p className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {confirmedAppointment.id.slice(0, 8).toUpperCase()}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-slate-500">
                      Current Status
                    </p>
                    <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-amber-700">
                      <Clock className="w-4 h-4" aria-hidden="true" />
                      <span>{confirmedAppointment.status}</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-slate-500">
                      Scheduled Date
                    </p>
                    <p className="mt-1 font-mono text-sm font-medium text-slate-900 tabular-nums">
                      {confirmedAppointment.date}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-slate-500">
                      Scheduled Time
                    </p>
                    <p className="mt-1 font-mono text-sm font-medium text-slate-900 tabular-nums">
                      {confirmedAppointment.time}
                    </p>
                  </div>
                  {confirmedAppointment.description && (
                    <div className="sm:col-span-2">
                      <p className="text-xs font-medium text-slate-500">
                        Topic / Notes
                      </p>
                      <p className="mt-1 text-sm text-slate-700">
                        {confirmedAppointment.description}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="px-4 py-2.5 text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Book Another Appointment
                  </button>
                  <Link
                    to="/admin"
                    className="px-4 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Open Admin Scheduler
                  </Link>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5" noValidate>
                <div className="space-y-1 border-b border-slate-100 pb-4">
                  <h2 className="font-display text-xl font-bold text-slate-900">
                    Book an Appointment
                  </h2>
                  <p className="text-sm text-slate-500">
                    Complete your contact details and preferred time below.
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                  >
                    {error}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="fullName"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Full Name <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="fullName"
                      name="fullName"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Alex Morgan"
                      className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="mobileNumber"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Mobile Number <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="mobileNumber"
                      name="mobileNumber"
                      type="tel"
                      required
                      value={mobileNumber}
                      onChange={(e) => setMobileNumber(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="email"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Email Address <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="email"
                      name="email"
                      type="text"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="user1@gmail.com, user2@gmail.com"
                      className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Separate multiple emails with a comma (,)
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="date"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Preferred Date <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="date"
                      name="date"
                      type="date"
                      required
                      min={getTodayDateString()}
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="time"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Preferred Time <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="time"
                      name="time"
                      type="time"
                      required
                      value={time}
                      onChange={(e) => setTime(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="description"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Description / Meeting Agenda
                    </label>
                    <textarea
                      id="description"
                      name="description"
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Briefly describe what you would like to discuss during the video meeting..."
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 resize-y"
                    />
                  </div>
                </div>

                <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <p className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                    <Calendar
                      className="w-3.5 h-3.5 text-slate-400"
                      aria-hidden="true"
                    />
                    <span>Meeting links sent upon host confirmation</span>
                  </p>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
                  >
                    {submitting ? 'Submitting Request...' : 'Request Appointment'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}