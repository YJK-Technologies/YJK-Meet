// Single source of truth for Frontend & Backend URL + Port (no .env required)
// Switch between local HTTP and HTTPS production by commenting/uncommenting below:

// Localhost HTTP:
// export const API_BASE_URL = 'http://localhost:5512';
// export const API_BASE_URL = 'http://192.168.29.229:5512';

// HTTPS Production / Dev Server:
export const API_BASE_URL = 'https://erpdev.yjktechnologies.com:5512';

export const NORMALIZED_API_URL = API_BASE_URL.replace(/\/+$/, '');
export const IS_HTTPS = NORMALIZED_API_URL.startsWith('https://');

/**
 * Self-hosted YJK TURN server credentials (95.216.47.253:3478)
 * Enables free unlimited cross-network & mobile data WebRTC calls.
 */
export const TURN_CONFIG = {
  url: 'turn:95.216.47.253:3478?transport=udp',
  username: 'yjkuser',
  credential: 'StrongPassword123',
};

/**
 * WebRTC ICE Servers (Google Public STUN + Self-Hosted YJK TURN Relay)
 */
export const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  ...(TURN_CONFIG.url && TURN_CONFIG.username && TURN_CONFIG.credential
    ? [
        {
          urls: TURN_CONFIG.url,
          username: TURN_CONFIG.username,
          credential: TURN_CONFIG.credential,
        },
      ]
    : []),
];