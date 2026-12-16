import 'server-only';
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { safeErrorMessage } from '@/lib/security/redact';

// Configure Cloudinary with environment variables or fallback credentials
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || 'ap45qn92',
  api_key: process.env.CLOUDINARY_API_KEY || '257552862843795',
  api_secret: process.env.CLOUDINARY_API_SECRET || '0n-jNtGt67H9YOn6K5X3iCiKrL8',
  secure: true
});

export interface CloudinaryUploadResult {
  url: string;
  publicId: string;
  format: string;
  width: number;
  height: number;
  bytes: number;
}

export async function uploadMediaBufferToCloudinary(
  buffer: Buffer,
  folder: string = 'ghaexplore',
  resourceType: 'image' | 'video' | 'auto' = 'image'
): Promise<CloudinaryUploadResult> {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: resourceType,
        ...(resourceType === 'image'
          ? { transformation: [{ quality: 'auto', fetch_format: 'auto' }] }
          : {})
      },
      (error, result?: UploadApiResponse) => {
        if (error || !result) {
          console.error('[Cloudinary Upload Stream Error]', safeErrorMessage(error));
          return reject(error || new Error('Upload to Cloudinary failed.'));
        }
        resolve({
          url: result.secure_url || result.url,
          publicId: result.public_id,
          format: result.format,
          width: result.width,
          height: result.height,
          bytes: result.bytes
        });
      }
    );

    uploadStream.end(buffer);
  });
}

/**
 * Stream a Buffer directly to Cloudinary.
 * Eliminates large base64 memory spikes and request timeouts.
 */
export async function uploadBufferToCloudinary(
  buffer: Buffer,
  folder: string = 'ghaexplore'
): Promise<CloudinaryUploadResult> {
  return uploadMediaBufferToCloudinary(buffer, folder, 'image');
}

/**
 * Generate signature for direct client-to-Cloudinary uploads.
 * Enables client browsers to upload directly to Cloudinary CDN in milliseconds.
 */
export function getCloudinaryUploadSignature(folder: string = 'ghaexplore') {
  const timestamp = Math.floor(Date.now() / 1000);
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME || 'ap45qn92';
  const apiKey = process.env.CLOUDINARY_API_KEY || '257552862843795';
  const apiSecret = process.env.CLOUDINARY_API_SECRET || '0n-jNtGt67H9YOn6K5X3iCiKrL8';

  const paramsToSign = {
    folder,
    timestamp
  };

  const signature = cloudinary.utils.api_sign_request(paramsToSign, apiSecret);

  return {
    timestamp,
    signature,
    apiKey,
    cloudName,
    folder,
    uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`
  };
}

/**
 * Extract publicId from a Cloudinary URL or return the publicId as-is.
 */
export function extractCloudinaryPublicId(urlOrId: string): string | null {
  if (!urlOrId) return null;
  if (!urlOrId.startsWith('http://') && !urlOrId.startsWith('https://')) {
    return urlOrId;
  }

  try {
    // URL pattern: https://res.cloudinary.com/<cloud>/image/upload/v<version>/<folder>/<filename>.<ext>
    const url = new URL(urlOrId);
    const parts = url.pathname.split('/');
    const uploadIdx = parts.indexOf('upload');
    if (uploadIdx === -1) return null;

    // Skip version tag (e.g., v1794257846) if present
    let publicIdParts = parts.slice(uploadIdx + 1);
    if (publicIdParts[0] && /^v\d+$/.test(publicIdParts[0])) {
      publicIdParts = publicIdParts.slice(1);
    }

    const fullPathWithExt = publicIdParts.join('/');
    // Strip file extension (.jpg, .png, etc.)
    return fullPathWithExt.replace(/\.[^/.]+$/, '');
  } catch {
    return null;
  }
}

export interface RecentCloudinaryAsset {
  url: string;
  publicId: string;
  resourceType: 'image' | 'video';
  createdAt: string;
  bytes: number;
  width?: number;
  height?: number;
}

/**
 * List recently uploaded assets from a Cloudinary folder (newest first).
 */
export async function listRecentCloudinaryMedia(
  prefix: string = 'ghaexplore/telegram',
  maxResults: number = 20
): Promise<{ ok: boolean; items: RecentCloudinaryAsset[]; error?: string }> {
  try {
    const [imagesRes, videosRes] = await Promise.allSettled([
      cloudinary.api.resources({
        type: 'upload',
        resource_type: 'image',
        prefix,
        max_results: maxResults,
        direction: 'desc'
      }),
      cloudinary.api.resources({
        type: 'upload',
        resource_type: 'video',
        prefix: `${prefix}-videos`,
        max_results: Math.min(10, maxResults),
        direction: 'desc'
      })
    ]);

    const items: RecentCloudinaryAsset[] = [];

    if (imagesRes.status === 'fulfilled' && Array.isArray(imagesRes.value?.resources)) {
      for (const r of imagesRes.value.resources) {
        items.push({
          url: r.secure_url || r.url,
          publicId: r.public_id,
          resourceType: 'image',
          createdAt: r.created_at || '',
          bytes: Number(r.bytes || 0),
          width: r.width,
          height: r.height
        });
      }
    }

    if (videosRes.status === 'fulfilled' && Array.isArray(videosRes.value?.resources)) {
      for (const r of videosRes.value.resources) {
        items.push({
          url: r.secure_url || r.url,
          publicId: r.public_id,
          resourceType: 'video',
          createdAt: r.created_at || '',
          bytes: Number(r.bytes || 0),
          width: r.width,
          height: r.height
        });
      }
    }

    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ok: true, items: items.slice(0, maxResults) };
  } catch (err: unknown) {
    console.error('[Cloudinary List Error]', safeErrorMessage(err));
    return { ok: false, items: [], error: safeErrorMessage(err) || 'Failed to list Cloudinary media.' };
  }
}

/**
 * Delete image from Cloudinary by public ID or URL.
 */
export async function deleteFromCloudinary(urlOrId: string): Promise<{ ok: boolean; result?: string; error?: string }> {
  try {
    const publicId = extractCloudinaryPublicId(urlOrId);
    if (!publicId) {
      return { ok: false, error: 'Invalid Cloudinary URL or publicId.' };
    }

    const res = await cloudinary.uploader.destroy(publicId);
    return { ok: res.result === 'ok' || res.result === 'not found', result: res.result };
  } catch (err: unknown) {
    console.error('[Cloudinary Destroy Error]', safeErrorMessage(err));
    return { ok: false, error: safeErrorMessage(err) || 'Failed to delete from Cloudinary.' };
  }
}

