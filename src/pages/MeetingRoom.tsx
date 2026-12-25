// MeetingRoom.tsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {BellRing,Check,Clock,Copy,Crown,Loader2,Lock,MessageSquare,Mic,MicOff,MonitorOff,MonitorUp,PhoneOff,Pin,PinOff,Send,
  ShieldAlert,Smile,Sparkles,User,UserCheck,UserMinus,UserX,Users,Video,VideoOff,Volume2,X,} from 'lucide-react';
import { ICE_SERVERS } from '../apiConfig';
import { fetchAppointmentByRoom } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { Appointment, WaitingParticipant } from '../types';
import {BACKGROUND_OPTIONS,VirtualBackgroundProcessor,type BackgroundEffectId,} from '../lib/backgroundEffects';
import { useActiveSpeaker } from '../hooks/useActiveSpeaker';

interface PeerSummary {
  socketId: string;
  role: 'host' | 'guest';
  name: string;
}

interface ChatMessage {
  id: string;
  roomId: string;
  senderSocketId: string;
  senderName: string;
  senderRole: 'host' | 'guest';
  text: string;
  timestamp: string;
}

interface FloatingReaction {
  id: string;
  emoji: string;
  senderName: string;
  leftPercent: number;
}

const QUICK_REACTIONS = ['👍', '👏', '❤️', '😂', '🎉', '😮', '🔥', '✋'];
const CHAT_EMOJIS = [
  '😀', '😂', '😊', '😍', '👍', '👏', '🙏', '🔥',
  '🎉', '❤️', '👌', '💯', '🤝', '😮', '🤔', '✅',
];

type LobbyState = 'prejoin' | 'waiting' | 'admitted' | 'declined' | 'expired';
type SidebarTab = 'participants' | 'chat';
type PeerLinkState = 'connecting' | 'connected' | 'reconnecting';
type OverallCallState =| 'waiting'| 'connecting'| 'connected'| 'reconnecting'| 'left';

interface PeerSession {
  socketId: string;
  role: 'host' | 'guest';
  name: string;
  pc: RTCPeerConnection;
  stream: MediaStream;
  pendingIceCandidates: RTCIceCandidateInit[];
  makingOffer: boolean;
  ignoreOffer: boolean;
  iceRestartTimer: ReturnType<typeof setTimeout> | null;
}

interface RemotePeerView {
  socketId: string;
  role: 'host' | 'guest';
  name: string;
  stream: MediaStream;
  streamVersion: number;
  hasVideo: boolean;
  micEnabled: boolean;
  isScreenSharing: boolean;
  linkState: PeerLinkState;
  audioBlocked: boolean;
}

function SpeakingWaveIcon() {
  return (
    <span
      className="inline-flex items-center gap-[2px] h-3.5 px-1"
      aria-label="Speaking"
    >
      <span className="w-[2.5px] h-full bg-blue-400 rounded-full animate-wave-1" />
      <span className="w-[2.5px] h-full bg-blue-400 rounded-full animate-wave-2" />
      <span className="w-[2.5px] h-full bg-blue-400 rounded-full animate-wave-3" />
    </span>
  );
}

function extractNameFromEmail(email?: string): string {
  if (!email) return '';
  const firstEmail = email.split(',')[0]?.trim() || '';
  const atIndex = firstEmail.indexOf('@');
  if (atIndex > 0) {
    return firstEmail.slice(0, atIndex).trim();
  }
  return '';
}

function formatCleanName(rawName: string, role?: 'host' | 'guest'): string {
  const trimmed = rawName.trim();
  if (!trimmed || trimmed === 'Host (Admin)') {
    return role === 'host' ? 'Host' : 'Guest';
  }
  return trimmed;
}

function getInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'U';
  const parts = cleaned.split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function formatChatTime(isoString: string): string {
  try {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatMeetingDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safeSeconds / 3600);
  const mins = Math.floor((safeSeconds % 3600) / 60);
  const secs = safeSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

function formatDurationReadable(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const rem = secs % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${rem}s`;
  if (mins > 0) return `${mins}m ${rem}s`;
  return `${rem}s`;
}

function playKnockChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };

    playTone(587.33, now, 0.16);
    playTone(880, now + 0.14, 0.24);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore audio context restrictions
  }
}

interface RemoteParticipantTileProps {
  peer: RemotePeerView;
  isFilmstrip?: boolean;
  isPinned?: boolean;
  onTogglePin: (id: string) => void;
  onAudioBlockedChange: (socketId: string, blocked: boolean) => void;
}

function RemoteParticipantTile({
  peer,
  isFilmstrip = false,
  isPinned = false,
  onTogglePin,
  onAudioBlockedChange,
}: RemoteParticipantTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const displayName = formatCleanName(peer.name, peer.role);
  const isSpeaking = useActiveSpeaker(
    peer.stream,
    peer.micEnabled && peer.linkState === 'connected'
  );

  const attemptPlayback = useCallback(async () => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = false;
    try {
      await el.play();
      onAudioBlockedChange(peer.socketId, false);
    } catch {
      onAudioBlockedChange(peer.socketId, true);
    }
  }, [onAudioBlockedChange, peer.socketId]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== peer.stream) {
      el.srcObject = peer.stream;
    }
    attemptPlayback();
  }, [peer.stream, peer.streamVersion, peer.hasVideo, attemptPlayback]);

  return (
    <div
      className={`relative bg-slate-900 rounded-xl overflow-hidden flex items-center justify-center transition-all duration-200 ${
        isSpeaking
          ? 'border-2 border-blue-500 ring-2 ring-blue-500/40 shadow-[0_0_24px_rgba(59,130,246,0.35)]'
          : 'border border-slate-800'
      } ${
        isFilmstrip
          ? 'w-44 sm:w-56 lg:w-full aspect-video shrink-0'
          : 'w-full aspect-video max-h-[68vh]'
      }`}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={false}
        className={`w-full h-full ${
          peer.isScreenSharing ? 'object-contain bg-slate-950' : 'object-cover'
        } ${
          peer.hasVideo
            ? 'opacity-100'
            : 'opacity-0 absolute inset-0 pointer-events-none'
        }`}
      />

      {!peer.hasVideo && (
        <div className="flex flex-col items-center justify-center gap-2 p-3 text-center">
          <div className="relative">
            {isSpeaking && (
              <span className="absolute -inset-2 rounded-full bg-blue-500/25 animate-ping" />
            )}
            <div
              className={`relative w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center text-sm sm:text-base font-bold transition-colors ${
                isSpeaking
                  ? 'bg-blue-600/30 border-2 border-blue-400 text-white'
                  : 'bg-slate-800 border border-slate-700 text-slate-300'
              }`}
            >
              {getInitials(displayName)}
            </div>
          </div>
          <p className="text-[11px] sm:text-xs font-medium text-slate-400">
            {isSpeaking
              ? 'Speaking...'
              : peer.linkState === 'connected'
              ? 'Audio Only'
              : 'Connecting...'}
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={() => onTogglePin(peer.socketId)}
        title={isPinned ? 'Unpin' : `Pin ${displayName}`}
        className={`absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
          isPinned
            ? 'bg-blue-600 text-white border-blue-500'
            : 'bg-slate-950/75 hover:bg-slate-900 text-slate-200 border-slate-700/80'
        }`}
      >
        {isPinned ? (
          <>
            <PinOff className="w-3 h-3" aria-hidden="true" />
            <span>Unpin</span>
          </>
        ) : (
          <>
            <Pin className="w-3 h-3" aria-hidden="true" />
            <span>{peer.isScreenSharing ? 'Pin Screen' : 'Pin'}</span>
          </>
        )}
      </button>

      {peer.audioBlocked && (
        <button
          type="button"
          onClick={attemptPlayback}
          className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white shadow cursor-pointer"
        >
          <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Enable Audio</span>
        </button>
      )}

      <div
        className={`absolute bottom-2 left-2 sm:bottom-3 sm:left-3 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md text-[11px] sm:text-xs font-medium flex items-center gap-1.5 max-w-[calc(100%-1rem)] border transition-colors ${
          isSpeaking
            ? 'bg-blue-950/90 border-blue-500/70 text-white'
            : 'bg-slate-950/85 border-slate-800 text-slate-100'
        }`}
      >
        {peer.role === 'host' && (
          <Crown className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-400 shrink-0" />
        )}
        <span className="truncate">{displayName}</span>
        {isSpeaking ? (
          <SpeakingWaveIcon />
        ) : !peer.micEnabled ? (
          <MicOff className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-red-400 shrink-0" />
        ) : null}
      </div>
    </div>
  );
}

export function MeetingRoom() {
  const { roomId = '' } = useParams<{ roomId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const normalizedRoomId = roomId.trim().toUpperCase();
  const isHost = searchParams.get('role') === 'host';
  const hostCustomName = searchParams.get('name')?.trim() || '';
  const inviteeParam = searchParams.get('invitee')?.trim() || '';
  const role: 'host' | 'guest' = isHost ? 'host' : 'guest';

  const [, setAppointment] = useState<Appointment | null>(null);
  const [guestNameInput, setGuestNameInput] = useState(inviteeParam);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [lobbyState, setLobbyState] = useState<LobbyState>(
    isHost ? 'admitted' : 'prejoin'
  );
  const [declineReason, setDeclineReason] = useState<string | null>(null);
  const [removedReason, setRemovedReason] = useState<string | null>(null);
  const [expiredReason, setExpiredReason] = useState<string | null>(null);
  const [waitingParticipants, setWaitingParticipants] = useState<
    WaitingParticipant[]
  >([]);

  const [isSidebarOpen, setIsSidebarOpen] = useState(
  () => typeof window !== 'undefined' && window.innerWidth >= 1024
);
  const [activeSidebarTab, setActiveSidebarTab] =
    useState<SidebarTab>('participants');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [mySocketId, setMySocketId] = useState('');

  // Pinning, Chat Emojis & Live Emoji Reactions
  const [pinnedTargetId, setPinnedTargetId] = useState<string | null>(null);
  const [isReactionMenuOpen, setIsReactionMenuOpen] = useState(false);
  const [isChatEmojiOpen, setIsChatEmojiOpen] = useState(false);
  const [floatingReactions, setFloatingReactions] = useState<
    FloatingReaction[]
  >([]);

  // Synced Live Meeting Timer + Individual User Time Spent
  const [meetingStartedAt, setMeetingStartedAt] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const userJoinedAtRef = useRef<number | null>(null);
  const [leaveSummary, setLeaveSummary] = useState<{
    userSpentSeconds: number;
    overallMeetingSeconds: number;
  } | null>(null);

  // Camera Background Effects (Virtual Scenes + Low-Latency Processor)
  const [bgEffect, setBgEffect] = useState<BackgroundEffectId>('none');
  const [isEffectsMenuOpen, setIsEffectsMenuOpen] = useState(false);
  const [effectsLoading, setEffectsLoading] = useState(false);
  const bgEffectRef = useRef<BackgroundEffectId>('none');
  const processedStreamRef = useRef<MediaStream | null>(null);
  const bgProcessorRef = useRef<VirtualBackgroundProcessor | null>(null);

  const [remotePeers, setRemotePeers] = useState<RemotePeerView[]>([]);
  const [leftCall, setLeftCall] = useState(false);

  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [hasLocalAudio, setHasLocalAudio] = useState(false);
  const [hasLocalVideo, setHasLocalVideo] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [localMediaStream, setLocalMediaStream] = useState<MediaStream | null>(null);
  const isLocalSpeaking = useActiveSpeaker(
    localMediaStream,
    micEnabled && hasLocalAudio && !leftCall
  );
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);

  type PeerSessionMap = Map<string, PeerSession>;
  type PeerSummaryMap = Map<string, PeerSummary>;
  type PeerMediaCache = Map<
    string,
    { micEnabled: boolean; camEnabled: boolean; isScreenSharing: boolean }
  >;
  const peerSessionsRef = useRef<PeerSessionMap>(new Map());
  const knownPeersRef = useRef<PeerSummaryMap>(new Map());
  const peerMediaStateCacheRef = useRef<PeerMediaCache>(new Map());

  const hasLeftRef = useRef(false);
  const lobbyStateRef = useRef<LobbyState>(lobbyState);
  const appointmentRef = useRef<Appointment | null>(null);
  const guestNameRef = useRef(inviteeParam);
  const micEnabledRef = useRef(micEnabled);
  const camEnabledRef = useRef(camEnabled);
  const isScreenSharingRef = useRef(isScreenSharing);
  const isSidebarOpenRef = useRef(isSidebarOpen);
  const activeSidebarTabRef = useRef<SidebarTab>(activeSidebarTab);
  const meetingStartedAtRef = useRef<number | null>(null);

  useEffect(() => {
    lobbyStateRef.current = lobbyState;
  }, [lobbyState]);

  useEffect(() => {
    guestNameRef.current = guestNameInput;
  }, [guestNameInput]);

  useEffect(() => {
    micEnabledRef.current = micEnabled;
  }, [micEnabled]);

  useEffect(() => {
    camEnabledRef.current = camEnabled;
  }, [camEnabled]);

  useEffect(() => {
    isScreenSharingRef.current = isScreenSharing;
  }, [isScreenSharing]);

  useEffect(() => {
    bgEffectRef.current = bgEffect;
  }, [bgEffect]);

  useEffect(() => {
    meetingStartedAtRef.current = meetingStartedAt;
  }, [meetingStartedAt]);

  useEffect(() => {
    isSidebarOpenRef.current = isSidebarOpen;
    if (isSidebarOpen && activeSidebarTab === 'chat') {
      setUnreadChatCount(0);
    }
  }, [isSidebarOpen, activeSidebarTab]);

  useEffect(() => {
    activeSidebarTabRef.current = activeSidebarTab;
    if (isSidebarOpen && activeSidebarTab === 'chat') {
      setUnreadChatCount(0);
    }
  }, [activeSidebarTab, isSidebarOpen]);

  useEffect(() => {
    if (isSidebarOpen && activeSidebarTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages, isSidebarOpen, activeSidebarTab]);

  // Live Meeting Duration Timer tick
  useEffect(() => {
    if (
      !meetingStartedAt ||
      leftCall ||
      lobbyState === 'expired' ||
      (!isHost && lobbyState !== 'admitted')
    ) {
      return;
    }

    const updateTick = () => {
      setElapsedSeconds(
        Math.max(0, Math.floor((Date.now() - meetingStartedAt) / 1000))
      );
    };

    updateTick();
    const intervalId = setInterval(updateTick, 1000);
    return () => clearInterval(intervalId);
  }, [meetingStartedAt, leftCall, isHost, lobbyState]);

  const resolveDisplayName = useCallback(() => {
    if (role === 'host') return hostCustomName || 'Host';
    const customName = guestNameRef.current.trim();
    if (customName) return customName;
    if (inviteeParam) return inviteeParam;
    const emailPrefix = extractNameFromEmail(appointmentRef.current?.email);
    return emailPrefix || appointmentRef.current?.fullName || 'Guest';
  }, [role, hostCustomName, inviteeParam]);

  const getActiveOutgoingVideoTrack = useCallback((): MediaStreamTrack | null => {
    if (isScreenSharingRef.current && screenStreamRef.current) {
      return screenStreamRef.current.getVideoTracks()[0] ?? null;
    }
    if (bgEffectRef.current !== 'none' && processedStreamRef.current) {
      return processedStreamRef.current.getVideoTracks()[0] ?? null;
    }
    return localStreamRef.current?.getVideoTracks()[0] ?? null;
  }, []);

  const attachLocalStreamToVideo = useCallback(() => {
    const el = localVideoRef.current;
    if (!el) return;
    const activeStream = isScreenSharingRef.current
      ? screenStreamRef.current
      : bgEffectRef.current !== 'none' && processedStreamRef.current
      ? processedStreamRef.current
      : localStreamRef.current;
    if (el.srcObject !== activeStream) {
      el.srcObject = activeStream || null;
      if (activeStream) {
        el.play().catch(() => {});
      }
    }
  }, []);

  useEffect(() => {
    attachLocalStreamToVideo();
  }, [
    lobbyState,
    leftCall,
    isScreenSharing,
    camEnabled,
    bgEffect,
    pinnedTargetId,
    remotePeers.length,
    attachLocalStreamToVideo,
  ]);

  const replaceVideoTrackForAllPeers = useCallback(
    async (newTrack: MediaStreamTrack | null) => {
      for (const session of Array.from(peerSessionsRef.current.values())) {
        const videoTransceiver = session.pc
          .getTransceivers()
          .find(
            (t: RTCRtpTransceiver) =>
              t.sender?.track?.kind === 'video' ||
              t.receiver?.track?.kind === 'video'
          );
        if (videoTransceiver) {
          if (newTrack) {
            videoTransceiver.direction = 'sendrecv';
            await videoTransceiver.sender.replaceTrack(newTrack);
          } else {
            await videoTransceiver.sender.replaceTrack(null);
            videoTransceiver.direction = 'recvonly';
          }
        }
      }
    },
    []
  );

  const stopBackgroundEffectPipeline = useCallback(() => {
    bgProcessorRef.current?.stop();
    processedStreamRef.current = null;
  }, []);

  const applyBackgroundEffect = useCallback(
    async (effect: BackgroundEffectId) => {
      setIsEffectsMenuOpen(false);
      if (effect === bgEffectRef.current) return;

      const rawStream = localStreamRef.current;
      const rawVideoTrack = rawStream?.getVideoTracks()[0] ?? null;

      if (effect === 'none' || !rawStream || !rawVideoTrack) {
        stopBackgroundEffectPipeline();
        setBgEffect('none');
        bgEffectRef.current = 'none';
        if (!isScreenSharingRef.current) {
          await replaceVideoTrackForAllPeers(rawVideoTrack);
          attachLocalStreamToVideo();
        }
        return;
      }

      setEffectsLoading(true);
      try {
        if (!bgProcessorRef.current) {
          bgProcessorRef.current = new VirtualBackgroundProcessor();
        }
        const processedStream = await bgProcessorRef.current.start(
          rawVideoTrack,
          effect
        );
        processedStreamRef.current = processedStream;
        setBgEffect(effect);
        bgEffectRef.current = effect;

        const processedTrack = processedStream?.getVideoTracks()[0] ?? null;
        if (!isScreenSharingRef.current && processedTrack) {
          await replaceVideoTrackForAllPeers(processedTrack);
          attachLocalStreamToVideo();
        }
      } catch {
        setMediaNotice('Could not load virtual background.');
        stopBackgroundEffectPipeline();
        setBgEffect('none');
        bgEffectRef.current = 'none';
      } finally {
        setEffectsLoading(false);
      }
    },
    [
      attachLocalStreamToVideo,
      replaceVideoTrackForAllPeers,
      stopBackgroundEffectPipeline,
    ]
  );

  const updateRemotePeerView = useCallback(
    (
      socketId: string,
      updater: (prev: RemotePeerView) => RemotePeerView
    ) => {
      setRemotePeers((prev) =>
        prev.map((item) => (item.socketId === socketId ? updater(item) : item))
      );
    },
    []
  );

  const handleAudioBlockedChange = useCallback(
    (socketId: string, blocked: boolean) => {
      updateRemotePeerView(socketId, (prev) =>
        prev.audioBlocked === blocked ? prev : { ...prev, audioBlocked: blocked }
      );
    },
    [updateRemotePeerView]
  );

  const emitMediaState = useCallback(
    (overrides?: {
      micEnabled?: boolean;
      camEnabled?: boolean;
      isScreenSharing?: boolean;
      targetSocketId?: string;
    }) => {
      const socket = getSocket();
      if (!socket.connected) return;
      socket.emit('media-state-changed', {
        roomId: normalizedRoomId,
        targetSocketId: overrides?.targetSocketId,
        micEnabled: overrides?.micEnabled ?? micEnabledRef.current,
        camEnabled: overrides?.camEnabled ?? camEnabledRef.current,
        isScreenSharing:
          overrides?.isScreenSharing ?? isScreenSharingRef.current,
      });
    },
    [normalizedRoomId]
  );

  const stopAllMedia = useCallback(() => {
    stopBackgroundEffectPipeline();
    setLocalMediaStream(null);
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((track) => track.stop());
      screenStreamRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
  }, [stopBackgroundEffectPipeline]);

  const closeSinglePeerSession = useCallback((targetSocketId: string) => {
    const session = peerSessionsRef.current.get(targetSocketId);
    if (session) {
      if (session.iceRestartTimer) {
        clearTimeout(session.iceRestartTimer);
        session.iceRestartTimer = null;
      }
      session.pc.onicecandidate = null;
      session.pc.ontrack = null;
      session.pc.onnegotiationneeded = null;
      session.pc.onconnectionstatechange = null;
      session.pc.oniceconnectionstatechange = null;
      session.pc.close();
      peerSessionsRef.current.delete(targetSocketId);
      peerMediaStateCacheRef.current.delete(targetSocketId);
    }
    knownPeersRef.current.delete(targetSocketId);
    setPinnedTargetId((prev) => (prev === targetSocketId ? null : prev));
    setRemotePeers((prev) =>
      prev.filter((item) => item.socketId !== targetSocketId)
    );
  }, []);

  const closeAllPeerSessions = useCallback(() => {
    for (const socketId of Array.from(peerSessionsRef.current.keys())) {
      closeSinglePeerSession(socketId);
    }
    knownPeersRef.current.clear();
    peerMediaStateCacheRef.current.clear();
    setPinnedTargetId(null);
    setRemotePeers([]);
  }, [closeSinglePeerSession]);

  const captureLeaveTimingSummary = useCallback(() => {
    const now = Date.now();
    const userSpentSeconds = userJoinedAtRef.current
      ? Math.max(1, Math.floor((now - userJoinedAtRef.current) / 1000))
      : 0;
    const overallMeetingSeconds = meetingStartedAtRef.current
      ? Math.max(
          userSpentSeconds,
          Math.floor((now - meetingStartedAtRef.current) / 1000)
        )
      : userSpentSeconds;
    setLeaveSummary({ userSpentSeconds, overallMeetingSeconds });
  }, []);

  const attachNegotiationHandler = useCallback(
    (session: PeerSession) => {
      session.pc.onnegotiationneeded = async () => {
        if (hasLeftRef.current) return;
        const socket = getSocket();
        try {
          session.makingOffer = true;
          await session.pc.setLocalDescription();
          if (session.pc.localDescription) {
            socket.emit('webrtc-offer', {
              roomId: normalizedRoomId,
              targetSocketId: session.socketId,
              offer: session.pc.localDescription,
            });
          }
        } catch (err) {
          console.error('[YJK Meet] Renegotiation error:', err);
        } finally {
          session.makingOffer = false;
        }
      };
    },
    [normalizedRoomId]
  );

  const createPeerSession = useCallback(
    (
      peer: PeerSummary,
      options?: { deferNegotiation?: boolean }
    ): PeerSession => {
      const existingSession = peerSessionsRef.current.get(peer.socketId);
      if (existingSession) {
        if (existingSession.iceRestartTimer) {
          clearTimeout(existingSession.iceRestartTimer);
        }
        existingSession.pc.onicecandidate = null;
        existingSession.pc.ontrack = null;
        existingSession.pc.onnegotiationneeded = null;
        existingSession.pc.onconnectionstatechange = null;
        existingSession.pc.oniceconnectionstatechange = null;
        existingSession.pc.close();
        peerSessionsRef.current.delete(peer.socketId);
      }

      const pc = new RTCPeerConnection({
        iceServers: ICE_SERVERS,
        iceCandidatePoolSize: 10,
      });

      const remoteStream = new MediaStream();
      const cleanPeerName = formatCleanName(peer.name, peer.role);

      const session: PeerSession = {
        socketId: peer.socketId,
        role: peer.role,
        name: cleanPeerName,
        pc,
        stream: remoteStream,
        pendingIceCandidates: [],
        makingOffer: false,
        ignoreOffer: false,
        iceRestartTimer: null,
      };

      peerSessionsRef.current.set(peer.socketId, session);

      const cachedMedia = peerMediaStateCacheRef.current.get(peer.socketId);
      setRemotePeers((prev) => [
        ...prev.filter((item) => item.socketId !== peer.socketId),
        {
          socketId: peer.socketId,
          role: peer.role,
          name: cleanPeerName,
          stream: remoteStream,
          streamVersion: 0,
          hasVideo: Boolean(
            cachedMedia && (cachedMedia.camEnabled || cachedMedia.isScreenSharing)
          ),
          micEnabled: cachedMedia ? cachedMedia.micEnabled : true,
          isScreenSharing: cachedMedia ? cachedMedia.isScreenSharing : false,
          linkState: 'connecting',
          audioBlocked: false,
        },
      ]);

      if (!options?.deferNegotiation) {
        attachNegotiationHandler(session);
      }

      const stream = localStreamRef.current;
      const audioTracks = stream ? stream.getAudioTracks() : [];

      if (audioTracks.length > 0 && stream) {
        audioTracks.forEach((track) => pc.addTrack(track, stream));
      } else {
        pc.addTransceiver('audio', { direction: 'recvonly' });
      }

      const activeVideoTrack = getActiveOutgoingVideoTrack();
      if (activeVideoTrack) {
        const ownerStream = isScreenSharingRef.current
          ? screenStreamRef.current
          : bgEffectRef.current !== 'none' && processedStreamRef.current
          ? processedStreamRef.current
          : stream;
        if (ownerStream) {
          pc.addTrack(activeVideoTrack, ownerStream);
        }
      } else {
        pc.addTransceiver('video', { direction: 'recvonly' });
      }

      pc.onicecandidate = (event) => {
        if (event.candidate && !hasLeftRef.current) {
          const socket = getSocket();
          socket.emit('webrtc-ice-candidate', {
            roomId: normalizedRoomId,
            targetSocketId: peer.socketId,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (event) => {
        const incomingTrack = event.track;

        remoteStream
          .getTracks()
          .filter(
            (t) => t.kind === incomingTrack.kind && t.id !== incomingTrack.id
          )
          .forEach((t) => remoteStream.removeTrack(t));

        if (!remoteStream.getTracks().some((t) => t.id === incomingTrack.id)) {
          remoteStream.addTrack(incomingTrack);
        }

        if (incomingTrack.kind === 'video') {
          const isLive =
            incomingTrack.readyState === 'live' && !incomingTrack.muted;

          updateRemotePeerView(peer.socketId, (prev) => ({
            ...prev,
            hasVideo: isLive || prev.hasVideo,
            streamVersion: prev.streamVersion + 1,
          }));

          incomingTrack.onunmute = () => {
            updateRemotePeerView(peer.socketId, (prev) => ({
              ...prev,
              hasVideo: true,
              streamVersion: prev.streamVersion + 1,
            }));
          };

          incomingTrack.onended = () => {
            updateRemotePeerView(peer.socketId, (prev) => ({
              ...prev,
              hasVideo: false,
            }));
          };
        } else {
          updateRemotePeerView(peer.socketId, (prev) => ({
            ...prev,
            streamVersion: prev.streamVersion + 1,
          }));
        }
      };

      const scheduleIceRestart = () => {
        if (session.iceRestartTimer) {
          clearTimeout(session.iceRestartTimer);
        }
        session.iceRestartTimer = setTimeout(() => {
          if (
            hasLeftRef.current ||
            peerSessionsRef.current.get(peer.socketId) !== session
          ) {
            return;
          }
          if (
            pc.iceConnectionState === 'disconnected' ||
            pc.iceConnectionState === 'failed' ||
            pc.connectionState === 'disconnected' ||
            pc.connectionState === 'failed'
          ) {
            if (typeof pc.restartIce === 'function') {
              pc.restartIce();
            }
          }
        }, 1200);
      };

      const handleStateUpdate = () => {
        if (hasLeftRef.current) return;
        const conn = pc.connectionState;
        const ice = pc.iceConnectionState;

        if (conn === 'connected' || ice === 'connected' || ice === 'completed') {
          if (session.iceRestartTimer) {
            clearTimeout(session.iceRestartTimer);
            session.iceRestartTimer = null;
          }
          updateRemotePeerView(peer.socketId, (prev) => ({
            ...prev,
            linkState: 'connected',
          }));
          emitMediaState({ targetSocketId: peer.socketId });
        } else if (conn === 'connecting' || ice === 'checking') {
          updateRemotePeerView(peer.socketId, (prev) => ({
            ...prev,
            linkState: 'connecting',
          }));
        } else if (conn === 'disconnected' || ice === 'disconnected') {
          updateRemotePeerView(peer.socketId, (prev) => ({
            ...prev,
            linkState: 'reconnecting',
          }));
          scheduleIceRestart();
        } else if (conn === 'failed' || ice === 'failed') {
          updateRemotePeerView(peer.socketId, (prev) => ({
            ...prev,
            linkState: 'reconnecting',
          }));
          if (typeof pc.restartIce === 'function') {
            pc.restartIce();
          }
        }
      };

      pc.onconnectionstatechange = handleStateUpdate;
      pc.oniceconnectionstatechange = handleStateUpdate;

      return session;
    },
    [
      attachNegotiationHandler,
      emitMediaState,
      getActiveOutgoingVideoTrack,
      normalizedRoomId,
      updateRemotePeerView,
    ]
  );

  const flushPendingIceCandidates = useCallback(async (session: PeerSession) => {
    const queued = [...session.pendingIceCandidates];
    session.pendingIceCandidates = [];
    for (const candidate of queued) {
      try {
        await session.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        if (!session.ignoreOffer) {
          console.warn('[YJK Meet] Failed to add queued ICE candidate:', err);
        }
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    hasLeftRef.current = false;

    const socket = getSocket();

    const emitJoinRoom = () => {
      if (cancelled || hasLeftRef.current) return;
      if (socket.id) {
        setMySocketId(socket.id);
      }
      if (!userJoinedAtRef.current) {
        userJoinedAtRef.current = Date.now();
      }
      socket.emit('join-room', {
        roomId: normalizedRoomId,
        role,
        name: resolveDisplayName(),
        email: inviteeParam || appointmentRef.current?.email || '',
      });

      if (role === 'guest') {
        socket.emit('user-joined-meeting', { roomId: normalizedRoomId });
      }
    };

    const emitLobbyKnock = () => {
      if (cancelled || hasLeftRef.current) return;
      if (socket.id) {
        setMySocketId(socket.id);
      }
      socket.emit('request-join', {
        roomId: normalizedRoomId,
        name: resolveDisplayName(),
        email: inviteeParam || appointmentRef.current?.email || '',
      });
    };

    const initializeRoom = async () => {
      const loadedAppointment = await fetchAppointmentByRoom(
        normalizedRoomId
      ).catch(() => null);

      if (cancelled) return;

      if (loadedAppointment) {
        setAppointment(loadedAppointment);
        appointmentRef.current = loadedAppointment;

        if (loadedAppointment.meetingExpired) {
          setExpiredReason('This meeting has ended and the link has expired.');
          setLobbyState('expired');
          lobbyStateRef.current = 'expired';
          return;
        }

        if (!guestNameRef.current) {
          const defaultGuestName =
            inviteeParam ||
            extractNameFromEmail(loadedAppointment.email) ||
            loadedAppointment.fullName ||
            '';
          if (defaultGuestName) {
            setGuestNameInput(defaultGuestName);
            guestNameRef.current = defaultGuestName;
          }
        }
      }

      let acquiredStream: MediaStream | null = null;
      if (navigator.mediaDevices?.getUserMedia) {
        try {
          acquiredStream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          if (!cancelled) {
            setHasLocalAudio(acquiredStream.getAudioTracks().length > 0);
            setHasLocalVideo(acquiredStream.getVideoTracks().length > 0);
            setMicEnabled(true);
            setCamEnabled(true);
            setMediaNotice(null);
          }
        } catch {
          try {
            acquiredStream = await navigator.mediaDevices.getUserMedia({
              video: false,
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
            });
            if (!cancelled) {
              setHasLocalAudio(acquiredStream.getAudioTracks().length > 0);
              setHasLocalVideo(false);
              setMicEnabled(true);
              setCamEnabled(false);
              setMediaNotice(
                'Camera unavailable. Joined with microphone audio only.'
              );
            }
          } catch {
            if (!cancelled) {
              setHasLocalAudio(false);
              setHasLocalVideo(false);
              setMicEnabled(false);
              setCamEnabled(false);
              setMediaNotice(
                'Camera and microphone unavailable. Joined in listen-only mode.'
              );
            }
          }
        }
      } else if (!cancelled) {
        setHasLocalAudio(false);
        setHasLocalVideo(false);
        setMicEnabled(false);
        setCamEnabled(false);
        setMediaNotice(
          'Browser media devices unavailable. Joined in listen-only mode.'
        );
      }

      if (cancelled) {
        acquiredStream?.getTracks().forEach((t) => t.stop());
        return;
      }

      localStreamRef.current = acquiredStream;
      setLocalMediaStream(acquiredStream);
      attachLocalStreamToVideo();

      const syncSocketPresence = () => {
        if (cancelled || hasLeftRef.current) return;
        if (socket.id) {
          setMySocketId(socket.id);
        }
        if (role === 'host' || lobbyStateRef.current === 'admitted') {
          emitJoinRoom();
        } else if (lobbyStateRef.current === 'waiting') {
          emitLobbyKnock();
        }
      };

      if (socket.connected) {
        syncSocketPresence();
      }
      socket.on('connect', syncSocketPresence);

      const handleMeetingExpired = (payload: {
        roomId?: string;
        reason?: string;
      }) => {
        if (cancelled) return;
        if (
          payload?.roomId &&
          payload.roomId.toUpperCase() !== normalizedRoomId
        ) {
          return;
        }
        hasLeftRef.current = true;
        stopAllMedia();
        setLocalMediaStream(null);
        closeAllPeerSessions();
        setExpiredReason(
          payload?.reason || 'This meeting has ended and the link has expired.'
        );
        setLobbyState('expired');
        lobbyStateRef.current = 'expired';
      };

      const handleWaitingListUpdated = (payload: {
        roomId: string;
        waitingParticipants: WaitingParticipant[];
      }) => {
        if (cancelled || role !== 'host') return;
        if (payload?.roomId?.toUpperCase() !== normalizedRoomId) return;
        const incoming = payload.waitingParticipants || [];
        setWaitingParticipants((prev) => {
          if (incoming.length > prev.length) {
            playKnockChime();
            setIsSidebarOpen(true);
            setActiveSidebarTab('participants');
          }
          return incoming;
        });
      };

      const handleJoinApproved = (payload: { roomId: string }) => {
        if (cancelled || role !== 'guest') return;
        if (payload?.roomId?.toUpperCase() !== normalizedRoomId) return;
        setDeclineReason(null);
        setLobbyState('admitted');
        lobbyStateRef.current = 'admitted';
        emitJoinRoom();
      };

      const handleJoinDeclined = (payload: {
        roomId: string;
        reason?: string;
      }) => {
        if (cancelled || role !== 'guest') return;
        if (payload?.roomId?.toUpperCase() !== normalizedRoomId) return;
        setLobbyState('declined');
        lobbyStateRef.current = 'declined';
        setDeclineReason(
          payload.reason || 'The host did not admit you to this session.'
        );
      };

      const handleForceMute = (payload: { roomId: string }) => {
        if (cancelled) return;
        if (payload?.roomId?.toUpperCase() !== normalizedRoomId) return;
        const stream = localStreamRef.current;
        if (stream) {
          stream.getAudioTracks().forEach((track) => {
            track.enabled = false;
          });
        }
        setMicEnabled(false);
        micEnabledRef.current = false;
        emitMediaState({ micEnabled: false });
        setMediaNotice('The host muted your microphone.');
      };

      const handleForceCameraOff = (payload: { roomId: string }) => {
        if (cancelled) return;
        if (payload?.roomId?.toUpperCase() !== normalizedRoomId) return;
        if (localStreamRef.current) {
          localStreamRef.current.getVideoTracks().forEach((track) => {
            track.enabled = false;
          });
        }
        if (processedStreamRef.current) {
          processedStreamRef.current.getVideoTracks().forEach((track) => {
            track.enabled = false;
          });
        }
        setCamEnabled(false);
        camEnabledRef.current = false;
        setIsEffectsMenuOpen(false);
        emitMediaState({ camEnabled: false });
        setMediaNotice('The host turned off your camera.');
      };

      const handleForceStopScreenShare = (payload: { roomId: string }) => {
        if (cancelled) return;
        if (payload?.roomId?.toUpperCase() !== normalizedRoomId) return;
        if (!isScreenSharingRef.current) return;
        if (screenStreamRef.current) {
          screenStreamRef.current.getTracks().forEach((t) => t.stop());
          screenStreamRef.current = null;
        }
        setIsScreenSharing(false);
        isScreenSharingRef.current = false;
        const restoredTrack =
          bgEffectRef.current !== 'none' && processedStreamRef.current
            ? processedStreamRef.current.getVideoTracks()[0] ?? null
            : localStreamRef.current?.getVideoTracks()[0] ?? null;
        replaceVideoTrackForAllPeers(restoredTrack).catch(() => {});
        attachLocalStreamToVideo();
        emitMediaState({
          isScreenSharing: false,
          camEnabled: Boolean(restoredTrack && camEnabledRef.current),
        });
        setMediaNotice('The host stopped your screen share.');
      };

      const handleReactionReceived = (payload: {
        id: string;
        roomId: string;
        emoji: string;
        senderName: string;
      }) => {
        if (cancelled || !payload?.emoji) return;
        if (payload.roomId?.toUpperCase() !== normalizedRoomId) return;
        const item: FloatingReaction = {
          id: payload.id || `${Date.now()}`,
          emoji: payload.emoji,
          senderName: formatCleanName(payload.senderName),
          leftPercent: 18 + Math.floor(Math.random() * 64),
        };
        setFloatingReactions((prev) => [...prev.slice(-12), item]);
        setTimeout(() => {
          setFloatingReactions((prev) => prev.filter((r) => r.id !== item.id));
        }, 3200);
      };

      const handleRemovedFromMeeting = (payload: {
        roomId: string;
        reason?: string;
      }) => {
        if (cancelled) return;
        if (payload?.roomId?.toUpperCase() !== normalizedRoomId) return;
        hasLeftRef.current = true;
        captureLeaveTimingSummary();
        stopAllMedia();
        closeAllPeerSessions();
        setRemovedReason(
          payload?.reason || 'You were removed from the meeting by the host.'
        );
        setLeftCall(true);
      };

      const handleRoomTimer = (payload: {
        roomId: string;
        startedAt?: number;
      }) => {
        if (cancelled) return;
        if (payload?.roomId?.toUpperCase() !== normalizedRoomId) return;
        if (typeof payload.startedAt === 'number' && payload.startedAt > 0) {
          setMeetingStartedAt(payload.startedAt);
        }
      };

      const handleChatHistory = (payload: {
        roomId: string;
        messages: ChatMessage[];
      }) => {
        if (cancelled) return;
        if (payload?.roomId?.toUpperCase() !== normalizedRoomId) return;
        setChatMessages(payload.messages || []);
      };

      const handleChatMessage = (message: ChatMessage) => {
        if (cancelled || !message?.id) return;
        if (message.roomId?.toUpperCase() !== normalizedRoomId) return;

        setChatMessages((prev) =>
          prev.some((m) => m.id === message.id) ? prev : [...prev, message]
        );

        const isFromMe = Boolean(
          socket.id && message.senderSocketId === socket.id
        );
        const isChatCurrentlyVisible =
          isSidebarOpenRef.current && activeSidebarTabRef.current === 'chat';

        if (!isFromMe && !isChatCurrentlyVisible) {
          setUnreadChatCount((prev) => prev + 1);
        }
      };

      const handleRoomPeers = (payload: {
        roomId: string;
        peers: PeerSummary[];
        startedAt?: number;
      }) => {
        if (cancelled) return;
        if (typeof payload?.startedAt === 'number' && payload.startedAt > 0) {
          setMeetingStartedAt(payload.startedAt);
        }
        if (!payload?.peers?.length) return;
        for (const peer of payload.peers) {
          if (peer.socketId === socket.id) continue;
          const normalizedPeer: PeerSummary = {
            ...peer,
            name: formatCleanName(peer.name, peer.role),
          };
          knownPeersRef.current.set(peer.socketId, normalizedPeer);
          createPeerSession(normalizedPeer, { deferNegotiation: false });
        }
        emitMediaState();
      };

      const handlePeerJoined = (peer: PeerSummary) => {
        if (cancelled || !peer?.socketId || peer.socketId === socket.id) return;
        const cleanPeerName = formatCleanName(peer.name, peer.role);
        const normalizedPeer: PeerSummary = { ...peer, name: cleanPeerName };
        knownPeersRef.current.set(peer.socketId, normalizedPeer);

        const existingSession = peerSessionsRef.current.get(peer.socketId);
        if (existingSession) {
          existingSession.name = cleanPeerName;
          existingSession.role = peer.role;
        }

        setRemotePeers((prev) =>
          prev.map((item) =>
            item.socketId === peer.socketId
              ? { ...item, name: cleanPeerName, role: peer.role }
              : item
          )
        );
        emitMediaState({ targetSocketId: peer.socketId });
      };

      const handlePeerMediaState = (payload: {
        fromSocketId: string;
        micEnabled: boolean;
        camEnabled: boolean;
        isScreenSharing: boolean;
      }) => {
        if (cancelled || !payload?.fromSocketId) return;
        peerMediaStateCacheRef.current.set(payload.fromSocketId, {
          micEnabled: Boolean(payload.micEnabled),
          camEnabled: Boolean(payload.camEnabled),
          isScreenSharing: Boolean(payload.isScreenSharing),
        });
        updateRemotePeerView(payload.fromSocketId, (prev) => ({
          ...prev,
          micEnabled: Boolean(payload.micEnabled),
          isScreenSharing: Boolean(payload.isScreenSharing),
          hasVideo: Boolean(payload.camEnabled || payload.isScreenSharing),
        }));
      };

      const handleOffer = async (payload: {
        fromSocketId: string;
        offer: RTCSessionDescriptionInit;
      }) => {
        if (cancelled || !payload?.fromSocketId || !payload?.offer) return;

        let session = peerSessionsRef.current.get(payload.fromSocketId);
        let newlyCreated = false;

        if (!session) {
          const knownPeer = knownPeersRef.current.get(payload.fromSocketId);
          session = createPeerSession(
            {
              socketId: payload.fromSocketId,
              role: knownPeer?.role || 'guest',
              name: knownPeer?.name || 'Participant',
            },
            { deferNegotiation: true }
          );
          newlyCreated = true;
        }

        const myId = socket.id || '';
        const polite = myId < payload.fromSocketId;
        const offerCollision =
          session.makingOffer || session.pc.signalingState !== 'stable';

        session.ignoreOffer = !polite && offerCollision;
        if (session.ignoreOffer) return;

        try {
          await session.pc.setRemoteDescription(
            new RTCSessionDescription(payload.offer)
          );
          await flushPendingIceCandidates(session);
          await session.pc.setLocalDescription();
          if (session.pc.localDescription) {
            socket.emit('webrtc-answer', {
              roomId: normalizedRoomId,
              targetSocketId: payload.fromSocketId,
              answer: session.pc.localDescription,
            });
          }
          if (newlyCreated) {
            attachNegotiationHandler(session);
            emitMediaState({ targetSocketId: payload.fromSocketId });
          }
        } catch (err) {
          console.error('[YJK Meet] Error handling WebRTC offer:', err);
        }
      };

      const handleAnswer = async (payload: {
        fromSocketId: string;
        answer: RTCSessionDescriptionInit;
      }) => {
        const session = peerSessionsRef.current.get(payload?.fromSocketId);
        if (!session || !payload?.answer) return;
        try {
          await session.pc.setRemoteDescription(
            new RTCSessionDescription(payload.answer)
          );
          await flushPendingIceCandidates(session);
        } catch (err) {
          console.error('[YJK Meet] Error handling WebRTC answer:', err);
        }
      };

      const handleIceCandidate = async (payload: {
        fromSocketId: string;
        candidate: RTCIceCandidateInit;
      }) => {
        const session = peerSessionsRef.current.get(payload?.fromSocketId);
        if (!session || !payload?.candidate) return;
        if (!session.pc.remoteDescription) {
          session.pendingIceCandidates.push(payload.candidate);
          return;
        }
        try {
          await session.pc.addIceCandidate(
            new RTCIceCandidate(payload.candidate)
          );
        } catch (err) {
          if (!session.ignoreOffer) {
            console.warn('[YJK Meet] Failed to add ICE candidate:', err);
          }
        }
      };

      const handlePeerLeft = (payload: { socketId?: string }) => {
        if (!payload?.socketId) return;
        closeSinglePeerSession(payload.socketId);
      };

      socket.on('meeting-expired', handleMeetingExpired);
      socket.on('waiting-list-updated', handleWaitingListUpdated);
      socket.on('join-approved', handleJoinApproved);
      socket.on('join-declined', handleJoinDeclined);
      socket.on('force-mute', handleForceMute);
      socket.on('force-camera-off', handleForceCameraOff);
      socket.on('force-stop-screenshare', handleForceStopScreenShare);
      socket.on('reaction-received', handleReactionReceived);
      socket.on('removed-from-meeting', handleRemovedFromMeeting);
      socket.on('room-timer', handleRoomTimer);
      socket.on('chat-history', handleChatHistory);
      socket.on('chat-message', handleChatMessage);
      socket.on('room-peers', handleRoomPeers);
      socket.on('peer-joined', handlePeerJoined);
      socket.on('peer-media-state', handlePeerMediaState);
      socket.on('webrtc-offer', handleOffer);
      socket.on('webrtc-answer', handleAnswer);
      socket.on('webrtc-ice-candidate', handleIceCandidate);
      socket.on('peer-left', handlePeerLeft);

      const handleBeforeUnload = () => {
        socket.emit('leave-room', { roomId: normalizedRoomId });
        stopAllMedia();
        closeAllPeerSessions();
      };
      window.addEventListener('beforeunload', handleBeforeUnload);

      return () => {
        window.removeEventListener('beforeunload', handleBeforeUnload);
        socket.off('connect', syncSocketPresence);
        socket.off('meeting-expired', handleMeetingExpired);
        socket.off('waiting-list-updated', handleWaitingListUpdated);
        socket.off('join-approved', handleJoinApproved);
        socket.off('join-declined', handleJoinDeclined);
        socket.off('force-mute', handleForceMute);
        socket.off('force-camera-off', handleForceCameraOff);
        socket.off('force-stop-screenshare', handleForceStopScreenShare);
        socket.off('reaction-received', handleReactionReceived);
        socket.off('removed-from-meeting', handleRemovedFromMeeting);
        socket.off('room-timer', handleRoomTimer);
        socket.off('chat-history', handleChatHistory);
        socket.off('chat-message', handleChatMessage);
        socket.off('room-peers', handleRoomPeers);
        socket.off('peer-joined', handlePeerJoined);
        socket.off('peer-media-state', handlePeerMediaState);
        socket.off('webrtc-offer', handleOffer);
        socket.off('webrtc-answer', handleAnswer);
        socket.off('webrtc-ice-candidate', handleIceCandidate);
        socket.off('peer-left', handlePeerLeft);
      };
    };

    let detachListeners: (() => void) | undefined;
    initializeRoom().then((cleanupFn) => {
      detachListeners = cleanupFn;
    });

    return () => {
      cancelled = true;
      detachListeners?.();
      if (!hasLeftRef.current) {
        socket.emit('leave-room', { roomId: normalizedRoomId });
      }
      stopAllMedia();
      closeAllPeerSessions();
    };
  }, [
    normalizedRoomId,
    role,
    inviteeParam,
    resolveDisplayName,
    attachLocalStreamToVideo,
    attachNegotiationHandler,
    captureLeaveTimingSummary,
    createPeerSession,
    closeSinglePeerSession,
    closeAllPeerSessions,
    emitMediaState,
    flushPendingIceCandidates,
    replaceVideoTrackForAllPeers,
    stopAllMedia,
    updateRemotePeerView,
  ]);

  const handleAskToJoin = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const chosenName = guestNameInput.trim() || resolveDisplayName();
    setGuestNameInput(chosenName);
    guestNameRef.current = chosenName;

    setDeclineReason(null);
    setLobbyState('waiting');
    lobbyStateRef.current = 'waiting';

    const socket = getSocket();
    socket.emit('request-join', {
      roomId: normalizedRoomId,
      name: chosenName,
      email: inviteeParam || appointmentRef.current?.email || '',
    });
  };

  const handleCancelWaiting = () => {
    const socket = getSocket();
    socket.emit('leave-room', { roomId: normalizedRoomId });
    setLobbyState('prejoin');
    lobbyStateRef.current = 'prejoin';
  };

  const handleToggleSidebarTab = (tab: SidebarTab) => {
    if (isSidebarOpen && activeSidebarTab === tab) {
      setIsSidebarOpen(false);
    } else {
      setActiveSidebarTab(tab);
      setIsSidebarOpen(true);
      if (tab === 'chat') {
        setUnreadChatCount(0);
      }
    }
  };

  const handleSendChatMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed) return;
    const socket = getSocket();
    if (!socket.connected) return;

    socket.emit('send-chat-message', {
      roomId: normalizedRoomId,
      text: trimmed,
    });
    setChatInput('');
    setIsChatEmojiOpen(false);
  };

  const handleChatKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendChatMessage();
    }
  };

  const handleAdmitParticipant = (targetSocketId: string) => {
    getSocket().emit('admit-participant', {
      roomId: normalizedRoomId,
      targetSocketId,
    });
  };

  const handleDeclineParticipant = (targetSocketId: string) => {
    getSocket().emit('decline-participant', {
      roomId: normalizedRoomId,
      targetSocketId,
    });
  };

  const handleMuteParticipant = (targetSocketId: string) => {
    if (!isHost) return;
    getSocket().emit('mute-participant', {
      roomId: normalizedRoomId,
      targetSocketId,
    });
  };

  const handleDisableCameraParticipant = (targetSocketId: string) => {
    if (!isHost) return;
    getSocket().emit('disable-camera-participant', {
      roomId: normalizedRoomId,
      targetSocketId,
    });
  };

  const handleStopScreenShareParticipant = (targetSocketId: string) => {
    if (!isHost) return;
    getSocket().emit('stop-screenshare-participant', {
      roomId: normalizedRoomId,
      targetSocketId,
    });
  };

  const handleRemoveParticipant = (targetSocketId: string) => {
    if (!isHost) return;
    getSocket().emit('remove-participant', {
      roomId: normalizedRoomId,
      targetSocketId,
    });
  };

  const handleTogglePin = useCallback((targetId: string) => {
    setPinnedTargetId((prev) => (prev === targetId ? null : targetId));
  }, []);

  const handleSendReaction = (emoji: string) => {
    const socket = getSocket();
    if (!socket.connected) return;
    socket.emit('send-reaction', {
      roomId: normalizedRoomId,
      emoji,
    });
    setIsReactionMenuOpen(false);
  };

  const toggleMic = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) return;
    const next = !micEnabled;
    audioTracks.forEach((track) => {
      track.enabled = next;
    });
    setMicEnabled(next);
    micEnabledRef.current = next;
    if (next && mediaNotice === 'The host muted your microphone.') {
      setMediaNotice(null);
    }
    emitMediaState({ micEnabled: next });
  };

  const toggleCamera = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const videoTracks = stream.getVideoTracks();
    if (videoTracks.length === 0) return;
    const next = !camEnabled;
    videoTracks.forEach((track) => {
      track.enabled = next;
    });
    if (processedStreamRef.current) {
      processedStreamRef.current.getVideoTracks().forEach((track) => {
        track.enabled = next;
      });
    }
    setCamEnabled(next);
    camEnabledRef.current = next;
    if (!next) setIsEffectsMenuOpen(false);
    if (next && mediaNotice === 'The host turned off your camera.') {
      setMediaNotice(null);
    }
    emitMediaState({ camEnabled: next });
  };

  const stopScreenShare = useCallback(async () => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }

    setIsScreenSharing(false);
    isScreenSharingRef.current = false;

    const restoredTrack =
      bgEffectRef.current !== 'none' && processedStreamRef.current
        ? processedStreamRef.current.getVideoTracks()[0] ?? null
        : localStreamRef.current?.getVideoTracks()[0] ?? null;

    await replaceVideoTrackForAllPeers(restoredTrack);
    attachLocalStreamToVideo();

    emitMediaState({
      isScreenSharing: false,
      camEnabled: Boolean(restoredTrack && camEnabledRef.current),
    });
  }, [attachLocalStreamToVideo, emitMediaState, replaceVideoTrackForAllPeers]);

  const toggleScreenShare = async () => {
    if (isScreenSharing) {
      await stopScreenShare();
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setMediaNotice('Screen sharing is not supported in this browser.');
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;

      screenTrack.contentHint = 'detail';
      screenStreamRef.current = displayStream;
      setIsScreenSharing(true);
      isScreenSharingRef.current = true;
      setIsEffectsMenuOpen(false);
      if (mediaNotice === 'The host stopped your screen share.') {
        setMediaNotice(null);
      }

      await replaceVideoTrackForAllPeers(screenTrack);
      attachLocalStreamToVideo();

      screenTrack.onended = () => {
        stopScreenShare();
      };

      emitMediaState({ isScreenSharing: true });
    } catch {
      // User cancelled screen share picker
    }
  };

  const handleLeaveCall = () => {
    hasLeftRef.current = true;
    captureLeaveTimingSummary();
    getSocket().emit('leave-room', { roomId: normalizedRoomId });
    stopAllMedia();
    closeAllPeerSessions();
    setLeftCall(true);
  };

  const handleCopyInvite = async () => {
    try {
      const cleanUrl = `${window.location.origin}/meeting/${normalizedRoomId}`;
      await navigator.clipboard.writeText(cleanUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const overallCallState: OverallCallState = leftCall
    ? 'left'
    : remotePeers.some((p) => p.linkState === 'connected')
    ? 'connected'
    : remotePeers.some((p) => p.linkState === 'reconnecting')
    ? 'reconnecting'
    : remotePeers.length > 0
    ? 'connecting'
    : 'waiting';

  const totalParticipantsCount = remotePeers.length + 1;
  const localCleanName = formatCleanName(resolveDisplayName(), role);

  const remoteHostPeer = remotePeers.find((p) => p.role === 'host') || null;
  const hostRosterEntry = isHost
    ? {
        id: 'local-host',
        name: localCleanName,
        joined: true,
        micEnabled,
        isScreenSharing,
      }
    : remoteHostPeer
    ? {
        id: remoteHostPeer.socketId,
        name: formatCleanName(remoteHostPeer.name, 'host'),
        joined: true,
        micEnabled: remoteHostPeer.micEnabled,
        isScreenSharing: remoteHostPeer.isScreenSharing,
      }
    : {
        id: 'pending-host',
        name: 'Host',
        joined: false,
        micEnabled: false,
        isScreenSharing: false,
      };

  const activeGuestRoster = [
    ...(!isHost
      ? [
          {
            id: 'local-guest',
            name: localCleanName,
            isYou: true,
            micEnabled,
            hasVideo: camEnabled || isScreenSharing,
            isScreenSharing,
          },
        ]
      : []),
    ...remotePeers
      .filter((p) => p.role !== 'host')
      .map((p) => ({
        id: p.socketId,
        name: formatCleanName(p.name, p.role),
        isYou: false,
        micEnabled: p.micEnabled,
        hasVideo: p.hasVideo,
        isScreenSharing: p.isScreenSharing,
      })),
  ];

  // Pin-priority spotlight logic (supports multiple users sharing screen simultaneously)
  const pinnedRemotePeer =
    pinnedTargetId && pinnedTargetId !== 'local'
      ? remotePeers.find((p) => p.socketId === pinnedTargetId) || null
      : null;
  const isLocalPinned = pinnedTargetId === 'local';
  const sharingRemotePeer =
    remotePeers.find((p) => p.isScreenSharing) || null;

  const spotlightRemotePeer =
    pinnedRemotePeer || (!isLocalPinned ? sharingRemotePeer : null);
  const spotlightIsLocal =
    isLocalPinned || (!spotlightRemotePeer && isScreenSharing);
  const hasPresentationSpotlight = Boolean(
    spotlightRemotePeer || spotlightIsLocal
  );

  const visibleTileCount =
    remotePeers.length === 0 ? 2 : remotePeers.length + 1;

  const adaptiveGridClass =
    visibleTileCount <= 1
      ? 'grid-cols-1 max-w-4xl'
      : visibleTileCount === 2
      ? 'grid-cols-1 md:grid-cols-2 max-w-6xl'
      : visibleTileCount <= 4
      ? 'grid-cols-2 max-w-6xl'
      : visibleTileCount <= 6
      ? 'grid-cols-2 lg:grid-cols-3 max-w-7xl'
      : 'grid-cols-2 md:grid-cols-3 xl:grid-cols-4 max-w-7xl';

  const renderLocalTile = (isFilmstrip = false) => (
    <div
      className={`relative bg-slate-900 rounded-xl overflow-hidden flex items-center justify-center transition-all duration-200 ${
        isLocalSpeaking
          ? 'border-2 border-blue-500 ring-2 ring-blue-500/40 shadow-[0_0_24px_rgba(59,130,246,0.35)]'
          : 'border border-slate-800'
      } ${
        isFilmstrip
          ? 'w-44 sm:w-56 lg:w-full aspect-video shrink-0'
          : 'w-full aspect-video max-h-[68vh]'
      }`}
    >
      <video
        ref={localVideoRef}
        autoPlay
        muted
        playsInline
        className={`w-full h-full ${
          isScreenSharing
            ? 'object-contain bg-slate-950'
            : 'object-cover scale-x-[-1]'
        } ${camEnabled || isScreenSharing ? 'opacity-100' : 'opacity-0'}`}
      />

      {!camEnabled && !isScreenSharing && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-900">
          <div className="relative">
            {isLocalSpeaking && (
              <span className="absolute -inset-2 rounded-full bg-blue-500/25 animate-ping" />
            )}
            <div
              className={`relative w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center text-sm sm:text-base font-bold transition-colors ${
                isLocalSpeaking
                  ? 'bg-blue-600/30 border-2 border-blue-400 text-white'
                  : 'bg-slate-800 border border-slate-700 text-slate-300'
              }`}
            >
              {getInitials(localCleanName)}
            </div>
          </div>
          <p className="text-[11px] sm:text-xs font-medium text-slate-400">
            {isLocalSpeaking
              ? 'Speaking...'
              : micEnabled
              ? 'Audio Only'
              : 'Camera Off'}
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={() => handleTogglePin('local')}
        title={isLocalPinned ? 'Unpin' : 'Pin'}
        className={`absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
          isLocalPinned
            ? 'bg-blue-600 text-white border-blue-500'
            : 'bg-slate-950/75 hover:bg-slate-900 text-slate-200 border-slate-700/80'
        }`}
      >
        {isLocalPinned ? (
          <>
            <PinOff className="w-3 h-3" aria-hidden="true" />
            <span>Unpin</span>
          </>
        ) : (
          <>
            <Pin className="w-3 h-3" aria-hidden="true" />
            <span>{isScreenSharing ? 'Pin Screen' : 'Pin'}</span>
          </>
        )}
      </button>

      <div
        className={`absolute bottom-2 left-2 sm:bottom-3 sm:left-3 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md text-[11px] sm:text-xs font-medium flex items-center gap-1.5 max-w-[calc(100%-1rem)] border transition-colors ${
          isLocalSpeaking
            ? 'bg-blue-950/90 border-blue-500/70 text-white'
            : 'bg-slate-950/85 border-slate-800 text-slate-100'
        }`}
      >
        {isHost && (
          <Crown className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-400 shrink-0" />
        )}
        <span className="truncate">{localCleanName}</span>
        {isLocalSpeaking ? (
          <SpeakingWaveIcon />
        ) : !micEnabled ? (
          <MicOff className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-red-400 shrink-0" />
        ) : null}
      </div>
    </div>
  );

  // 1. Meeting Link Expired Screen
  if (lobbyState === 'expired') {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-5 shadow-2xl">
          <div className="w-14 h-14 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6 text-amber-400" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-xl font-bold text-white">
              Meeting Link Expired
            </h1>
            <p className="text-sm text-slate-400">
              {expiredReason ||
                'This meeting has ended and the link is no longer active.'}
            </p>
          </div>
          <div className="pt-2 flex items-center justify-center gap-3">
            <Link
              to={isHost ? '/admin' : '/'}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
            >
              {isHost ? 'Back to Admin Scheduler' : 'Return Home'}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // 2. Left / Removed Screen (Shows Individual Time Spent + Overall Meeting Duration)
  if (overallCallState === 'left') {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-6 shadow-2xl">
          <div
            className={`w-12 h-12 rounded-xl border flex items-center justify-center mx-auto ${
              removedReason
                ? 'bg-red-950/60 border-red-800/70'
                : 'bg-slate-800 border-slate-700'
            }`}
          >
            {removedReason ? (
              <ShieldAlert
                className="w-6 h-6 text-red-400"
                aria-hidden="true"
              />
            ) : (
              <PhoneOff className="w-6 h-6 text-slate-300" aria-hidden="true" />
            )}
          </div>

          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-bold text-white">
              {removedReason
                ? 'Removed from the meeting'
                : 'You left the meeting'}
            </h1>
            <p className="text-sm text-slate-400">
              {removedReason || (
                <>
                  Room{' '}
                  <span className="font-mono text-slate-200">
                    {normalizedRoomId}
                  </span>
                </>
              )}
            </p>
          </div>

          {leaveSummary && (
            <div className="grid grid-cols-2 gap-3 bg-slate-950/80 border border-slate-800 rounded-xl p-4 text-left">
              <div>
                <p className="text-[11px] font-medium text-slate-400">
                  Your Time Spent
                </p>
                <p className="mt-1 font-mono text-base font-bold text-emerald-400 tabular-nums">
                  {formatDurationReadable(leaveSummary.userSpentSeconds)}
                </p>
              </div>
              <div className="border-l border-slate-800 pl-3">
                <p className="text-[11px] font-medium text-slate-400">
                  Overall Meeting
                </p>
                <p className="mt-1 font-mono text-base font-bold text-blue-400 tabular-nums">
                  {formatDurationReadable(leaveSummary.overallMeetingSeconds)}
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center justify-center gap-3 pt-1">
            {!removedReason && (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
              >
                Rejoin Room
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate(isHost ? '/admin' : '/')}
              className="px-4 py-2.5 text-sm font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
            >
              {isHost ? 'Admin Scheduler' : 'Return Home'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3. Guest Waiting Landing Screen (after clicking "Ask to join")
  if (!isHost && lobbyState === 'waiting') {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
        <header className="h-16 px-6 border-b border-slate-800/80 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-4 min-w-0">
            <span className="font-display text-base font-bold text-white whitespace-nowrap">
              YJK Meet
            </span>
            <span className="text-slate-600" aria-hidden="true">
              /
            </span>
            <span className="font-mono text-xs font-semibold text-slate-200 tabular-nums whitespace-nowrap">
              {normalizedRoomId}
            </span>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-slate-900/80 border border-slate-800 rounded-2xl p-8 sm:p-10 text-center space-y-6 shadow-2xl">
            <div className="w-16 h-16 rounded-full bg-blue-600/15 border border-blue-500/40 flex items-center justify-center mx-auto">
              <Loader2
                className="w-8 h-8 text-blue-400 animate-spin"
                aria-hidden="true"
              />
            </div>

            <h1 className="font-display text-lg sm:text-xl font-semibold text-white leading-snug">
              Please wait until a meeting host brings you into the call
            </h1>

            <div className="pt-1">
              <button
                type="button"
                onClick={handleCancelWaiting}
                className="px-4 py-2 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // 4. Guest Clean Pre-Join Screen ("Ready to join?" + Name + "Ask to join")
  if (!isHost && lobbyState !== 'admitted') {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
        <header className="h-16 px-6 border-b border-slate-800/80 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-4 min-w-0">
            <span className="font-display text-base font-bold text-white whitespace-nowrap">
              YJK Meet
            </span>
            <span className="text-slate-600" aria-hidden="true">
              /
            </span>
            <span className="font-mono text-xs font-semibold text-slate-200 tabular-nums whitespace-nowrap">
              {normalizedRoomId}
            </span>
          </div>
          <Link
            to="/"
            className="px-3 py-1.5 text-xs font-semibold text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors"
          >
            Leave
          </Link>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-3xl w-full grid grid-cols-1 md:grid-cols-12 gap-8 items-center bg-slate-900/80 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl">
            <div className="md:col-span-7 space-y-4">
              <div className="relative w-full aspect-video bg-slate-950 border border-slate-800 rounded-xl overflow-hidden flex items-center justify-center">
                <video
                  ref={localVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full object-cover scale-x-[-1] ${
                    camEnabled ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                {!camEnabled && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950">
                    <div className="w-14 h-14 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center">
                      <VideoOff
                        className="w-6 h-6 text-slate-400"
                        aria-hidden="true"
                      />
                    </div>
                    <p className="text-xs font-medium text-slate-400">
                      Camera Off
                    </p>
                  </div>
                )}
                <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-slate-950/80 border border-slate-800 text-xs font-medium text-slate-200">
                  {guestNameInput.trim() || 'Guest'}
                </div>
              </div>

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={toggleMic}
                  disabled={!hasLocalAudio}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    micEnabled
                      ? 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                      : 'bg-red-600/20 hover:bg-red-600/30 text-red-300 border border-red-500/40'
                  }`}
                >
                  {micEnabled ? (
                    <>
                      <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Mute</span>
                    </>
                  ) : (
                    <>
                      <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Unmute</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={toggleCamera}
                  disabled={!hasLocalVideo}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    camEnabled
                      ? 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                      : 'bg-red-600/20 hover:bg-red-600/30 text-red-300 border border-red-500/40'
                  }`}
                >
                  {camEnabled ? (
                    <>
                      <Video className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Camera Off</span>
                    </>
                  ) : (
                    <>
                      <VideoOff className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Camera On</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="md:col-span-5">
              {lobbyState === 'declined' ? (
                <div className="space-y-5 text-center md:text-left">
                  <div className="w-11 h-11 rounded-xl bg-red-950/60 border border-red-800/70 flex items-center justify-center mx-auto md:mx-0">
                    <ShieldAlert
                      className="w-5 h-5 text-red-400"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="space-y-2">
                    <h1 className="font-display text-xl font-bold text-white">
                      Unable to Join Session
                    </h1>
                    <p className="text-sm text-slate-400 leading-relaxed">
                      {declineReason ||
                        'The host did not admit your request to join this meeting right now.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => handleAskToJoin()}
                      className="px-4 py-2.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
                    >
                      Ask to join again
                    </button>
                    <Link
                      to="/"
                      className="px-4 py-2.5 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
                    >
                      Return Home
                    </Link>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={handleAskToJoin}
                  className="space-y-5 text-center md:text-left"
                >
                  <h1 className="font-display text-2xl font-bold text-white">
                    Ready to join?
                  </h1>

                  <div className="space-y-1.5 text-left">
                    <label
                      htmlFor="guest-display-name"
                      className="block text-xs font-medium text-slate-400"
                    >
                      Your name
                    </label>
                    <input
                      id="guest-display-name"
                      type="text"
                      value={guestNameInput}
                      onChange={(e) => setGuestNameInput(e.target.value)}
                      placeholder="Enter your name"
                      autoFocus
                      className="w-full h-11 px-3.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-500"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full h-11 px-6 rounded-full bg-blue-600 hover:bg-blue-700 text-sm font-semibold text-white transition-colors shadow-lg cursor-pointer"
                  >
                    Ask to join
                  </button>
                </form>
              )}
            </div>
          </div>
        </main>
      </div>
    );
  }

  // 5. Active Meeting Room UI (Clean Flex Row — Zero Overlap / Zero Horizontal Scrollbar)
  return (
    <div className="h-[100dvh] overflow-hidden bg-slate-950 text-slate-100 flex flex-col">
      <header className="h-14 sm:h-16 px-3 sm:px-6 border-b border-slate-800/80 flex items-center justify-between gap-2 shrink-0 z-30 bg-slate-950">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <span className="font-display text-sm sm:text-base font-bold text-white whitespace-nowrap shrink-0">
          YJK Meet
        </span>
        <span className="hidden sm:inline text-slate-600" aria-hidden="true">
          /
        </span>
        <span className="hidden sm:inline font-mono text-xs font-semibold text-slate-200 tabular-nums whitespace-nowrap">
          {normalizedRoomId}
        </span>

        <span
          title="Overall meeting duration"
          className="inline-flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md bg-slate-900 border border-slate-800 font-mono text-[11px] sm:text-xs font-semibold text-slate-200 tabular-nums whitespace-nowrap shrink-0"
        >
          <span
            className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-red-500 animate-pulse"
            aria-hidden="true"
          />
          <span>{formatMeetingDuration(elapsedSeconds)}</span>
        </span>
      </div>

        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <span
            className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap ${
              overallCallState === 'connected'
                ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-800'
                : overallCallState === 'connecting' ||
                  overallCallState === 'reconnecting'
                ? 'bg-amber-950/80 text-amber-300 border border-amber-800'
                : 'bg-slate-900 text-slate-300 border border-slate-700'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                overallCallState === 'connected'
                  ? 'bg-emerald-400'
                  : overallCallState === 'connecting' ||
                    overallCallState === 'reconnecting'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-slate-400'
              }`}
              aria-hidden="true"
            />
            <span>
              {overallCallState === 'connected'
                ? 'Connected'
                : overallCallState === 'reconnecting'
                ? 'Reconnecting...'
                : overallCallState === 'connecting'
                ? 'Connecting...'
                : 'Waiting for participant'}
            </span>
          </span>

          <button
            type="button"
            onClick={handleCopyInvite}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedLink ? (
              <>
                <Check
                  className="w-3.5 h-3.5 text-emerald-400"
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">Link Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Copy Room Link</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleToggleSidebarTab('participants')}
            className={`relative inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isSidebarOpen && activeSidebarTab === 'participants'
                ? 'bg-blue-600/20 text-blue-300 border-blue-500/60'
                : 'bg-slate-900 hover:bg-slate-800 text-slate-200 border-slate-700'
            }`}
          >
            <Users className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="tabular-nums">{totalParticipantsCount}</span>
            {isHost && waitingParticipants.length > 0 && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500 text-slate-950 tabular-nums">
                +{waitingParticipants.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleToggleSidebarTab('chat')}
            className={`relative inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isSidebarOpen && activeSidebarTab === 'chat'
                ? 'bg-blue-600/20 text-blue-300 border-blue-500/60'
                : 'bg-slate-900 hover:bg-slate-800 text-slate-200 border-slate-700'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Chat</span>
            {unreadChatCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-red-600 text-white tabular-nums">
                {unreadChatCount > 99 ? '99+' : unreadChatCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Main Body Row: Left = Video Stage + Footer, Right = Collapsible Sidebar */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Left Column */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 relative overflow-hidden">
          {mediaNotice && (
            <div className="bg-amber-950/60 border-b border-amber-800/70 px-4 py-1.5 text-xs text-amber-200 text-center shrink-0">
              {mediaNotice}
            </div>
          )}

          {/* Floating Emoji Reactions Overlay */}
          {floatingReactions.length > 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-24 z-30 overflow-hidden h-56">
              {floatingReactions.map((r) => (
                <div
                  key={r.id}
                  style={{ left: `${r.leftPercent}%` }}
                  className="absolute bottom-2 -translate-x-1/2 flex flex-col items-center animate-bounce"
                >
                  <span className="text-3xl sm:text-4xl drop-shadow-lg">
                    {r.emoji}
                  </span>
                  <span className="mt-0.5 px-2 py-0.5 rounded-full bg-slate-950/85 border border-slate-700 text-[10px] font-semibold text-slate-200 whitespace-nowrap">
                    {r.senderName}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Adaptive Video Stage */}
          <main className="flex-1 min-h-0 min-w-0 p-2.5 sm:p-4 overflow-y-auto overflow-x-hidden flex flex-col">
            {hasPresentationSpotlight ? (
              <div className="w-full h-full flex flex-col lg:flex-row gap-3 min-h-0 min-w-0">
                <div className="flex-1 min-h-[220px] min-w-0 h-full flex items-center justify-center">
                  {spotlightRemotePeer ? (
                    <RemoteParticipantTile
                      key={spotlightRemotePeer.socketId}
                      peer={spotlightRemotePeer}
                      isPinned={pinnedTargetId === spotlightRemotePeer.socketId}
                      onTogglePin={handleTogglePin}
                      onAudioBlockedChange={handleAudioBlockedChange}
                    />
                  ) : (
                    renderLocalTile(false)
                  )}
                </div>

                {(remotePeers.length > 0 || spotlightRemotePeer) && (
                  <div className="w-full lg:w-56 xl:w-64 shrink-0 flex lg:flex-col gap-2.5 overflow-x-auto lg:overflow-y-auto lg:overflow-x-hidden pb-1 lg:pb-0">
                    {!spotlightIsLocal && renderLocalTile(true)}
                    {remotePeers
                      .filter(
                        (p) => p.socketId !== spotlightRemotePeer?.socketId
                      )
                      .map((peer) => (
                        <RemoteParticipantTile
                          key={peer.socketId}
                          peer={peer}
                          isFilmstrip
                          isPinned={pinnedTargetId === peer.socketId}
                          onTogglePin={handleTogglePin}
                          onAudioBlockedChange={handleAudioBlockedChange}
                        />
                      ))}
                  </div>
                )}
              </div>
            ) : (
              <div
                className={`w-full my-auto grid ${adaptiveGridClass} gap-2.5 sm:gap-4 mx-auto items-center`}
              >
                {remotePeers.length === 0 ? (
                  <div className="relative w-full h-full min-h-[220px] aspect-video bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex items-center justify-center">
                    <div className="flex flex-col items-center justify-center gap-3 p-6 text-center">
                      <div className="w-14 h-14 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center">
                        <User className="w-6 h-6 text-slate-400" />
                      </div>
                      <p className="text-sm font-medium text-slate-300">
                        {isHost
                          ? 'Waiting for participants to join'
                          : 'Waiting for host to join'}
                      </p>
                    </div>
                  </div>
                ) : (
                  remotePeers.map((peer) => (
                    <RemoteParticipantTile
                      key={peer.socketId}
                      peer={peer}
                      isPinned={pinnedTargetId === peer.socketId}
                      onTogglePin={handleTogglePin}
                      onAudioBlockedChange={handleAudioBlockedChange}
                    />
                  ))
                )}

                {renderLocalTile(false)}
              </div>
            )}
          </main>

          {isScreenSharing && (
            <div className="px-4 pb-2 flex justify-center shrink-0">
              <div className="inline-flex items-center gap-3 px-4 py-1.5 rounded-full bg-slate-900 border border-blue-500/50 shadow-lg text-xs font-medium text-slate-100">
                <span className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                  <span>Your screen is sharing</span>
                </span>
                <button
                  type="button"
                  onClick={stopScreenShare}
                  className="px-2.5 py-0.5 rounded-full bg-red-600 hover:bg-red-700 text-[11px] font-semibold text-white transition-colors cursor-pointer"
                >
                  Stop Sharing
                </button>
              </div>
            </div>
          )}

          {/* Bottom Controls + Virtual Backgrounds & Emoji Reactions Popovers */}
          <footer className="relative pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] sm:py-3.5 px-3 sm:px-6 border-t border-slate-800/80 bg-slate-950/95 shrink-0">
            {isEffectsMenuOpen && camEnabled && !isScreenSharing && (
              <div className="absolute bottom-16 sm:bottom-20 left-1/2 -translate-x-1/2 z-40 bg-slate-900 border border-slate-700 rounded-xl p-3 shadow-2xl w-[calc(100vw-1.5rem)] max-w-sm space-y-2.5">
                <div className="flex items-center justify-between pb-1.5 border-b border-slate-800">
                  <span className="text-xs font-bold text-slate-200">
                    Virtual Backgrounds
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsEffectsMenuOpen(false)}
                    className="p-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-60 overflow-y-auto pr-0.5">
                  {BACKGROUND_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => applyBackgroundEffect(opt.id)}
                      className={`group relative h-16 rounded-lg overflow-hidden border transition-all cursor-pointer ${
                        bgEffect === opt.id
                          ? 'border-blue-500 ring-2 ring-blue-500/40'
                          : 'border-slate-700 hover:border-slate-500'
                      }`}
                    >
                      {opt.imageUrl ? (
                        <img
                          src={opt.imageUrl}
                          alt={opt.label}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        />
                      ) : (
                        <div
                          className="w-full h-full"
                          style={{
                            background: `linear-gradient(135deg, ${opt.fallbackGradient[0]}, ${opt.fallbackGradient[1]})`,
                          }}
                        />
                      )}
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 via-slate-950/60 to-transparent px-1.5 py-1">
                        <span className="block text-[11px] font-semibold text-white truncate text-center">
                          {opt.label}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="max-w-3xl mx-auto flex items-center justify-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={toggleMic}
                disabled={!hasLocalAudio}
                aria-label={micEnabled ? 'Mute' : 'Unmute'}
                className={`inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  micEnabled
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                    : 'bg-red-600/20 hover:bg-red-600/30 text-red-300 border border-red-500/40'
                }`}
              >
                {micEnabled ? (
                  <>
                    <Mic className="w-4 h-4" />
                    <span className="hidden sm:inline">Mute</span>
                  </>
                ) : (
                  <>
                    <MicOff className="w-4 h-4" />
                    <span className="hidden sm:inline">Unmute</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={toggleCamera}
                disabled={!hasLocalVideo}
                aria-label={camEnabled ? 'Camera Off' : 'Camera On'}
                className={`inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  camEnabled
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                    : 'bg-red-600/20 hover:bg-red-600/30 text-red-300 border border-red-500/40'
                }`}
              >
                {camEnabled ? (
                  <>
                    <Video className="w-4 h-4" />
                    <span className="hidden sm:inline">Camera Off</span>
                  </>
                ) : (
                  <>
                    <VideoOff className="w-4 h-4" />
                    <span className="hidden sm:inline">Camera On</span>
                  </>
                )}
              </button>

              {hasLocalVideo && camEnabled && !isScreenSharing && (
                <button
                  type="button"
                  onClick={() => {
                    setIsEffectsMenuOpen((prev) => !prev);
                    setIsReactionMenuOpen(false);
                  }}
                  disabled={effectsLoading}
                  aria-label="Virtual Backgrounds"
                  className={`inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    bgEffect !== 'none' || isEffectsMenuOpen
                      ? 'bg-blue-600 hover:bg-blue-700 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                  }`}
                >
                  {effectsLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span className="hidden sm:inline">Backgrounds</span>
                </button>
              )}

              <button
                type="button"
                onClick={toggleScreenShare}
                aria-label={isScreenSharing ? 'Stop Share' : 'Share Screen'}
                className={`hidden sm:inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isScreenSharing
                    ? 'bg-blue-600 hover:bg-blue-700 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                }`}
              >
                {isScreenSharing ? (
                  <>
                    <MonitorOff className="w-4 h-4" />
                    <span>Stop Share</span>
                  </>
                ) : (
                  <>
                    <MonitorUp className="w-4 h-4" />
                    <span>Share Screen</span>
                  </>
                )}
              </button>

              {/* Emoji Reactions Button (Right next to Share Screen) */}
              <div className="relative">
                {isReactionMenuOpen && (
                  <div className="absolute bottom-14 left-1/2 -translate-x-1/2 z-40 bg-slate-900 border border-slate-700 rounded-full px-2.5 py-1.5 shadow-2xl flex items-center gap-1">
                    {QUICK_REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => handleSendReaction(emoji)}
                        className="p-1.5 text-lg hover:scale-125 transition-transform cursor-pointer"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsReactionMenuOpen((prev) => !prev);
                    setIsEffectsMenuOpen(false);
                  }}
                  aria-label="Emoji Reactions"
                  className={`inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isReactionMenuOpen
                      ? 'bg-blue-600 hover:bg-blue-700 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                  }`}
                >
                  <Smile className="w-4 h-4" />
                  <span className="hidden sm:inline">React</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleLeaveCall}
                aria-label="Leave Call"
                className="inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 rounded-lg text-xs sm:text-sm font-semibold bg-red-600 hover:bg-red-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <PhoneOff className="w-4 h-4" />
                <span>Leave</span>
              </button>
            </div>
          </footer>
        </div>

        {/* Right Column: Collapsible Drawer (Inline on Desktop, Overlay on Mobile) */}
        {isSidebarOpen && (
          <aside className="fixed lg:static inset-y-0 top-14 sm:top-16 lg:top-0 right-0 z-30 w-80 max-w-[85vw] shrink-0 bg-slate-900/95 backdrop-blur border-l border-slate-800 flex flex-col shadow-2xl lg:shadow-none">
            <div className="px-3 pt-2.5 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0 bg-slate-900">
              <div className="flex items-center gap-1 flex-1 min-w-0">
                <button
                  type="button"
                  onClick={() => handleToggleSidebarTab('participants')}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                    activeSidebarTab === 'participants'
                      ? 'border-blue-500 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Participants</span>
                  <span className="px-1.5 py-0.2 rounded bg-slate-800 text-[10px] font-semibold text-slate-300 tabular-nums">
                    {totalParticipantsCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleToggleSidebarTab('chat')}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                    activeSidebarTab === 'chat'
                      ? 'border-blue-500 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <MessageSquare
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>Chat</span>
                  {unreadChatCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-red-600 text-[10px] font-bold text-white tabular-nums">
                      {unreadChatCount > 99 ? '99+' : unreadChatCount}
                    </span>
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setIsSidebarOpen(false)}
                className="p-1.5 mb-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {activeSidebarTab === 'participants' ? (
              <div className="flex-1 overflow-y-auto px-4 py-3 space-y-5">
                <section className="space-y-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Host
                  </h3>
                  <div className="flex items-center justify-between gap-2.5 p-2 rounded-lg bg-slate-950/60 border border-slate-800/80">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="relative w-8 h-8 rounded-full bg-amber-500/20 border border-amber-500/50 flex items-center justify-center text-xs font-bold text-amber-300 shrink-0">
                        {getInitials(hostRosterEntry.name)}
                        <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-slate-900 border border-amber-500/60 flex items-center justify-center">
                          <Crown
                            className="w-2.5 h-2.5 text-amber-400"
                            aria-hidden="true"
                          />
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-100 truncate">
                          {hostRosterEntry.name}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {hostRosterEntry.joined
                            ? hostRosterEntry.isScreenSharing
                              ? 'Presenting screen'
                              : 'Host'
                            : 'Waiting to join'}
                        </p>
                      </div>
                    </div>
                    {hostRosterEntry.joined ? (
                      hostRosterEntry.micEnabled ? (
                        <Mic className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                      ) : (
                        <MicOff className="w-3.5 h-3.5 text-red-400 shrink-0" />
                      )
                    ) : (
                      <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    )}
                  </div>
                </section>

                <section className="space-y-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Participants ({activeGuestRoster.length})
                  </h3>
                  {activeGuestRoster.length === 0 ? (
                    <p className="text-xs text-slate-500 px-1 py-1">
                      No participants in the room yet.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {activeGuestRoster.map((member) => (
                        <li
                          key={member.id}
                          className="flex items-center justify-between gap-2 p-2 rounded-lg hover:bg-slate-800/50 transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-full bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-xs font-bold text-blue-300 shrink-0">
                              {getInitials(member.name)}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-100 truncate">
                                {member.name}
                              </p>
                              {member.isScreenSharing && (
                                <p className="text-[11px] text-blue-400 truncate">
                                  Presenting screen
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {isHost && !member.isYou ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleMuteParticipant(member.id)
                                  }
                                  disabled={!member.micEnabled}
                                  title={
                                    member.micEnabled
                                      ? `Mute ${member.name}`
                                      : `${member.name} is muted`
                                  }
                                  className={`p-1.5 rounded-md border transition-colors ${
                                    member.micEnabled
                                      ? 'bg-slate-800 hover:bg-amber-950/80 text-slate-200 hover:text-amber-300 border-slate-700 cursor-pointer'
                                      : 'bg-red-950/40 text-red-400 border-red-900/60 cursor-default'
                                  }`}
                                >
                                  {member.micEnabled ? (
                                    <Mic className="w-3.5 h-3.5" />
                                  ) : (
                                    <MicOff className="w-3.5 h-3.5" />
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDisableCameraParticipant(member.id)
                                  }
                                  disabled={!member.hasVideo}
                                  title={
                                    member.hasVideo
                                      ? `Turn off ${member.name}'s camera`
                                      : 'Camera off'
                                  }
                                  className={`p-1.5 rounded-md border transition-colors ${
                                    member.hasVideo
                                      ? 'bg-slate-800 hover:bg-amber-950/80 text-slate-200 hover:text-amber-300 border-slate-700 cursor-pointer'
                                      : 'bg-slate-900 text-slate-600 border-slate-800 cursor-default'
                                  }`}
                                >
                                  <VideoOff className="w-3.5 h-3.5" />
                                </button>

                                {member.isScreenSharing && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleStopScreenShareParticipant(
                                        member.id
                                      )
                                    }
                                    title={`Stop ${member.name}'s screen share`}
                                    className="p-1.5 rounded-md bg-blue-950/80 hover:bg-red-950/90 text-blue-300 hover:text-red-300 border border-blue-700/70 transition-colors cursor-pointer"
                                  >
                                    <MonitorOff className="w-3.5 h-3.5" />
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRemoveParticipant(member.id)
                                  }
                                  title={`Remove ${member.name}`}
                                  className="p-1.5 rounded-md bg-slate-800 hover:bg-red-950/90 text-slate-300 hover:text-red-300 border border-slate-700 hover:border-red-800/80 transition-colors cursor-pointer"
                                >
                                  <UserMinus className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : member.micEnabled ? (
                              <Mic className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                            ) : (
                              <MicOff className="w-3.5 h-3.5 text-red-400 shrink-0" />
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {isHost && waitingParticipants.length > 0 && (
                  <section className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Waiting to Join ({waitingParticipants.length})
                      </h3>
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-300">
                        <BellRing className="w-3 h-3 animate-pulse" />
                        <span>Knocking</span>
                      </span>
                    </div>
                    <ul className="space-y-2">
                      {waitingParticipants.map((participant) => (
                        <li
                          key={participant.socketId}
                          className="p-2.5 rounded-lg bg-slate-950/80 border border-blue-800/60 space-y-2.5"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-xs font-bold text-blue-300 shrink-0">
                              {getInitials(participant.name)}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-white truncate">
                                {participant.name}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                handleAdmitParticipant(participant.socketId)
                              }
                              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              <span>Admit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleDeclineParticipant(participant.socketId)
                              }
                              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-slate-800 hover:bg-red-950/80 hover:text-red-300 text-slate-300 border border-slate-700 transition-colors cursor-pointer"
                            >
                              <UserX className="w-3.5 h-3.5" />
                              <span>Decline</span>
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            ) : (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
                  {chatMessages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8 space-y-2">
                      <div className="w-10 h-10 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center">
                        <MessageSquare className="w-4 h-4 text-slate-400" />
                      </div>
                      <p className="text-xs font-semibold text-slate-300">
                        No messages yet
                      </p>
                    </div>
                  ) : (
                    chatMessages.map((msg) => {
                      const isMine = Boolean(
                        mySocketId && msg.senderSocketId === mySocketId
                      );
                      const cleanSender = formatCleanName(
                        msg.senderName,
                        msg.senderRole
                      );

                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${
                            isMine ? 'items-end' : 'items-start'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 mb-1 px-1">
                            {msg.senderRole === 'host' && (
                              <Crown className="w-3 h-3 text-amber-400 shrink-0" />
                            )}
                            <span className="text-[11px] font-semibold text-slate-300">
                              {isMine ? 'You' : cleanSender}
                            </span>
                            <span className="text-[10px] text-slate-500 tabular-nums">
                              {formatChatTime(msg.timestamp)}
                            </span>
                          </div>
                          <div
                            className={`max-w-[85%] rounded-xl px-3 py-2 text-xs leading-relaxed break-words whitespace-pre-wrap ${
                              isMine
                                ? 'bg-blue-600 text-white rounded-br-sm'
                                : 'bg-slate-800 text-slate-100 border border-slate-700/80 rounded-bl-sm'
                            }`}
                          >
                            {msg.text}
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatEndRef} />
                </div>

                {/* Chat Input with Emoji Picker */}
                <form
                  onSubmit={handleSendChatMessage}
                  className="p-3 border-t border-slate-800 bg-slate-950/80 shrink-0"
                >
                  <div className="relative">
                    {isChatEmojiOpen && (
                      <div className="absolute bottom-12 left-0 z-40 bg-slate-900 border border-slate-700 rounded-xl p-2 shadow-2xl grid grid-cols-8 gap-1 w-64">
                        {CHAT_EMOJIS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => {
                              setChatInput((prev) => prev + emoji);
                              setIsChatEmojiOpen(false);
                            }}
                            className="p-1 text-base hover:bg-slate-800 rounded cursor-pointer"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex items-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setIsChatEmojiOpen((prev) => !prev)}
                        aria-label="Insert emoji"
                        className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-amber-300 transition-colors cursor-pointer shrink-0"
                      >
                        <Smile className="w-4 h-4" />
                      </button>
                      <textarea
                        rows={1}
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        onKeyDown={handleChatKeyDown}
                        placeholder="Send a message..."
                        maxLength={1000}
                        className="flex-1 resize-none rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500 max-h-24"
                      />
                      <button
                        type="submit"
                        disabled={!chatInput.trim()}
                        className="p-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-800 disabled:text-slate-500 text-white transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}