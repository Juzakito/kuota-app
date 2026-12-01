import { Capacitor, registerPlugin } from '@capacitor/core';

export interface ShareTextFileOptions {
  filename: string;
  content: string;
  mimeType?: string;
  title?: string;
}

export interface ShareBase64FileOptions {
  filename: string;
  base64Data: string;
  mimeType?: string;
  title?: string;
  text?: string;
}

export interface KuotaFilesPlugin {
  shareTextFile(opts: ShareTextFileOptions): Promise<{ shared: boolean; filename: string }>;
  shareBase64File(opts: ShareBase64FileOptions): Promise<{ shared: boolean; filename: string }>;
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
    },
    async shareBase64File({ filename, base64Data, mimeType = 'image/png', title, text }: ShareBase64FileOptions) {
      const res = await fetch(base64Data.startsWith('data:') ? base64Data : `data:${mimeType};base64,${base64Data}`);
      const blob = await res.blob();
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          const file = new File([blob], filename, { type: mimeType });
          if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
            await navigator.share({ title: title || filename, text, files: [file] });
            return { shared: true, filename };
          }
        } catch {
          /* fallback a descarga */
        }
      }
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

/** Comparte una imagen Data URL (PNG) por hoja nativa Android (WhatsApp) o Web Share / descarga. */
export async function exportOrShareImageDataUrl(opts: {
  filename: string;
  dataUrl: string;
  mimeType?: string;
  title?: string;
  text?: string;
}): Promise<void> {
  await KuotaFiles.shareBase64File({
    filename: opts.filename,
    base64Data: opts.dataUrl,
    mimeType: opts.mimeType || 'image/png',
    title: opts.title,
    text: opts.text
  });
}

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
