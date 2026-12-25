import { io, type Socket } from 'socket.io-client';
import { IS_HTTPS, NORMALIZED_API_URL } from '../apiConfig';

let socketInstance: Socket | null = null;

export function getSocket(): Socket {
  if (!socketInstance) {
    socketInstance = io(NORMALIZED_API_URL || undefined, {
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      secure: IS_HTTPS,
      transports: ['websocket', 'polling'],
    });
  }
  return socketInstance;
}
