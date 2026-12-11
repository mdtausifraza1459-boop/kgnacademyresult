import crypto from 'node:crypto';
import { getSupabase, isSupabaseConfigured } from './supabase.ts';

export type MediaCategory = 'students' | 'teachers' | 'signatures' | 'branding';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB

const ALLOWED_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function detectImageMagicMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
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

export function validateBase64Image(
  dataUrl: string
): { filename: string; mimeType: string; fileSize: number; base64Data: string } {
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
  return { filename, mimeType: detectedMime, fileSize: buffer.length, base64Data };
}

export async function saveBase64Image(
  category: MediaCategory,
  dataUrl: string
): Promise<{ filename: string; mimeType: string; fileSize: number }> {
  const validated = validateBase64Image(dataUrl);
  const sb = getSupabase();
  const { error } = await sb.from('media_assets').insert({
    category,
    filename: validated.filename,
    mime_type: validated.mimeType,
    file_size: validated.fileSize,
    data_base64: validated.base64Data,
  });

  if (error) {
    throw new Error(`Failed to store image in Supabase: ${error.message}`);
  }

  return {
    filename: validated.filename,
    mimeType: validated.mimeType,
    fileSize: validated.fileSize,
  };
}

export async function getMediaAsset(
  category: MediaCategory,
  filename: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (!filename || typeof filename !== 'string') return null;
  if (!/^[a-f0-9-]{36}\.(jpg|png|webp)$/i.test(filename)) {
    return null;
  }
  if (!isSupabaseConfigured()) return null;

  const sb = getSupabase();
  const { data, error } = await sb
    .from('media_assets')
    .select('mime_type, data_base64')
    .eq('category', category)
    .eq('filename', filename)
    .maybeSingle();

  if (error || !data?.data_base64) {
    return null;
  }

  return {
    buffer: Buffer.from(String(data.data_base64), 'base64'),
    mimeType: String(data.mime_type || 'image/png'),
  };
}

export async function deleteMediaFile(
  category: MediaCategory,
  filename: string | null | undefined
): Promise<void> {
  if (!filename || !isSupabaseConfigured()) return;
  if (!/^[a-f0-9-]{36}\.(jpg|png|webp)$/i.test(filename)) return;
  try {
    const sb = getSupabase();
    await sb
      .from('media_assets')
      .delete()
      .eq('category', category)
      .eq('filename', filename);
  } catch (err) {
    console.error('Failed to remove old media asset from Supabase:', err);
  }
}
