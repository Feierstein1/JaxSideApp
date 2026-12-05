import { Platform } from 'react-native';

/**
 * iPhone only: a native picker (photos, camera, microphone permission) can't open while a
 * pop-up is still sliding away. iOS silently drops it and the screen can stay locked, so
 * the button looks dead and the app seems frozen. Wait for the pop-up to finish closing
 * before opening anything native. Android has no such limit.
 */
const IOS_MODAL_CLOSE_MS = 600;

export const settleModal = (): Promise<void> =>
  Platform.OS === 'ios'
    ? new Promise((resolve) => setTimeout(resolve, IOS_MODAL_CLOSE_MS))
    : Promise.resolve();
