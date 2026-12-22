import type { ElectronTtsApi } from '../../electron/types';

declare global {
  interface Window {
    ttsApi?: ElectronTtsApi;
  }
}
