// appointmentController.js
const { randomUUID } = require('node:crypto');
const { appointmentStore } = require('../services/appointmentStore');
const { sendNotifications } = require('../services/mailer');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PUBLIC_FRONTEND_URL = 'https://erpdev.yjktechnologies.com:3018';

function resolveClientBaseUrl(req) {
  if (req) {
    const originHeader = req.get('origin');
    if (
      originHeader &&
      /^https?:\/\//i.test(originHeader) &&
      !/localhost|127\.0\.0\.1/i.test(originHeader)
    ) {
      return originHeader.replace(/\/+$/, '');
    }
  }
  return PUBLIC_FRONTEND_URL;
}

function parseAndValidateEmails(rawEmail) {
  const parts = String(rawEmail || '')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { validEmails: [], invalidEmails: ['(empty)'] };
  }

  const seen = new Set();
  const validEmails = [];
  const invalidEmails = [];

  for (const email of parts) {
    if (!EMAIL_REGEX.test(email)) {
      invalidEmails.push(email);
    } else {
      const lower = email.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        validEmails.push(email);
      }
    }
  }

  return { validEmails, invalidEmails };
}

function generateRoomId() {
  const shortCode = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
  return `YJK-${shortCode}`;
}

function createAppointmentController(io) {
  return {
    async getAllAppointments(_req, res) {
      try {
        const appointments = await appointmentStore.findAll();
        res.json({ appointments });
      } catch (error) {
        console.error('[YJK Meet] Failed to fetch appointments:', error);
        res.status(500).json({ error: 'Unable to load appointments.' });
      }
    },

    async getAppointmentByRoom(req, res) {
      try {
        const roomId = req.params.roomId ? req.params.roomId.trim() : '';
        if (!roomId) {
          res.status(400).json({ error: 'Room ID is required.' });
          return;
        }

        const appointment = await appointmentStore.findByRoomId(roomId);
        if (!appointment) {
          res.status(404).json({ error: 'Meeting room not found.' });
          return;
        }

        res.json({ appointment });
      } catch (error) {
        console.error('[YJK Meet] Failed to fetch room appointment:', error);
        res.status(500).json({ error: 'Unable to load meeting details.' });
      }
    },

    async createAppointment(req, res) {
      try {
        const body = req.body || {};
        const fullName =
          typeof body.fullName === 'string' ? body.fullName.trim() : '';
        const mobileNumber =
          typeof body.mobileNumber === 'string' ? body.mobileNumber.trim() : '';
        const rawEmail =
          typeof body.email === 'string' ? body.email.trim() : '';
        const date = typeof body.date === 'string' ? body.date.trim() : '';
        const time = typeof body.time === 'string' ? body.time.trim() : '';
        const description =
          typeof body.description === 'string' ? body.description.trim() : '';

        if (!fullName || !mobileNumber || !rawEmail || !date || !time) {
          res.status(400).json({
            error:
              'Full Name, Mobile Number, Email, Date, and Time are required.',
          });
          return;
        }

        const { validEmails, invalidEmails } = parseAndValidateEmails(rawEmail);
        if (invalidEmails.length > 0 || validEmails.length === 0) {
          res.status(400).json({
            error: `Invalid email address: ${invalidEmails.join(', ')}`,
          });
          return;
        }

        const appointment = await appointmentStore.create({
          fullName,
          mobileNumber,
          email: validEmails.join(', '),
          emails: validEmails,
          date,
          time,
          description,
        });

        io.to('admin').emit('appointment-created', appointment);

        res.status(201).json({ appointment });
      } catch (error) {
        console.error('[YJK Meet] Failed to create appointment:', error);
        res.status(500).json({ error: 'Unable to save appointment.' });
      }
    },

    async acceptAppointment(req, res) {
      try {
        const { id } = req.params;
        const existing = await appointmentStore.findById(id);

        if (!existing) {
          res.status(404).json({ error: 'Appointment not found.' });
          return;
        }

        if (
          existing.status === 'Accepted' &&
          existing.meetingLink &&
          existing.roomId
        ) {
          res.json({
            appointment: existing,
            notifications: null,
            emailSent: false,
          });
          return;
        }

        let roomId = generateRoomId();
        while (await appointmentStore.findByRoomId(roomId)) {
          roomId = generateRoomId();
        }

        const baseUrl = resolveClientBaseUrl(req);
        const meetingLink = `${baseUrl}/meeting/${roomId}`;

        const updated = await appointmentStore.markAccepted(
          id,
          roomId,
          meetingLink
        );
        if (!updated) {
          res.status(404).json({ error: 'Appointment not found.' });
          return;
        }

        const notifications = await sendNotifications(updated, meetingLink);
        const emailSent = notifications.email.status === 'sent';

        io.to('admin').emit('appointment-status-updated', updated);

        res.json({ appointment: updated, notifications, emailSent });
      } catch (error) {
        console.error('[YJK Meet] Failed to accept appointment:', error);
        res.status(500).json({ error: 'Unable to accept appointment.' });
      }
    },
  };
}

module.exports = {
  createAppointmentController,
};