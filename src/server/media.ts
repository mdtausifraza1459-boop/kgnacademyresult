import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from './db.ts';

export type MediaCategory = 'students' | 'teachers' | 'signatures' | 'branding';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB

const ALLOWED_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function getCategoryDir(category: MediaCategory): string {
  const uploadsRoot = path.resolve(getDataDir(), 'uploads');
  const dir = path.resolve(uploadsRoot, category);
  if (!dir.startsWith(uploadsRoot + path.sep)) {
    throw new Error('Invalid media category path.');
  }
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function detectImageMagicMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function saveBase64Image(
  category: MediaCategory,
  dataUrl: string
): { filename: string; mimeType: string; fileSize: number } {
  if (typeof dataUrl !== 'string') {
    throw new Error('Image payload must be a base64 data URL.');
  }

  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    throw new Error('Unsupported image format. Please upload a PNG, JPEG, or WebP image.');
  }

  const base64Data = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Data, 'base64');

  if (buffer.length === 0) {
    throw new Error('Uploaded image is empty.');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Image exceeds the 2 MB maximum size limit.');
  }

  const detectedMime = detectImageMagicMime(buffer);
  if (!detectedMime || !ALLOWED_MIME_TO_EXT[detectedMime]) {
    throw new Error('File contents do not match a valid PNG, JPEG, or WebP image.');
  }

  const ext = ALLOWED_MIME_TO_EXT[detectedMime];
  const filename = `${crypto.randomUUID()}${ext}`;
  const dir = getCategoryDir(category);
  const targetPath = path.resolve(dir, filename);

  if (!targetPath.startsWith(dir + path.sep)) {
    throw new Error('Invalid destination file path.');
  }

  fs.writeFileSync(targetPath, buffer);
  return { filename, mimeType: detectedMime, fileSize: buffer.length };
}

export function resolveSafeMediaPath(category: MediaCategory, filename: string): string | null {
  if (!filename || typeof filename !== 'string') return null;
  if (!/^[a-f0-9-]{36}\.(jpg|png|webp)$/i.test(filename)) {
    return null;
  }
  const dir = getCategoryDir(category);
  const resolved = path.resolve(dir, filename);
  if (!resolved.startsWith(dir + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolved)) {
    return null;
  }
  return resolved;
}

export function deleteMediaFile(category: MediaCategory, filename: string | null | undefined): void {
  if (!filename) return;
  const resolved = resolveSafeMediaPath(category, filename);
  if (resolved) {
    try {
      fs.unlinkSync(resolved);
    } catch (err) {
      console.error('Failed to remove old media file:', err);
    }
  }
}
