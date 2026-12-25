// appointmentStore.js
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'appointments.json');

class JsonAppointmentRepository {
  constructor() {
    this.cache = null;
    this.writeQueue = Promise.resolve();
  }

  async load() {
    if (this.cache !== null) {
      return this.cache;
    }

    try {
      const raw = await fs.readFile(DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.cache = parsed.map((item) => ({
          ...item,
          emails: Array.isArray(item.emails)
            ? item.emails
            : String(item.email || '')
                .split(',')
                .map((e) => e.trim())
                .filter(Boolean),
          userJoined: false,
          userWaiting: false,
          meetingExpired: Boolean(item.meetingExpired),
          overallDurationSeconds: Number(item.overallDurationSeconds) || 0,
          attendanceLog: Array.isArray(item.attendanceLog)
            ? item.attendanceLog
            : [],
        }));
      } else {
        this.cache = [];
      }
    } catch {
      this.cache = [];
    }

    return this.cache;
  }

  async persist(items) {
    this.cache = items;
    this.writeQueue = this.writeQueue.then(async () => {
      await fs.mkdir(DATA_DIR, { recursive: true });
      const tempFile = `${DATA_FILE}.tmp`;
      await fs.writeFile(tempFile, JSON.stringify(items, null, 2), 'utf8');
      await fs.rename(tempFile, DATA_FILE);
    });
    await this.writeQueue;
  }

  async findAll() {
    const items = await this.load();
    return [...items].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  async findById(id) {
    const items = await this.load();
    return items.find((item) => item.id === id) || null;
  }

  async findByRoomId(roomId) {
    const items = await this.load();
    return (
      items.find(
        (item) =>
          item.roomId !== null &&
          item.roomId.toUpperCase() === roomId.toUpperCase()
      ) || null
    );
  }

  async create(input) {
    const items = await this.load();
    const emailList = Array.isArray(input.emails) && input.emails.length > 0
      ? input.emails
      : String(input.email || '')
          .split(',')
          .map((e) => e.trim())
          .filter(Boolean);

    const appointment = {
      id: randomUUID(),
      fullName: input.fullName,
      mobileNumber: input.mobileNumber,
      email: emailList.join(', '),
      emails: emailList,
      date: input.date,
      time: input.time,
      description: input.description,
      status: 'Pending',
      roomId: null,
      meetingLink: null,
      userJoined: false,
      userWaiting: false,
      hasJoinedOnce: false,
      meetingExpired: false,
      meetingStartedAt: null,
      meetingEndedAt: null,
      overallDurationSeconds: 0,
      attendanceLog: [],
      createdAt: new Date().toISOString(),
      acceptedAt: null,
    };

    const next = [appointment, ...items];
    await this.persist(next);
    return appointment;
  }

  async markAccepted(id, roomId, meetingLink) {
    const items = await this.load();
    const index = items.findIndex((item) => item.id === id);
    if (index === -1) return null;

    const updated = {
      ...items[index],
      status: 'Accepted',
      roomId,
      meetingLink,
      meetingExpired: false,
      acceptedAt: items[index].acceptedAt || new Date().toISOString(),
    };

    const next = [...items];
    next[index] = updated;
    await this.persist(next);
    return updated;
  }

  async updateUserLobbyState(roomId, state) {
    const items = await this.load();
    const index = items.findIndex(
      (item) =>
        item.roomId !== null &&
        item.roomId.toUpperCase() === roomId.toUpperCase()
    );
    if (index === -1) return null;

    const existing = items[index];
    const nextJoined =
      typeof state.userJoined === 'boolean'
        ? state.userJoined
        : Boolean(existing.userJoined);
    const nextWaiting =
      typeof state.userWaiting === 'boolean'
        ? state.userWaiting
        : Boolean(existing.userWaiting);

    const updated = {
      ...existing,
      userJoined: nextJoined,
      userWaiting: nextWaiting,
      hasJoinedOnce: Boolean(existing.hasJoinedOnce || nextJoined),
    };

    const next = [...items];
    next[index] = updated;
    await this.persist(next);
    return updated;
  }

  async recordAttendance(roomId, entry) {
    const items = await this.load();
    const index = items.findIndex(
      (item) =>
        item.roomId !== null &&
        item.roomId.toUpperCase() === roomId.toUpperCase()
    );
    if (index === -1) return null;

    const existing = items[index];
    const log = Array.isArray(existing.attendanceLog)
      ? [...existing.attendanceLog]
      : [];

    log.push({
      id: randomUUID(),
      name: entry.name || 'Participant',
      role: entry.role === 'host' ? 'host' : 'guest',
      email: entry.email || '',
      joinedAt: entry.joinedAt,
      leftAt: entry.leftAt,
      durationSeconds: Math.max(0, Number(entry.durationSeconds) || 0),
    });

    const updated = {
      ...existing,
      attendanceLog: log,
    };

    const next = [...items];
    next[index] = updated;
    await this.persist(next);
    return updated;
  }

  async markMeetingExpired(roomId, summary) {
    const items = await this.load();
    const index = items.findIndex(
      (item) =>
        item.roomId !== null &&
        item.roomId.toUpperCase() === roomId.toUpperCase()
    );
    if (index === -1) return null;

    const existing = items[index];
    const updated = {
      ...existing,
      meetingExpired: true,
      userJoined: false,
      userWaiting: false,
      meetingStartedAt:
        summary?.startedAt
          ? new Date(summary.startedAt).toISOString()
          : existing.meetingStartedAt,
      meetingEndedAt: summary?.endedAt
        ? new Date(summary.endedAt).toISOString()
        : new Date().toISOString(),
      overallDurationSeconds: Math.max(
        existing.overallDurationSeconds || 0,
        Number(summary?.overallDurationSeconds) || 0
      ),
    };

    const next = [...items];
    next[index] = updated;
    await this.persist(next);
    return updated;
  }

  async updateUserJoined(roomId, userJoined) {
    return this.updateUserLobbyState(roomId, { userJoined });
  }
}

const appointmentStore = new JsonAppointmentRepository();

module.exports = {
  appointmentStore,
};