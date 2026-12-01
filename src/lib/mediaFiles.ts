import {
  ALLOWED_AUDIO_MIME_TYPES,
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_AUDIO_BYTES,
  MAX_IMAGE_BYTES,
} from '../shared/aiSettingsLogic';
import { AiImageAttachment } from '../shared/types';

export interface EncodedImageFile {
  attachment: AiImageAttachment;
  previewUrl: string;
  fileName: string;
}

export interface EncodedAudioFile {
  audioBase64: string;
  mimeType: string;
  fileName: string;
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('读取媒体文件失败，请重试。'));
    reader.readAsDataURL(blob);
  });
}

export async function encodeImageFileForAi(file: File): Promise<EncodedImageFile> {
  const mime = (file.type || 'image/jpeg').toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
    throw new Error('仅支持 JPG、PNG、WebP 或 HEIC 格式的小票与截图。');
  }
  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
    throw new Error('图片大小不能超过 6 MB。');
  }
  const dataBase64 = await readBlobAsBase64(file);
  return {
    attachment: {
      mimeType: mime as AiImageAttachment['mimeType'],
      dataBase64,
    },
    previewUrl: `data:${mime};base64,${dataBase64}`,
    fileName: file.name || '小票截图',
  };
}

export async function encodeAudioBlobForAi(
  blob: Blob,
  fileName = 'voice-note.webm',
): Promise<EncodedAudioFile> {
  const rawMime = (blob.type || 'audio/webm').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_MIME_TYPES.has(rawMime)) {
    throw new Error('仅支持 WebM、WAV、MP3、M4A 或 OGG 音频格式。');
  }
  if (blob.size === 0 || blob.size > MAX_AUDIO_BYTES) {
    throw new Error('音频大小不能超过 10 MB 或内容为空。');
  }
  const audioBase64 = await readBlobAsBase64(blob);
  return {
    audioBase64,
    mimeType: rawMime,
    fileName,
  };
}
