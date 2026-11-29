import { catalogApi } from '../api';

/**
 * Image storage utility.
 * Uploads catalog item image to Cloudinary via backend API and returns secure CDN URL.
 */
export async function uploadImage(file, path = "catalog", onProgress = null) {
  if (!file) return null;

  try {
    if (onProgress) onProgress(30);
    const res = await catalogApi.uploadImage(file, path);
    if (onProgress) onProgress(100);
    return res.imageUrl;
  } catch (err) {
    console.error("Image upload failed:", err);
    throw err;
  }
}
