import { useEffect, useState } from 'react';

export function useActiveSpeaker(
  stream: MediaStream | null,
  enabled: boolean
): boolean {
  const [isSpeaking, setIsSpeaking] = useState(false);

  useEffect(() => {
    if (!stream || !enabled) {
      setIsSpeaking(false);
      return;
    }

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      setIsSpeaking(false);
      return;
    }

    let cancelled = false;
    let rafId: number | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    let audioCtx: AudioContext | null = null;

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;

      audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(
        new MediaStream([audioTracks[0]])
      );
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.6;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      let lastCheck = 0;

      const checkVolume = (now: number) => {
        if (cancelled) return;
        // Check ~12 times/sec to keep CPU/battery usage ultra-low on mobile
        if (now - lastCheck >= 80) {
          lastCheck = now;
          if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
          }
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i];
          }
          const average = sum / dataArray.length;

          if (average > 14) {
            if (holdTimer) {
              clearTimeout(holdTimer);
              holdTimer = null;
            }
            setIsSpeaking(true);
          } else if (!holdTimer) {
            // 350ms smooth hold so highlight doesn't flicker between words
            holdTimer = setTimeout(() => {
              if (!cancelled) setIsSpeaking(false);
              holdTimer = null;
            }, 350);
          }
        }
        rafId = requestAnimationFrame(checkVolume);
      };

      rafId = requestAnimationFrame(checkVolume);
    } catch {
      setIsSpeaking(false);
    }

    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (holdTimer) clearTimeout(holdTimer);
      if (audioCtx) {
        audioCtx.close().catch(() => {});
      }
      setIsSpeaking(false);
    };
  }, [stream, enabled]);

  return isSpeaking;
}