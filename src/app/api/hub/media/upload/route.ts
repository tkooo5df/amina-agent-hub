import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { safeErrorMessage } from '@/lib/security/redact';
import { hydrateWebCopilotSession, saveWebCopilotSession } from '@/lib/ai/agent-memory';
import { flushAiUsageToDb, hydrateAiUsageFromDb, recordAiUsage } from '@/lib/ai/usage-tracker';
import { uploadMediaBufferToCloudinary } from '@/lib/cloudinary/server';

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const formData = await req.formData();
    const files = formData
      .getAll('files')
      .concat(formData.getAll('file'))
      .filter((item): item is File => item instanceof File && item.size > 0);

    if (files.length === 0) {
      return NextResponse.json({ ok: false, error: 'No files provided' }, { status: 400 });
    }

    await hydrateAiUsageFromDb();
    const uploadedUrls: string[] = [];

    for (const file of files.slice(0, 8)) {
      const buf = Buffer.from(await file.arrayBuffer());
      const isVideo = (file.type || '').startsWith('video/');
      const res = await uploadMediaBufferToCloudinary(
        buf,
        isVideo ? 'amina-hub/web-videos' : 'amina-hub/web',
        isVideo ? 'video' : 'image'
      );
      recordAiUsage({
        service: 'cloudinary',
        provider: 'cloudinary',
        model: isVideo ? 'video' : 'image',
        status: 'ok',
        bytes: buf.length
      });
      uploadedUrls.push(res.url);
    }

    const session = await hydrateWebCopilotSession();
    const nextStaged = Array.from(new Set([...session.stagedMedia, ...uploadedUrls]));
    await saveWebCopilotSession({ stagedMedia: nextStaged });
    await flushAiUsageToDb();

    return NextResponse.json({
      ok: true,
      urls: uploadedUrls,
      stagedMedia: nextStaged
    });
  } catch (err) {
    console.error('[hub/media/upload] error:', safeErrorMessage(err));
    return NextResponse.json(
      { ok: false, error: safeErrorMessage(err) || 'Media upload error' },
      { status: 500 }
    );
  }
}
