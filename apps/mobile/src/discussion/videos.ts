import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import type { VideoView } from '@jax/shared';
import { ApiRequestError } from '@/api/client';
import { showAlert } from '@/dialog';
import { settleModal } from '@/modal-settle';
import { log } from '@/diag';
import { postRawFile } from './photos';

/** D102: video posts: up to 30 seconds and 25 MB, uploaded as recorded (no processing). */
export const VIDEO_MAX_SECONDS = 30;
export const VIDEO_MAX_MB = 25;

export type UploadedVideo = Omit<VideoView, 'url'> & { url: string };

/** Pick from the library (`record: false`) or record with the camera. Null if cancelled. */
export async function pickVideo(record: boolean) {
  try {
    log('picker', record ? 'camera open' : 'videos open');
    const out = await openVideoPicker(record);
    log('picker', `video done ${out ? 'picked' : 'none'}`);
    return out;
  } catch (e) {
    log('picker', `video FAILED ${e instanceof Error ? e.message : String(e)}`);
    showAlert(
      record ? 'Couldn’t open the camera' : 'Couldn’t open your videos',
      'Please try again.',
      undefined,
      { icon: 'videocam-outline', tone: 'warning' },
    );
    return null;
  }
}

async function openVideoPicker(record: boolean) {
  // iPhone: the system library picker needs no permission; only the camera asks.
  if (record) {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      showAlert(
        'Camera needed',
        'Allow camera access in Settings to record a video.',
        undefined,
        { icon: 'videocam-off-outline', tone: 'warning' },
      );
      return null;
    }
  } else if (Platform.OS !== 'ios') {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return null;
  }
  await settleModal();
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['videos'],
    videoMaxDuration: VIDEO_MAX_SECONDS,
    // iPhone: lets you trim a longer video down to 30 s before it's attached.
    allowsEditing: true,
  };
  const r = record
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options);
  return r.canceled ? null : (r.assets[0] ?? null);
}

export async function uploadVideo(asset: {
  uri: string;
  mimeType?: string | null;
  fileSize?: number;
  duration?: number | null;
}): Promise<UploadedVideo> {
  if (asset.duration && asset.duration > (VIDEO_MAX_SECONDS + 1) * 1000) {
    throw new ApiRequestError(422, 'TOO_LONG', `Videos can be up to ${VIDEO_MAX_SECONDS} seconds.`);
  }
  if (asset.fileSize && asset.fileSize > VIDEO_MAX_MB * 1024 * 1024) {
    throw new ApiRequestError(413, 'TOO_LARGE', `Videos can be up to ${VIDEO_MAX_MB} MB.`);
  }
  const type = asset.mimeType ?? (/\.mov$/i.test(asset.uri) ? 'video/quicktime' : 'video/mp4');
  return postRawFile<UploadedVideo>('/api/v1/videos', asset.uri, type);
}
