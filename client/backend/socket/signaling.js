// signaling.js
const { appointmentStore } = require('../services/appointmentStore');

const ADMIN_ROOM = 'admin';
const MAX_ROOM_CHAT_HISTORY = 100;
const ROOM_EXPIRY_GRACE_MS = 10000; // 10s grace period to ignore accidental page refresh

function registerSignalingHandlers(io) {
  const activeRooms = new Map(); // roomId -> Map<socketId, { socketId, role, name, email, joinedAt }>
  const waitingRooms = new Map();
  const approvedSockets = new Map(); // roomId -> Set<socketId>
  const socketRooms = new Map(); // socketId -> Set<roomId>
  const roomChatHistory = new Map(); // roomId -> Array<ChatMessage>
  const roomStartTimes = new Map(); // roomId -> number (epoch ms)
  const roomHostJoined = new Set(); // rooms where Host actually entered
  const roomExpiryTimers = new Map(); // roomId -> Timeout

  const getRoomChannel = (roomId) => `meeting:${roomId.toUpperCase()}`;

  const getWaitingList = (roomId) => {
    const roomWaiting = waitingRooms.get(roomId);
    return roomWaiting ? Array.from(roomWaiting.values()) : [];
  };

  const cancelExpiryTimer = (roomId) => {
    const timer = roomExpiryTimers.get(roomId);
    if (timer) {
      clearTimeout(timer);
      roomExpiryTimers.delete(roomId);
    }
  };

  const scheduleRoomExpiryIfEmpty = (roomId) => {
    const roomPeers = activeRooms.get(roomId);
    if (roomPeers && roomPeers.size > 0) return;
    if (!roomHostJoined.has(roomId)) return;

    cancelExpiryTimer(roomId);

    const startedAt = roomStartTimes.get(roomId) || Date.now();
    const timer = setTimeout(async () => {
      roomExpiryTimers.delete(roomId);
      const currentPeers = activeRooms.get(roomId);
      if (currentPeers && currentPeers.size > 0) return;

      const endedAt = Date.now();
      const overallDurationSeconds = Math.max(
        1,
        Math.round((endedAt - startedAt) / 1000)
      );

      activeRooms.delete(roomId);
      roomChatHistory.delete(roomId);
      roomStartTimes.delete(roomId);
      roomHostJoined.delete(roomId);
      approvedSockets.delete(roomId);

      // Notify anyone still in waiting room that the meeting ended
      const roomWaiting = waitingRooms.get(roomId);
      if (roomWaiting) {
        for (const waiting of roomWaiting.values()) {
          io.to(waiting.socketId).emit('meeting-expired', {
            roomId,
            reason: 'This meeting has ended and the link has expired.',
          });
        }
        waitingRooms.delete(roomId);
      }

      const updated = await appointmentStore.markMeetingExpired(roomId, {
        startedAt,
        endedAt,
        overallDurationSeconds,
      });
      if (updated) {
        io.to(ADMIN_ROOM).emit('appointment-status-updated', updated);
      }
    }, ROOM_EXPIRY_GRACE_MS);

    roomExpiryTimers.set(roomId, timer);
  };

  const emitWaitingListToHosts = (roomId) => {
    const roomPeers = activeRooms.get(roomId);
    if (!roomPeers) return;

    const waitingParticipants = getWaitingList(roomId);
    for (const peer of roomPeers.values()) {
      if (peer.role === 'host') {
        io.to(peer.socketId).emit('waiting-list-updated', {
          roomId,
          waitingParticipants,
        });
      }
    }
  };

  const syncAdminRoomState = async (roomId) => {
    const roomPeers = activeRooms.get(roomId);
    const hasActiveGuest = roomPeers
      ? Array.from(roomPeers.values()).some((peer) => peer.role === 'guest')
      : false;
    const roomWaiting = waitingRooms.get(roomId);
    const hasWaitingGuest = Boolean(roomWaiting && roomWaiting.size > 0);

    const updated = await appointmentStore.updateUserLobbyState(roomId, {
      userJoined: hasActiveGuest,
      userWaiting: hasWaitingGuest && !hasActiveGuest,
    });
    if (updated) {
      io.to(ADMIN_ROOM).emit('appointment-status-updated', updated);
    }
  };

  const isHostInRoom = (roomId, socketId) => {
    const roomPeers = activeRooms.get(roomId);
    if (!roomPeers) return false;
    const peer = roomPeers.get(socketId);
    return Boolean(peer && peer.role === 'host');
  };

  const recordPeerAttendanceAndEmit = async (roomId, peer) => {
    if (!peer || !peer.joinedAt) return;
    const leftAtMs = Date.now();
    const durationSeconds = Math.max(
      1,
      Math.round((leftAtMs - peer.joinedAt) / 1000)
    );

    const updated = await appointmentStore.recordAttendance(roomId, {
      name: peer.name,
      role: peer.role,
      email: peer.email || '',
      joinedAt: new Date(peer.joinedAt).toISOString(),
      leftAt: new Date(leftAtMs).toISOString(),
      durationSeconds,
    });

    if (updated) {
      io.to(ADMIN_ROOM).emit('appointment-status-updated', updated);
    }
  };

  const handlePeerLeave = async (socket, rawRoomId) => {
    const roomId = rawRoomId.trim().toUpperCase();
    const channel = getRoomChannel(roomId);

    // Clean up from waiting room if still waiting
    const roomWaiting = waitingRooms.get(roomId);
    let removedFromWaiting = false;
    if (roomWaiting && roomWaiting.has(socket.id)) {
      roomWaiting.delete(socket.id);
      removedFromWaiting = true;
      if (roomWaiting.size === 0) {
        waitingRooms.delete(roomId);
      }
      emitWaitingListToHosts(roomId);
    }

    // Clean up from approved set
    const approvedSet = approvedSockets.get(roomId);
    if (approvedSet) {
      approvedSet.delete(socket.id);
      if (approvedSet.size === 0) {
        approvedSockets.delete(roomId);
      }
    }

    const trackedRooms = socketRooms.get(socket.id);
    if (trackedRooms) {
      trackedRooms.delete(roomId);
      if (trackedRooms.size === 0) {
        socketRooms.delete(socket.id);
      }
    }

    const roomPeers = activeRooms.get(roomId);
    if (roomPeers && roomPeers.has(socket.id)) {
      const leavingPeer = roomPeers.get(socket.id);
      roomPeers.delete(socket.id);
      socket.leave(channel);

      socket.to(channel).emit('peer-left', {
        socketId: socket.id,
        role: leavingPeer.role,
        name: leavingPeer.name,
      });

      await recordPeerAttendanceAndEmit(roomId, leavingPeer);

      if (roomPeers.size === 0) {
        activeRooms.delete(roomId);
        scheduleRoomExpiryIfEmpty(roomId);
      }
    }

    if (removedFromWaiting || activeRooms.has(roomId)) {
      await syncAdminRoomState(roomId);
    }
  };

  io.on('connection', (socket) => {
    socket.on('join-admin', () => {
      socket.join(ADMIN_ROOM);
    });

    // Client (guest) clicks "Ask to join" and knocks for admission
    socket.on('request-join', async (payload) => {
      const rawRoomId = payload && payload.roomId;
      if (typeof rawRoomId !== 'string' || !rawRoomId.trim()) return;

      const roomId = rawRoomId.trim().toUpperCase();
      const appt = await appointmentStore.findByRoomId(roomId);
      if (appt && appt.meetingExpired) {
        socket.emit('meeting-expired', {
          roomId,
          reason: 'This meeting has ended and the link has expired.',
        });
        return;
      }

      const name =
        payload && typeof payload.name === 'string' && payload.name.trim()
          ? payload.name.trim()
          : 'Guest';
      const email =
        payload && typeof payload.email === 'string' ? payload.email.trim() : '';

      if (!socketRooms.has(socket.id)) {
        socketRooms.set(socket.id, new Set());
      }
      socketRooms.get(socket.id).add(roomId);

      const approvedSet = approvedSockets.get(roomId);
      if (approvedSet && approvedSet.has(socket.id)) {
        socket.emit('join-approved', { roomId });
        return;
      }

      if (!waitingRooms.has(roomId)) {
        waitingRooms.set(roomId, new Map());
      }
      const roomWaiting = waitingRooms.get(roomId);
      const isNewKnock = !roomWaiting.has(socket.id);

      const entry = {
        socketId: socket.id,
        roomId,
        name,
        email,
        requestedAt: new Date().toISOString(),
      };
      roomWaiting.set(socket.id, entry);

      socket.emit('waiting-room-status', { status: 'waiting', roomId });

      emitWaitingListToHosts(roomId);
      if (isNewKnock) {
        const roomPeers = activeRooms.get(roomId);
        if (roomPeers) {
          for (const peer of roomPeers.values()) {
            if (peer.role === 'host') {
              io.to(peer.socketId).emit('guest-knocked', entry);
            }
          }
        }
      }

      await syncAdminRoomState(roomId);
    });

    // Host admits a waiting participant
    socket.on('admit-participant', async (payload) => {
      const rawRoomId = payload && payload.roomId;
      const targetSocketId = payload && payload.targetSocketId;
      if (
        typeof rawRoomId !== 'string' ||
        !rawRoomId.trim() ||
        typeof targetSocketId !== 'string' ||
        !targetSocketId.trim()
      ) {
        return;
      }

      const roomId = rawRoomId.trim().toUpperCase();
      if (!isHostInRoom(roomId, socket.id)) return;

      const roomWaiting = waitingRooms.get(roomId);
      if (roomWaiting) {
        roomWaiting.delete(targetSocketId);
        if (roomWaiting.size === 0) {
          waitingRooms.delete(roomId);
        }
      }

      if (!approvedSockets.has(roomId)) {
        approvedSockets.set(roomId, new Set());
      }
      approvedSockets.get(roomId).add(targetSocketId);

      emitWaitingListToHosts(roomId);
      io.to(targetSocketId).emit('join-approved', { roomId });
      await syncAdminRoomState(roomId);
    });

    // Host declines a waiting participant
    socket.on('decline-participant', async (payload) => {
      const rawRoomId = payload && payload.roomId;
      const targetSocketId = payload && payload.targetSocketId;
      if (
        typeof rawRoomId !== 'string' ||
        !rawRoomId.trim() ||
        typeof targetSocketId !== 'string' ||
        !targetSocketId.trim()
      ) {
        return;
      }

      const roomId = rawRoomId.trim().toUpperCase();
      if (!isHostInRoom(roomId, socket.id)) return;

      const roomWaiting = waitingRooms.get(roomId);
      if (roomWaiting) {
        roomWaiting.delete(targetSocketId);
        if (roomWaiting.size === 0) {
          waitingRooms.delete(roomId);
        }
      }

      const approvedSet = approvedSockets.get(roomId);
      if (approvedSet) {
        approvedSet.delete(targetSocketId);
      }

      emitWaitingListToHosts(roomId);
      io.to(targetSocketId).emit('join-declined', {
        roomId,
        reason: 'The host declined the join request for this session.',
      });
      await syncAdminRoomState(roomId);
    });

    // Host mutes an active participant's microphone
    socket.on('mute-participant', (payload) => {
      const rawRoomId = payload && payload.roomId;
      const targetSocketId = payload && payload.targetSocketId;
      if (
        typeof rawRoomId !== 'string' ||
        !rawRoomId.trim() ||
        typeof targetSocketId !== 'string' ||
        !targetSocketId.trim()
      ) {
        return;
      }

      const roomId = rawRoomId.trim().toUpperCase();
      if (!isHostInRoom(roomId, socket.id)) return;
      if (targetSocketId === socket.id) return;

      const roomPeers = activeRooms.get(roomId);
      if (!roomPeers || !roomPeers.has(targetSocketId)) return;

      io.to(targetSocketId).emit('force-mute', { roomId });
    });

    // Host turns off an active participant's camera
    socket.on('disable-camera-participant', (payload) => {
      const rawRoomId = payload && payload.roomId;
      const targetSocketId = payload && payload.targetSocketId;
      if (
        typeof rawRoomId !== 'string' ||
        !rawRoomId.trim() ||
        typeof targetSocketId !== 'string' ||
        !targetSocketId.trim()
      ) {
        return;
      }

      const roomId = rawRoomId.trim().toUpperCase();
      if (!isHostInRoom(roomId, socket.id)) return;
      if (targetSocketId === socket.id) return;

      const roomPeers = activeRooms.get(roomId);
      if (!roomPeers || !roomPeers.has(targetSocketId)) return;

      io.to(targetSocketId).emit('force-camera-off', { roomId });
    });

    // Host stops an active participant's screen share
    socket.on('stop-screenshare-participant', (payload) => {
      const rawRoomId = payload && payload.roomId;
      const targetSocketId = payload && payload.targetSocketId;
      if (
        typeof rawRoomId !== 'string' ||
        !rawRoomId.trim() ||
        typeof targetSocketId !== 'string' ||
        !targetSocketId.trim()
      ) {
        return;
      }

      const roomId = rawRoomId.trim().toUpperCase();
      if (!isHostInRoom(roomId, socket.id)) return;
      if (targetSocketId === socket.id) return;

      const roomPeers = activeRooms.get(roomId);
      if (!roomPeers || !roomPeers.has(targetSocketId)) return;

      io.to(targetSocketId).emit('force-stop-screenshare', { roomId });
    });

    // Live Emoji Reactions broadcast to everyone in the room
    socket.on('send-reaction', (payload) => {
      const rawRoomId = payload && payload.roomId;
      const emoji = payload && payload.emoji;
      if (
        typeof rawRoomId !== 'string' ||
        !rawRoomId.trim() ||
        typeof emoji !== 'string' ||
        !emoji.trim()
      ) {
        return;
      }

      const roomId = rawRoomId.trim().toUpperCase();
      const roomPeers = activeRooms.get(roomId);
      if (!roomPeers || !roomPeers.has(socket.id)) return;

      const sender = roomPeers.get(socket.id);
      const channel = getRoomChannel(roomId);
      io.to(channel).emit('reaction-received', {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        roomId,
        emoji: emoji.trim().slice(0, 8),
        senderName: sender.name,
        senderSocketId: socket.id,
      });
    });

    // Host removes an active participant from the meeting room
    socket.on('remove-participant', async (payload) => {
      const rawRoomId = payload && payload.roomId;
      const targetSocketId = payload && payload.targetSocketId;
      if (
        typeof rawRoomId !== 'string' ||
        !rawRoomId.trim() ||
        typeof targetSocketId !== 'string' ||
        !targetSocketId.trim()
      ) {
        return;
      }

      const roomId = rawRoomId.trim().toUpperCase();
      if (!isHostInRoom(roomId, socket.id)) return;
      if (targetSocketId === socket.id) return;

      const channel = getRoomChannel(roomId);

      const approvedSet = approvedSockets.get(roomId);
      if (approvedSet) {
        approvedSet.delete(targetSocketId);
        if (approvedSet.size === 0) {
          approvedSockets.delete(roomId);
        }
      }

      const trackedRooms = socketRooms.get(targetSocketId);
      if (trackedRooms) {
        trackedRooms.delete(roomId);
        if (trackedRooms.size === 0) {
          socketRooms.delete(targetSocketId);
        }
      }

      const roomPeers = activeRooms.get(roomId);
      if (roomPeers && roomPeers.has(targetSocketId)) {
        const removedPeer = roomPeers.get(targetSocketId);
        roomPeers.delete(targetSocketId);

        const targetSocket = io.sockets.sockets.get(targetSocketId);
        if (targetSocket) {
          targetSocket.leave(channel);
        }

        io.to(channel).emit('peer-left', {
          socketId: targetSocketId,
          role: removedPeer.role,
          name: removedPeer.name,
        });

        io.to(targetSocketId).emit('removed-from-meeting', {
          roomId,
          reason: 'You were removed from the meeting by the host.',
        });

        await recordPeerAttendanceAndEmit(roomId, removedPeer);

        if (roomPeers.size === 0) {
          activeRooms.delete(roomId);
          scheduleRoomExpiryIfEmpty(roomId);
        }
      }

      await syncAdminRoomState(roomId);
    });

    // Host joins immediately; Guests join after host admission
    socket.on('join-room', async (payload) => {
      const rawRoomId = payload && payload.roomId;
      if (typeof rawRoomId !== 'string' || !rawRoomId.trim()) return;

      const roomId = rawRoomId.trim().toUpperCase();
      const appt = await appointmentStore.findByRoomId(roomId);
      if (appt && appt.meetingExpired) {
        socket.emit('meeting-expired', {
          roomId,
          reason: 'This meeting has ended and the link has expired.',
        });
        return;
      }

      const role = payload && payload.role === 'host' ? 'host' : 'guest';
      const name =
        payload && typeof payload.name === 'string' && payload.name.trim()
          ? payload.name.trim()
          : role === 'host'
          ? 'Host'
          : 'Guest';
      const email =
        payload && typeof payload.email === 'string' ? payload.email.trim() : '';

      if (role === 'guest') {
        const approvedSet = approvedSockets.get(roomId);
        if (!approvedSet || !approvedSet.has(socket.id)) {
          socket.emit('waiting-room-status', { status: 'waiting', roomId });
          return;
        }
      }

      // Cancel pending expiry if someone rejoins within the 10s grace window
      cancelExpiryTimer(roomId);

      const channel = getRoomChannel(roomId);
      await socket.join(channel);

      if (!activeRooms.has(roomId)) {
        activeRooms.set(roomId, new Map());
      }
      if (!roomStartTimes.has(roomId)) {
        roomStartTimes.set(roomId, Date.now());
      }
      if (role === 'host') {
        roomHostJoined.add(roomId);
      }

      const startedAt = roomStartTimes.get(roomId);
      const roomPeers = activeRooms.get(roomId);

      const existingPeers = Array.from(roomPeers.values())
        .filter((peer) => peer.socketId !== socket.id)
        .map((p) => ({ socketId: p.socketId, role: p.role, name: p.name }));

      const existingSelf = roomPeers.get(socket.id);
      roomPeers.set(socket.id, {
        socketId: socket.id,
        role,
        name,
        email,
        joinedAt: existingSelf?.joinedAt || Date.now(),
      });

      if (!socketRooms.has(socket.id)) {
        socketRooms.set(socket.id, new Set());
      }
      socketRooms.get(socket.id).add(roomId);

      const roomWaiting = waitingRooms.get(roomId);
      if (roomWaiting && roomWaiting.has(socket.id)) {
        roomWaiting.delete(socket.id);
        if (roomWaiting.size === 0) {
          waitingRooms.delete(roomId);
        }
      }

      socket.emit('room-peers', { roomId, peers: existingPeers, startedAt });
      socket.emit('room-timer', { roomId, startedAt });
      socket.emit('chat-history', {
        roomId,
        messages: roomChatHistory.get(roomId) || [],
      });

      socket.to(channel).emit('peer-joined', {
        socketId: socket.id,
        role,
        name,
      });

      if (role === 'host') {
        socket.emit('waiting-list-updated', {
          roomId,
          waitingParticipants: getWaitingList(roomId),
        });
      } else {
        emitWaitingListToHosts(roomId);
      }

      await syncAdminRoomState(roomId);
    });

    // In-Meeting Real-Time Text Chat
    socket.on('send-chat-message', (payload) => {
      const rawRoomId = payload && payload.roomId;
      const rawText = payload && payload.text;
      if (
        typeof rawRoomId !== 'string' ||
        !rawRoomId.trim() ||
        typeof rawText !== 'string'
      ) {
        return;
      }

      const trimmedText = rawText.trim().slice(0, 1000);
      if (!trimmedText) return;

      const roomId = rawRoomId.trim().toUpperCase();
      const roomPeers = activeRooms.get(roomId);
      if (!roomPeers || !roomPeers.has(socket.id)) return;

      const sender = roomPeers.get(socket.id);
      const message = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        roomId,
        senderSocketId: socket.id,
        senderName: sender.name,
        senderRole: sender.role,
        text: trimmedText,
        timestamp: new Date().toISOString(),
      };

      if (!roomChatHistory.has(roomId)) {
        roomChatHistory.set(roomId, []);
      }
      const history = roomChatHistory.get(roomId);
      history.push(message);
      if (history.length > MAX_ROOM_CHAT_HISTORY) {
        history.shift();
      }

      const channel = getRoomChannel(roomId);
      io.to(channel).emit('chat-message', message);
    });

    socket.on('user-joined-meeting', async (payload) => {
      const rawRoomId = payload && payload.roomId;
      if (typeof rawRoomId !== 'string' || !rawRoomId.trim()) return;

      const roomId = rawRoomId.trim().toUpperCase();
      const approvedSet = approvedSockets.get(roomId);
      if (approvedSet && approvedSet.has(socket.id)) {
        await syncAdminRoomState(roomId);
      }
    });

    socket.on('media-state-changed', (payload) => {
      const rawRoomId = payload && payload.roomId;
      if (typeof rawRoomId !== 'string' || !rawRoomId.trim()) return;

      const roomId = rawRoomId.trim().toUpperCase();
      const stateUpdate = {
        fromSocketId: socket.id,
        micEnabled: Boolean(payload.micEnabled),
        camEnabled: Boolean(payload.camEnabled),
        isScreenSharing: Boolean(payload.isScreenSharing),
      };

      if (
        typeof payload.targetSocketId === 'string' &&
        payload.targetSocketId.trim()
      ) {
        io.to(payload.targetSocketId.trim()).emit(
          'peer-media-state',
          stateUpdate
        );
        return;
      }

      const channel = getRoomChannel(roomId);
      socket.to(channel).emit('peer-media-state', stateUpdate);
    });

    socket.on('webrtc-offer', (payload) => {
      if (!payload || !payload.targetSocketId || !payload.offer) return;
      io.to(payload.targetSocketId).emit('webrtc-offer', {
        fromSocketId: socket.id,
        offer: payload.offer,
      });
    });

    socket.on('webrtc-answer', (payload) => {
      if (!payload || !payload.targetSocketId || !payload.answer) return;
      io.to(payload.targetSocketId).emit('webrtc-answer', {
        fromSocketId: socket.id,
        answer: payload.answer,
      });
    });

    socket.on('webrtc-ice-candidate', (payload) => {
      if (!payload || !payload.targetSocketId || !payload.candidate) return;
      io.to(payload.targetSocketId).emit('webrtc-ice-candidate', {
        fromSocketId: socket.id,
        candidate: payload.candidate,
      });
    });

    socket.on('leave-room', async (payload) => {
      if (
        payload &&
        typeof payload.roomId === 'string' &&
        payload.roomId.trim()
      ) {
        await handlePeerLeave(socket, payload.roomId);
      }
    });

    socket.on('disconnect', async () => {
      const joinedRoomIds = Array.from(socketRooms.get(socket.id) || []);
      for (const roomId of joinedRoomIds) {
        await handlePeerLeave(socket, roomId);
      }
    });
  });
}

module.exports = {
  registerSignalingHandlers,
};