import { browserPlatform } from './browser';
import { tauriPlatform } from './tauri';
import type { Platform } from './types';

export type { Platform } from './types';

export const platform: Platform =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window ? tauriPlatform : browserPlatform;

export const isWeb = (): boolean => platform.kind === 'web';
