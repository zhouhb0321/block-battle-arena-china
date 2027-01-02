import { supabase } from '@/integrations/supabase/client';

export const AD_IMAGE_BUCKET = 'ad-images';
export const MAX_AD_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

export const ALLOWED_AD_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;

const MIME_TO_EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const ALLOWED_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);

export interface AdImageValidationResult {
  valid: boolean;
  error?: string;
  extension?: string;
}

export function validateAdImageFile(file: File | null | undefined): AdImageValidationResult {
  if (!file) {
    return { valid: false, error: '请选择需要上传的图片文件' };
  }

  const lowerName = (file.name || '').toLowerCase();
  const rawExt = lowerName.includes('.') ? lowerName.split('.').pop() || '' : '';
  const mime = (file.type || '').toLowerCase();

  // Explicitly block SVG files to prevent stored XSS vectors.
  if (mime === 'image/svg+xml' || rawExt === 'svg' || rawExt === 'svgz') {
    return {
      valid: false,
      error: '不支持 SVG 格式图片（存在 XSS 安全风险），请上传 PNG、JPG、WebP 或 GIF 格式',
    };
  }

  if (!mime || !MIME_TO_EXTENSION[mime]) {
    return {
      valid: false,
      error: '图片格式不受支持，仅允许上传 PNG、JPG、WebP 或 GIF 格式',
    };
  }

  if (rawExt && !ALLOWED_EXTENSIONS.has(rawExt)) {
    return {
      valid: false,
      error: '图片文件扩展名与安全白名单不符，请上传 .png / .jpg / .webp / .gif 文件',
    };
  }

  if (file.size <= 0) {
    return { valid: false, error: '图片文件不能为空' };
  }

  if (file.size > MAX_AD_IMAGE_SIZE_BYTES) {
    return { valid: false, error: '图片大小不能超过 5MB，请压缩后重试' };
  }

  return {
    valid: true,
    extension: MIME_TO_EXTENSION[mime],
  };
}

/**
 * Extracts the bucket-relative object path for `ad-images` without duplicating
 * the `ads/` prefix. Handles full public/signed Supabase Storage URLs as well
 * as bucket-relative paths.
 */
export function extractAdImageStoragePath(imageUrl: string | null | undefined): string | null {
  if (!imageUrl || typeof imageUrl !== 'string') return null;
  const trimmed = imageUrl.trim();
  if (!trimmed) return null;

  let relativePath = trimmed;

  const bucketMarker = `/${AD_IMAGE_BUCKET}/`;
  const markerIndex = trimmed.indexOf(bucketMarker);
  if (markerIndex !== -1) {
    relativePath = trimmed.slice(markerIndex + bucketMarker.length);
  } else if (/^https?:\/\//i.test(trimmed)) {
    // External non-bucket URL: not managed by our ad-images bucket.
    return null;
  }

  // Strip query string and hash fragment (e.g., signed tokens or cache busters).
  relativePath = relativePath.split('?')[0].split('#')[0];

  try {
    relativePath = decodeURIComponent(relativePath);
  } catch {
    // Keep raw path if URI decoding fails.
  }

  relativePath = relativePath.replace(/^\/+/, '');
  if (!relativePath || relativePath.includes('..')) {
    return null;
  }

  // Normalize accidental duplicate `ads/ads/...` prefix while ensuring single `ads/` prefix.
  while (relativePath.startsWith('ads/ads/')) {
    relativePath = relativePath.slice('ads/'.length);
  }

  return relativePath.startsWith('ads/') ? relativePath : `ads/${relativePath}`;
}

export const uploadAdImage = async (file: File): Promise<string> => {
  const validation = validateAdImageFile(file);
  if (!validation.valid || !validation.extension) {
    throw new Error(validation.error || '图片校验失败');
  }

  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  const filePath = `ads/${Date.now()}-${randomPart}.${validation.extension}`;

  const { error } = await supabase.storage.from(AD_IMAGE_BUCKET).upload(filePath, file, {
    contentType: file.type,
    cacheControl: '3600',
    upsert: false,
  });

  if (error) {
    throw new Error(`上传广告图片失败：${error.message || '请确认已登录且具备广告管理权限'}`);
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from(AD_IMAGE_BUCKET).getPublicUrl(filePath);

  if (!publicUrl) {
    throw new Error('获取广告图片访问链接失败，请重试');
  }

  return publicUrl;
};

export const deleteAdImage = async (imageUrl: string): Promise<void> => {
  const storagePath = extractAdImageStoragePath(imageUrl);
  if (!storagePath) return;

  const { error } = await supabase.storage.from(AD_IMAGE_BUCKET).remove([storagePath]);

  if (error) {
    throw new Error(`删除广告图片失败：${error.message || '存储服务返回异常'}`);
  }
};
