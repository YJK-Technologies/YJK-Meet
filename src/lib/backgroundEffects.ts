export type BackgroundEffectId =
  | 'none'
  | 'blur'
  | 'beach'
  | 'resort'
  | 'park'
  | 'room'
  | 'hotel'
  | 'cinema';

export interface BackgroundOption {
  id: BackgroundEffectId;
  label: string;
  imageUrl?: string;
  fallbackGradient: [string, string];
}

export const BACKGROUND_OPTIONS: BackgroundOption[] = [
  {
    id: 'none',
    label: 'None',
    fallbackGradient: ['#0f172a', '#1e293b'],
  },
  {
    id: 'blur',
    label: 'Blur',
    fallbackGradient: ['#1e293b', '#334155'],
  },
  {
    id: 'beach',
    label: 'Beach',
    imageUrl:
      'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=960&q=75&auto=format&fit=crop',
    fallbackGradient: ['#0284c7', '#fde68a'],
  },
  {
    id: 'resort',
    label: 'Resort',
    imageUrl:
      'https://images.unsplash.com/photo-1571896349842-33c89424de2d?w=960&q=75&auto=format&fit=crop',
    fallbackGradient: ['#0369a1', '#0f766e'],
  },
  {
    id: 'park',
    label: 'Park',
    imageUrl:
      'https://images.unsplash.com/photo-1519331379826-f10be5486c6f?w=960&q=75&auto=format&fit=crop',
    fallbackGradient: ['#15803d', '#4ade80'],
  },
  {
    id: 'room',
    label: 'Room',
    imageUrl:
      'https://images.unsplash.com/photo-1618221195710-dd6b41faaea6?w=960&q=75&auto=format&fit=crop',
    fallbackGradient: ['#334155', '#64748b'],
  },
  {
    id: 'hotel',
    label: 'Hotel',
    imageUrl:
      'https://images.unsplash.com/photo-1566073771259-6a8506099945?w=960&q=75&auto=format&fit=crop',
    fallbackGradient: ['#78350f', '#1e293b'],
  },
  {
    id: 'cinema',
    label: 'Cinema',
    imageUrl:
      'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=960&q=75&auto=format&fit=crop',
    fallbackGradient: ['#450a0a', '#09090b'],
  },
];

const MEDIAPIPE_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation';

interface MediaPipeResults {
  segmentationMask: CanvasImageSource;
  image: CanvasImageSource;
}

interface MediaPipeInstance {
  setOptions: (opts: { modelSelection: number }) => void;
  onResults: (cb: (results: MediaPipeResults) => void) => void;
  send: (input: { image: HTMLVideoElement }) => Promise<void>;
  initialize?: () => Promise<void>;
}

let scriptPromise: Promise<void> | null = null;
function loadMediaPipeScript(): Promise<void> {
  if (
    typeof window !== 'undefined' &&
    (window as unknown as { SelfieSegmentation?: unknown }).SelfieSegmentation
  ) {
    return Promise.resolve();
  }
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `${MEDIAPIPE_CDN}/selfie_segmentation.js`;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.onload = () => resolve();
      script.onerror = () =>
        reject(new Error('Failed to load background effects engine'));
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

const imageCache = new Map<string, HTMLImageElement>();

function loadBgImage(url: string): Promise<HTMLImageElement | null> {
  const cached = imageCache.get(url);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      imageCache.set(url, img);
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  canvasW: number,
  canvasH: number
) {
  const imgRatio = img.naturalWidth / (img.naturalHeight || 1);
  const canvasRatio = canvasW / (canvasH || 1);
  let drawW = canvasW;
  let drawH = canvasH;
  let offsetX = 0;
  let offsetY = 0;

  if (imgRatio > canvasRatio) {
    drawW = canvasH * imgRatio;
    offsetX = -(drawW - canvasW) / 2;
  } else {
    drawH = canvasW / imgRatio;
    offsetY = -(drawH - canvasH) / 2;
  }
  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
}

export class VirtualBackgroundProcessor {
  private seg: MediaPipeInstance | null = null;
  private hiddenVideo: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private outputStream: MediaStream | null = null;
  private rafId: number | null = null;
  private activeEffect: BackgroundEffectId = 'none';
  private activeImage: HTMLImageElement | null = null;
  private processing = false;
  private lastFrameTime = 0;
  private running = false;

  private readonly frameIntervalMs = 50; // ~20 FPS for low-latency WebRTC

  async start(
    rawVideoTrack: MediaStreamTrack,
    effect: BackgroundEffectId
  ): Promise<MediaStream | null> {
    this.activeEffect = effect;
    if (effect === 'none') {
      this.stop();
      return null;
    }

    const option = BACKGROUND_OPTIONS.find((o) => o.id === effect);
    this.activeImage = option?.imageUrl
      ? await loadBgImage(option.imageUrl)
      : null;

    if (this.running && this.outputStream) {
      return this.outputStream;
    }

    await loadMediaPipeScript();

    const SelfieSegmentationCtor = (
      window as unknown as {
        SelfieSegmentation?: new (config: {
          locateFile: (file: string) => string;
        }) => MediaPipeInstance;
      }
    ).SelfieSegmentation;

    if (!SelfieSegmentationCtor) {
      throw new Error('SelfieSegmentation unavailable');
    }

    const isMobile =
      typeof window !== 'undefined' && window.innerWidth < 768;
    const width = isMobile ? 480 : 640;
    const height = isMobile ? 270 : 360;

    if (!this.hiddenVideo) {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.width = width;
      video.height = height;
      this.hiddenVideo = video;
    }

    this.hiddenVideo.srcObject = new MediaStream([rawVideoTrack]);
    await this.hiddenVideo.play();

    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
    }
    this.canvas.width = width;
    this.canvas.height = height;
    // IMPORTANT: alpha MUST remain true so 'source-in' & 'destination-over' mask compositing works
    this.ctx = this.canvas.getContext('2d');

    if (!this.seg) {
      this.seg = new SelfieSegmentationCtor({
        locateFile: (file: string) => `${MEDIAPIPE_CDN}/${file}`,
      });
      this.seg.setOptions({ modelSelection: 1 });
      this.seg.onResults((results) => this.renderFrame(results));
      if (typeof this.seg.initialize === 'function') {
        await this.seg.initialize();
      }
    }

    this.running = true;
    this.lastFrameTime = 0;

    const loop = (now: number) => {
      if (!this.running) return;
      if (
        !this.processing &&
        now - this.lastFrameTime >= this.frameIntervalMs &&
        this.hiddenVideo &&
        this.hiddenVideo.readyState >= 2 &&
        this.seg
      ) {
        this.lastFrameTime = now;
        this.processing = true;
        this.seg
          .send({ image: this.hiddenVideo })
          .catch(() => {})
          .finally(() => {
            this.processing = false;
          });
      }
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);

    this.outputStream = this.canvas.captureStream(20);
    return this.outputStream;
  }

  private renderFrame(results: MediaPipeResults) {
    if (!this.ctx || !this.canvas) return;
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    ctx.save();
    ctx.clearRect(0, 0, w, h);

    // 1. Draw segmentation mask, then keep only the person inside the mask
    ctx.drawImage(results.segmentationMask, 0, 0, w, h);
    ctx.globalCompositeOperation = 'source-in';
    ctx.drawImage(results.image, 0, 0, w, h);

    // 2. Draw virtual background behind the cut-out person
    ctx.globalCompositeOperation = 'destination-over';
    if (this.activeEffect === 'blur') {
      ctx.filter = 'blur(10px)';
      ctx.drawImage(results.image, 0, 0, w, h);
      ctx.filter = 'none';
    } else if (this.activeImage) {
      drawCoverImage(ctx, this.activeImage, w, h);
    } else {
      const opt = BACKGROUND_OPTIONS.find((o) => o.id === this.activeEffect);
      const [c1, c2] = opt?.fallbackGradient || ['#0f172a', '#1e293b'];
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    ctx.restore();
  }

  stop() {
    this.running = false;
    this.activeEffect = 'none';
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.outputStream) {
      this.outputStream.getTracks().forEach((t) => t.stop());
      this.outputStream = null;
    }
    if (this.hiddenVideo) {
      this.hiddenVideo.srcObject = null;
    }
  }
}