import { beforeEach, describe, expect, it, vi } from 'vitest';

const uploadMock = vi.fn();
const getPublicUrlMock = vi.fn();
const removeMock = vi.fn();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    storage: {
      from: vi.fn(() => ({
        upload: uploadMock,
        getPublicUrl: getPublicUrlMock,
        remove: removeMock,
      })),
    },
  },
}));

import {
  MAX_AD_IMAGE_SIZE_BYTES,
  deleteAdImage,
  extractAdImageStoragePath,
  uploadAdImage,
  validateAdImageFile,
} from '../adImageUpload';

function createMockFile(name: string, type: string, sizeBytes = 1024): File {
  const buffer = new Uint8Array(sizeBytes);
  return new File([buffer], name, { type });
}

describe('adImageUpload', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('validateAdImageFile', () => {
    it('accepts valid png, jpeg, webp, and gif files within 5MB', () => {
      expect(validateAdImageFile(createMockFile('banner.png', 'image/png', 1024))).toEqual({
        valid: true,
        extension: 'png',
      });
      expect(validateAdImageFile(createMockFile('hero.jpg', 'image/jpeg', 2048))).toEqual({
        valid: true,
        extension: 'jpg',
      });
      expect(validateAdImageFile(createMockFile('card.webp', 'image/webp', 4096))).toEqual({
        valid: true,
        extension: 'webp',
      });
      expect(validateAdImageFile(createMockFile('anim.gif', 'image/gif', 1024))).toEqual({
        valid: true,
        extension: 'gif',
      });
    });

    it('blocks SVG files by MIME type and by file extension to prevent XSS', () => {
      const svgByMime = createMockFile('vector.svg', 'image/svg+xml', 512);
      const res1 = validateAdImageFile(svgByMime);
      expect(res1.valid).toBe(false);
      expect(res1.error).toContain('SVG');

      const svgSpoofed = createMockFile('evil.svg', 'image/png', 512);
      const res2 = validateAdImageFile(svgSpoofed);
      expect(res2.valid).toBe(false);
      expect(res2.error).toContain('SVG');
    });

    it('rejects unsupported MIME types, empty files, and files over 5MB', () => {
      expect(validateAdImageFile(createMockFile('doc.pdf', 'application/pdf', 1024)).valid).toBe(
        false,
      );
      expect(validateAdImageFile(createMockFile('empty.png', 'image/png', 0)).valid).toBe(false);
      expect(
        validateAdImageFile(createMockFile('huge.png', 'image/png', MAX_AD_IMAGE_SIZE_BYTES + 1))
          .valid,
      ).toBe(false);
    });
  });

  describe('extractAdImageStoragePath', () => {
    it('extracts storage path without duplicating the ads/ prefix', () => {
      const publicUrl =
        'https://wcwnyvoezudyxiayyzek.supabase.co/storage/v1/object/public/ad-images/ads/1700000-abc.png';
      expect(extractAdImageStoragePath(publicUrl)).toBe('ads/1700000-abc.png');
    });

    it('strips query parameters and normalizes legacy duplicate ads/ads/ paths', () => {
      const signedUrl =
        'https://wcwnyvoezudyxiayyzek.supabase.co/storage/v1/object/sign/ad-images/ads/banner.webp?token=secret';
      expect(extractAdImageStoragePath(signedUrl)).toBe('ads/banner.webp');

      const dupUrl =
        'https://wcwnyvoezudyxiayyzek.supabase.co/storage/v1/object/public/ad-images/ads/ads/banner.jpg';
      expect(extractAdImageStoragePath(dupUrl)).toBe('ads/banner.jpg');
    });

    it('handles relative paths and rejects external URLs or path traversal', () => {
      expect(extractAdImageStoragePath('sample.png')).toBe('ads/sample.png');
      expect(extractAdImageStoragePath('ads/sample.png')).toBe('ads/sample.png');
      expect(extractAdImageStoragePath('https://cdn.example.com/other/banner.png')).toBeNull();
      expect(extractAdImageStoragePath('../secret.png')).toBeNull();
      expect(extractAdImageStoragePath('')).toBeNull();
    });
  });

  describe('uploadAdImage & deleteAdImage', () => {
    it('rejects invalid SVG uploads before calling Supabase Storage', async () => {
      const svgFile = createMockFile('xss.svg', 'image/svg+xml', 128);
      await expect(uploadAdImage(svgFile)).rejects.toThrow('SVG');
      expect(uploadMock).not.toHaveBeenCalled();
    });

    it('uploads validated image and returns public URL', async () => {
      uploadMock.mockResolvedValueOnce({ error: null });
      getPublicUrlMock.mockReturnValueOnce({
        data: {
          publicUrl:
            'https://wcwnyvoezudyxiayyzek.supabase.co/storage/v1/object/public/ad-images/ads/test.png',
        },
      });

      const file = createMockFile('banner.png', 'image/png', 2048);
      const url = await uploadAdImage(file);

      expect(uploadMock).toHaveBeenCalledTimes(1);
      const [uploadedPath, uploadedFile, options] = uploadMock.mock.calls[0];
      expect(uploadedPath).toMatch(/^ads\/\d+-[a-z0-9]+\.png$/);
      expect(uploadedFile).toBe(file);
      expect(options).toMatchObject({ contentType: 'image/png', upsert: false });
      expect(url).toContain('/ad-images/ads/test.png');
    });

    it('removes exact ads/<filename> object without duplicate ads/ prefix', async () => {
      removeMock.mockResolvedValueOnce({ error: null });
      await deleteAdImage(
        'https://wcwnyvoezudyxiayyzek.supabase.co/storage/v1/object/public/ad-images/ads/12345-abc.webp?t=1',
      );
      expect(removeMock).toHaveBeenCalledWith(['ads/12345-abc.webp']);
    });
  });
});
