import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { loadRealDesktopFiles } from '@/lib/load-desktop-files';
import { buildZipArchive, isValidZipBytes } from '@/lib/zip-builder';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const baseDir = path.resolve(process.cwd(), 'shopee-flash-assistant');
  const files = loadRealDesktopFiles();

  const entries = files.map((file) => {
    const resolvedPath = path.resolve(baseDir, file.path);
    // Strict path confinement check inside shopee-flash-assistant/
    let content = file.content;
    if (
      resolvedPath.startsWith(baseDir + path.sep) &&
      fs.existsSync(resolvedPath)
    ) {
      content = fs.readFileSync(resolvedPath, 'utf-8');
    }

    return {
      name: `shopee-flash-assistant/${file.path}`,
      content,
    };
  });

  const zipBytes = buildZipArchive(entries);

  if (!isValidZipBytes(zipBytes)) {
    return NextResponse.json(
      { error: 'Failed to assemble a valid ZIP archive.' },
      { status: 500 }
    );
  }

  return new NextResponse(Buffer.from(zipBytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Length': String(zipBytes.byteLength),
      'Content-Disposition':
        'attachment; filename="shopee-flash-assistant-windows.zip"',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store, no-transform',
    },
  });
}
