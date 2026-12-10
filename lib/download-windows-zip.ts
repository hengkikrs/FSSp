'use client';

import type { BlueprintFile } from './desktop-blueprint';
import { buildZipArchive, isValidZipBytes } from './zip-builder';

export interface DownloadZipResult {
  ok: boolean;
  fileCount: number;
  byteLength: number;
  source: 'client-verified' | 'api-verified' | 'error';
  errorMessage?: string;
}

function triggerBlobDownload(bytes: Uint8Array, filename: string): void {
  // Slice creates a clean ArrayBuffer copy (strict TypeScript BlobPart compatibility)
  const blob = new Blob([bytes.slice()], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();

  // Delay object URL revocation so Windows Chrome/Edge never truncates the download
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

/**
 * Downloads shopee-flash-assistant-windows.zip using a verified binary Blob.
 * Building directly from the server-loaded desktopFiles avoids iframe/proxy
 * navigation redirects that can otherwise save HTML error/auth pages as .zip files.
 */
export async function downloadWindowsBotZip(
  files?: BlueprintFile[]
): Promise<DownloadZipResult> {
  const filename = 'shopee-flash-assistant-windows.zip';

  if (files && files.length > 0) {
    const zipBytes = buildZipArchive(
      files.map((file) => ({
        name: `shopee-flash-assistant/${file.path}`,
        content: file.content,
      }))
    );

    if (isValidZipBytes(zipBytes)) {
      triggerBlobDownload(zipBytes, filename);
      return {
        ok: true,
        fileCount: files.length,
        byteLength: zipBytes.byteLength,
        source: 'client-verified',
      };
    }
  }

  // Fallback to server API route with strict PKZIP magic-byte verification
  try {
    const response = await fetch('/api/download-windows-kit', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });

    if (!response.ok) {
      return {
        ok: false,
        fileCount: 0,
        byteLength: 0,
        source: 'error',
        errorMessage: `HTTP ${response.status}`,
      };
    }

    const buffer = await response.arrayBuffer();
    const zipBytes = new Uint8Array(buffer);

    if (!isValidZipBytes(zipBytes)) {
      return {
        ok: false,
        fileCount: 0,
        byteLength: zipBytes.byteLength,
        source: 'error',
        errorMessage: 'Respon bukan arsip ZIP yang valid.',
      };
    }

    triggerBlobDownload(zipBytes, filename);
    return {
      ok: true,
      fileCount: files?.length ?? 20,
      byteLength: zipBytes.byteLength,
      source: 'api-verified',
    };
  } catch (err) {
    return {
      ok: false,
      fileCount: 0,
      byteLength: 0,
      source: 'error',
      errorMessage: err instanceof Error ? err.message : 'Download failed',
    };
  }
}
