import { Capacitor, registerPlugin } from '@capacitor/core';

export interface ShareTextFileOptions {
  filename: string;
  content: string;
  mimeType?: string;
  title?: string;
}

export interface KuotaFilesPlugin {
  shareTextFile(opts: ShareTextFileOptions): Promise<{ shared: boolean; filename: string }>;
}

export const KuotaFiles = registerPlugin<KuotaFilesPlugin>('KuotaFiles', {
  web: {
    async shareTextFile({ filename, content, mimeType = 'text/plain' }: ShareTextFileOptions) {
      const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { shared: true, filename };
    }
  }
});

/** Descarga en web o abre la hoja nativa de compartir en Android (WebView ignora `<a download>`). */
export async function exportOrShareTextFile(opts: {
  filename: string;
  content: string;
  mimeType: string;
  title?: string;
}): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await KuotaFiles.shareTextFile(opts);
    return;
  }
  const blob = new Blob([opts.content], { type: `${opts.mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = opts.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
