/* Your camera with another background: MediaPipe's selfie segmenter (Apache 2.0) says which pixels are you. It runs
   in the browser from jsDelivr and Google's model store; no frame leaves this computer. */

const VERSION = '0.10.21';
const LIBRARY = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}`;
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

/** Where the library comes from; the tests point it at a stand-in. */
export const source = { bundle: `${LIBRARY}/vision_bundle.mjs`, wasm: `${LIBRARY}/wasm` };

/** Where you are in a frame: each pixel's opacity, 0 (not you) to 255 (you), row by row. */
export interface Mask {
  width: number;
  height: number;
  alpha: Uint8Array;
}

export interface PersonFinder {
  /** Your mask in the current frame, or null before the video has a frame. The mask is reused for the next one. */
  find(video: HTMLVideoElement, tMs: number): Mask | null;
  close(): void;
}

/** A pixel's opacity from how sure the model is that it is you: solid above 0.7, gone below 0.3, a soft edge between. */
export const edge = (p: number) => Math.round(Math.min(1, Math.max(0, (p - 0.3) / 0.4)) * 255);
const EDGE = Uint8Array.from({ length: 256 }, (_, i) => edge(i / 255)); // looked up, not worked out per pixel

/* eslint-disable @typescript-eslint/no-explicit-any */
const make = (vision: any, files: any, delegate: 'GPU' | 'CPU') =>
  vision.ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL, delegate },
    runningMode: 'VIDEO',
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });

/** Loads the library, its WebAssembly and the model (about 250 KB), on the graphics card if it can. */
export async function createPersonFinder(): Promise<PersonFinder> {
  const vision: any = await import(/* @vite-ignore */ source.bundle);
  const files = await vision.FilesetResolver.forVisionTasks(source.wasm);
  let task: any;
  try {
    task = await make(vision, files, 'GPU');
  } catch {
    task = await make(vision, files, 'CPU');
  }
  let last = -1;
  let mask: Mask | null = null;
  return {
    find(video, tMs) {
      if (video.readyState < 2 || !video.videoWidth) return null;
      const t = tMs <= last ? last + 1 : tMs; // the task wants strictly rising times
      last = t;
      const result = task.segmentForVideo(video, t);
      try {
        const found = result.confidenceMasks?.[0];
        if (!found) return null;
        const sure: Float32Array = found.getAsFloat32Array(); // freed with the result, so read before closing it
        if (!mask || mask.width !== found.width || mask.height !== found.height) {
          mask = { width: found.width, height: found.height, alpha: new Uint8Array(sure.length) };
        }
        const { alpha } = mask;
        for (let i = 0; i < sure.length; i++) alpha[i] = EDGE[Math.min(255, Math.max(0, (sure[i] * 255) | 0))];
        return mask;
      } finally {
        result.close();
      }
    },
    close() {
      task.close();
    },
  };
}

let scratch: HTMLCanvasElement | null = null; // the mask as a picture, scaled up when drawn
let pixels: ImageData | null = null;
let small: HTMLCanvasElement | null = null; // the room shrunk: stretched back up, it is blurred

/**
 * Draws you from `video` into `out`. With `blur` the room behind you is drawn blurred; without it, it is left
 * see-through, so the tile's own background shows in its place. The video is drawn first and then cut to the mask,
 * because Safari ignores the blend mode when it draws a video frame.
 */
export function paintYou(out: HTMLCanvasElement, video: HTMLVideoElement, mask: Mask, blur: boolean): void {
  scratch ??= document.createElement('canvas');
  small ??= document.createElement('canvas');
  const ctx = out.getContext('2d');
  const mctx = scratch.getContext('2d');
  const sctx = small.getContext('2d');
  if (!ctx || !mctx || !sctx) return;
  const { videoWidth: w, videoHeight: h } = video;
  if (out.width !== w || out.height !== h) {
    out.width = w;
    out.height = h;
  }
  if (!pixels || pixels.width !== mask.width || pixels.height !== mask.height) {
    scratch.width = mask.width;
    scratch.height = mask.height;
    pixels = mctx.createImageData(mask.width, mask.height); // made once, not every frame
  }
  for (let i = 0; i < mask.alpha.length; i++) pixels.data[i * 4 + 3] = mask.alpha[i];
  mctx.putImageData(pixels, 0, 0);
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(video, 0, 0, w, h);
  ctx.globalCompositeOperation = 'destination-in'; // keep the video only where the mask says you are
  ctx.drawImage(scratch, 0, 0, w, h);
  if (blur) {
    // A canvas blur filter is missing in Safari and costly at full size; a frame shrunk to a sixteenth and stretched
    // back blurs the same everywhere.
    small.width = Math.max(1, Math.round(w / 16));
    small.height = Math.max(1, Math.round(h / 16));
    sctx.drawImage(video, 0, 0, small.width, small.height);
    ctx.globalCompositeOperation = 'destination-over'; // behind you
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(small, 0, 0, w, h);
  }
  ctx.restore();
}
