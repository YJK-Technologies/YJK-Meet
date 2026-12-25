// AdminDashboard.tsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Calendar,
  Check,
  CheckCircle2,
  CircleDashed,
  Clock,
  Copy,
  ExternalLink,
  History,
  Lock,
  LogOut,
  Search,
  Video,
  X,
} from 'lucide-react';
import { acceptAppointment, fetchAppointments } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { Appointment, NotificationSummary } from '../types';

type StatusFilter = 'All' | 'Pending' | 'Accepted' | 'Live';

interface AcceptFeedback {
  appointmentId: string;
  fullName: string;
  email: string;
  meetingLink: string;
  emailSent: boolean;
  notifications: NotificationSummary | null;
}

function formatDurationReadable(totalSeconds?: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds || 0));
  if (secs === 0) return '0s';
  const hrs = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const rem = secs % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${rem}s`;
  if (mins > 0) return `${mins}m ${rem}s`;
  return `${rem}s`;
}

function formatTimeShort(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function AdminDashboard() {
  const navigate = useNavigate();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<AcceptFeedback | null>(null);
  const [selectedLogAppointment, setSelectedLogAppointment] =
    useState<Appointment | null>(null);

  const loadAppointments = useCallback(async () => {
    setError(null);
    try {
      const list = await fetchAppointments();
      setAppointments(list);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load appointments.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAppointments();

    const socket = getSocket();

    const joinAdminRoom = () => {
      socket.emit('join-admin');
    };

    if (socket.connected) {
      joinAdminRoom();
    }
    socket.on('connect', joinAdminRoom);

    const handleCreated = (created: Appointment) => {
      setAppointments((prev) => {
        if (prev.some((item) => item.id === created.id)) {
          return prev;
        }
        return [created, ...prev];
      });
    };

    const handleUpdated = (updated: Appointment) => {
      setAppointments((prev) => {
        const exists = prev.some((item) => item.id === updated.id);
        if (!exists) {
          return [updated, ...prev];
        }
        return prev.map((item) => (item.id === updated.id ? updated : item));
      });
      setSelectedLogAppointment((curr) =>
        curr && curr.id === updated.id ? updated : curr
      );
    };

    socket.on('appointment-created', handleCreated);
    socket.on('appointment-status-updated', handleUpdated);

    return () => {
      socket.off('connect', joinAdminRoom);
      socket.off('appointment-created', handleCreated);
      socket.off('appointment-status-updated', handleUpdated);
    };
  }, [loadAppointments]);

  const handleAccept = async (appointment: Appointment) => {
    setAcceptingId(appointment.id);
    setError(null);
    try {
      const result = await acceptAppointment(appointment.id);
      setAppointments((prev) =>
        prev.map((item) =>
          item.id === result.appointment.id ? result.appointment : item
        )
      );
      if (result.appointment.meetingLink) {
        setFeedback({
          appointmentId: result.appointment.id,
          fullName: result.appointment.fullName,
          email: result.appointment.email,
          meetingLink: result.appointment.meetingLink,
          emailSent:
            result.emailSent ??
            result.notifications?.email.status === 'sent',
          notifications: result.notifications,
        });
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to accept appointment.'
      );
    } finally {
      setAcceptingId(null);
    }
  };

  const handleCopyLink = async (id: string, link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const metrics = useMemo(() => {
    const total = appointments.length;
    const pending = appointments.filter((a) => a.status === 'Pending').length;
    const accepted = appointments.filter((a) => a.status === 'Accepted').length;
    const active = appointments.filter((a) => a.userJoined).length;
    return { total, pending, accepted, active };
  }, [appointments]);

  const filteredAppointments = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return appointments.filter((item) => {
      if (statusFilter === 'Pending' && item.status !== 'Pending') return false;
      if (statusFilter === 'Accepted' && item.status !== 'Accepted')
        return false;
      if (statusFilter === 'Live' && !item.userJoined && !item.userWaiting)
        return false;

      if (!query) return true;
      return (
        item.fullName.toLowerCase().includes(query) ||
        item.email.toLowerCase().includes(query) ||
        item.mobileNumber.toLowerCase().includes(query) ||
        item.description.toLowerCase().includes(query) ||
        (item.roomId && item.roomId.toLowerCase().includes(query))
      );
    });
  }, [appointments, searchQuery, statusFilter]);

  const renderLiveJoinBadge = (item: Appointment) => {
    if (item.meetingExpired) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-300 whitespace-nowrap">
          <Lock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
          <span>
            Ended · {formatDurationReadable(item.overallDurationSeconds)}
          </span>
        </span>
      );
    }

    if (item.userJoined) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
          <span
            className="w-2 h-2 rounded-full bg-emerald-600"
            aria-hidden="true"
          />
          <span>User Joined</span>
        </span>
      );
    }

    if (item.userWaiting) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">
          <span
            className="w-2 h-2 rounded-full bg-blue-600 animate-pulse"
            aria-hidden="true"
          />
          <span>Waiting in Lobby</span>
        </span>
      );
    }

    if (item.hasJoinedOnce) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
          <LogOut className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
          <span>User Left</span>
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
        <CircleDashed
          className="w-3.5 h-3.5 text-slate-400"
          aria-hidden="true"
        />
        <span>Not Joined</span>
      </span>
    );
  };

  return (
    <main className="max-w-[1360px] mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Appointment Scheduler
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Review booking requests, generate WebRTC meeting rooms, and track
            attendance duration.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, email, room..."
              aria-label="Search appointments"
              className="h-10 pl-9 pr-3 w-64 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>

          <div
            role="group"
            aria-label="Filter appointments by status"
            className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
          >
            {(['All', 'Pending', 'Accepted', 'Live'] as StatusFilter[]).map(
              (tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    statusFilter === tab
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab === 'Live' ? 'Live In Room' : tab}
                </button>
              )
            )}
          </div>
        </div>
      </div>

      <section
        aria-label="Schedule Summary"
        className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200"
      >
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">
            Total Appointments
          </p>
          <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.total}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Pending Review</p>
          <p className="mt-1 font-display text-2xl font-bold text-amber-600 tabular-nums">
            {metrics.pending}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Accepted Rooms</p>
          <p className="mt-1 font-display text-2xl font-bold text-blue-600 tabular-nums">
            {metrics.accepted}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Guests Live Now</p>
          <p className="mt-1 font-display text-2xl font-bold text-emerald-600 tabular-nums">
            {metrics.active}
          </p>
        </div>
      </section>

      {feedback && (
        <div
          role="status"
          className={`bg-white border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            feedback.emailSent ? 'border-emerald-200' : 'border-blue-200'
          }`}
        >
          <div className="space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="font-semibold text-slate-900">
                Accepted appointment for {feedback.fullName}
              </p>
              {feedback.emailSent ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Meeting links emailed to {feedback.email}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200">
                  <span>Email not sent (check SMTP config)</span>
                </span>
              )}
            </div>
            <p className="text-slate-600">
              Room ready:{' '}
              <span className="font-mono text-xs text-blue-700">
                {feedback.meetingLink}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                handleCopyLink(feedback.appointmentId, feedback.meetingLink)
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Copy Link</span>
            </button>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Dismiss notification summary"
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 flex items-center justify-between gap-4 text-sm text-red-700"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={loadAppointments}
            className="font-semibold underline cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3" aria-busy="true">
            {[1, 2, 3].map((row) => (
              <div
                key={row}
                className="h-12 bg-slate-100 rounded-lg animate-pulse"
              />
            ))}
          </div>
        ) : filteredAppointments.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-3">
            <Calendar
              className="w-8 h-8 text-slate-400 mx-auto"
              aria-hidden="true"
            />
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {appointments.length === 0
                ? 'No appointments booked yet'
                : 'No appointments match your filter'}
            </h2>
            {appointments.length === 0 ? (
              <div className="pt-2">
                <Link
                  to="/"
                  className="inline-flex items-center justify-center px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                >
                  Go to Booking Page
                </Link>
              </div>
            ) : (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('All');
                  }}
                  className="inline-flex items-center justify-center px-4 py-2 text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                  <th className="py-3 px-4 whitespace-nowrap">Client</th>
                  <th className="py-3 px-4 whitespace-nowrap">Date & Time</th>
                  <th className="py-3 px-4 whitespace-nowrap">Topic</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 whitespace-nowrap">Meeting Link</th>
                  <th className="py-3 px-4 whitespace-nowrap">
                    Live / Duration
                  </th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredAppointments.map((item) => {
                  const isAccepting = acceptingId === item.id;
                  const logCount = item.attendanceLog?.length || 0;
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      <td className="py-3.5 px-4 align-top max-w-[260px]">
                        <p className="font-semibold text-slate-900 truncate">
                          {item.fullName}
                        </p>
                        <p
                          className="text-xs text-slate-500 mt-0.5 truncate"
                          title={item.email}
                        >
                          {item.email}
                        </p>
                        <p className="text-xs text-slate-400 tabular-nums">
                          {item.mobileNumber}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <p className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {item.date}
                        </p>
                        <p className="font-mono text-xs text-slate-500 mt-0.5 tabular-nums">
                          {item.time}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 align-top max-w-[200px]">
                        <p
                          className="text-slate-700 truncate"
                          title={item.description || 'Consultation session'}
                        >
                          {item.description || 'Consultation session'}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        {item.meetingExpired ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                            <Lock
                              className="w-3.5 h-3.5 text-slate-500"
                              aria-hidden="true"
                            />
                            <span>Expired</span>
                          </span>
                        ) : item.status === 'Accepted' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
                            <CheckCircle2
                              className="w-4 h-4 text-blue-600"
                              aria-hidden="true"
                            />
                            <span>Accepted</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                            <Clock
                              className="w-4 h-4 text-amber-600"
                              aria-hidden="true"
                            />
                            <span>Pending</span>
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        {item.meetingLink && item.roomId ? (
                          item.meetingExpired ? (
                            <span className="font-mono text-xs text-slate-400 line-through">
                              /meeting/{item.roomId}
                            </span>
                          ) : (
                            <div className="flex items-center gap-2">
                              <Link
                                to={`/meeting/${item.roomId}`}
                                className="inline-flex items-center gap-1 font-mono text-xs font-medium text-blue-600 hover:text-blue-800 hover:underline"
                                title={item.meetingLink}
                              >
                                <span>/meeting/{item.roomId}</span>
                                <ExternalLink
                                  className="w-3 h-3"
                                  aria-hidden="true"
                                />
                              </Link>
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopyLink(item.id, item.meetingLink!)
                                }
                                title="Copy full meeting URL"
                                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                              >
                                {copiedId === item.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          )
                        ) : (
                          <span className="text-xs text-slate-400">
                            Awaiting approval
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        {renderLiveJoinBadge(item)}
                      </td>

                      <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {logCount > 0 && (
                            <button
                              type="button"
                              onClick={() => setSelectedLogAppointment(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                            >
                              <History
                                className="w-3.5 h-3.5"
                                aria-hidden="true"
                              />
                              <span>Log ({logCount})</span>
                            </button>
                          )}

                          {item.status === 'Pending' ? (
                            <button
                              type="button"
                              disabled={isAccepting}
                              onClick={() => handleAccept(item)}
                              className="inline-flex items-center justify-center px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {isAccepting ? 'Accepting...' : 'Accept'}
                            </button>
                          ) : item.meetingExpired ? (
                            <span className="inline-flex items-center px-3 py-1.5 text-xs font-semibold text-slate-400 bg-slate-100 rounded-lg">
                              Link Expired
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                navigate(`/meeting/${item.roomId}?role=host`)
                              }
                              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Video
                                className="w-3.5 h-3.5"
                                aria-hidden="true"
                              />
                              <span>Join Meeting</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Attendance & Meeting Timing Log Modal */}
      {selectedLogAppointment && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Meeting Attendance & Timing Log
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Room{' '}
                  <span className="font-mono font-semibold text-slate-700">
                    {selectedLogAppointment.roomId}
                  </span>{' '}
                  · Overall Duration:{' '}
                  <span className="font-semibold text-slate-900">
                    {formatDurationReadable(
                      selectedLogAppointment.overallDurationSeconds
                    )}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLogAppointment(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-6 max-h-[65vh] overflow-y-auto">
              {!selectedLogAppointment.attendanceLog?.length ? (
                <p className="text-sm text-slate-500 text-center py-6">
                  No attendance entries recorded yet.
                </p>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                      <th className="py-2 pr-3">Participant</th>
                      <th className="py-2 px-3">Role</th>
                      <th className="py-2 px-3">Joined</th>
                      <th className="py-2 px-3">Left</th>
                      <th className="py-2 pl-3 text-right">Time Spent</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedLogAppointment.attendanceLog.map((entry) => (
                      <tr key={entry.id}>
                        <td className="py-2.5 pr-3 font-semibold text-slate-900">
                          {entry.name}
                        </td>
                        <td className="py-2.5 px-3 capitalize text-xs text-slate-600">
                          {entry.role}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-500 tabular-nums">
                          {formatTimeShort(entry.joinedAt)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-500 tabular-nums">
                          {formatTimeShort(entry.leftAt)}
                        </td>
                        <td className="py-2.5 pl-3 text-right font-mono text-xs font-semibold text-blue-700 tabular-nums">
                          {formatDurationReadable(entry.durationSeconds)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}