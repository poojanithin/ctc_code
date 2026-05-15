import { createHash, randomUUID } from 'node:crypto';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const CV_UPLOAD_ERROR =
  'Could not upload CV. Please retry, or open this page in Chrome/Safari if this browser blocks uploads.';

function hashValue(value: string | null): string | null {
  if (!value) return null;
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function getBearerSubject(authorization: string | null): string | null {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : null;
  const payload = token?.split('.')[1];
  if (!payload) return null;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub?: unknown };
    return typeof decoded.sub === 'string' ? decoded.sub : null;
  } catch {
    return null;
  }
}

function fileExtension(name: string): string | null {
  const match = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match?.[1] ?? null;
}

function classifyUpstreamError(status: number, responseText: string): string {
  const text = responseText.toLowerCase();
  if (status === 401 || status === 403) return 'auth_failed';
  if (status === 413 || text.includes('file too large')) return 'file_too_large';
  if (status === 400 && text.includes('only pdf')) return 'invalid_file_type';
  if (text.includes('claude api error')) return 'claude_api_error';
  if (text.includes('schema validation')) return 'schema_validation';
  if (text.includes('failed to parse claude json')) return 'claude_json_parse';
  if (text.includes('failed to save extracted data')) return 'db_update_failed';
  return status >= 500 ? 'upstream_500' : 'upstream_rejected';
}

function logCvProxy(event: string, fields: Record<string, unknown>): void {
  console.info(JSON.stringify({ event, ...fields }));
}

export async function POST(request: Request) {
  const requestId = randomUUID();
  const startedAt = Date.now();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const authorization = request.headers.get('authorization');
  const authSubjectHash = hashValue(getBearerSubject(authorization));

  if (!supabaseUrl || !supabaseAnonKey) {
    logCvProxy('cv_extract_proxy_config_missing', {
      request_id: requestId,
      duration_ms: Date.now() - startedAt,
    });
    return Response.json({ error: 'CV extraction is not configured.' }, { status: 500 });
  }

  if (!authorization) {
    logCvProxy('cv_extract_proxy_missing_auth', {
      request_id: requestId,
      duration_ms: Date.now() - startedAt,
    });
    return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    logCvProxy('cv_extract_proxy_formdata_failed', {
      request_id: requestId,
      auth_subject_hash: authSubjectHash,
      duration_ms: Date.now() - startedAt,
    });
    return Response.json({ error: 'Could not read CV upload.' }, { status: 400 });
  }

  const cvFile = formData.get('cv');
  const fileMeta = cvFile instanceof File
    ? {
      file_size: cvFile.size,
      file_type: cvFile.type || null,
      file_ext: fileExtension(cvFile.name),
      file_name_hash: hashValue(cvFile.name),
    }
    : {
      file_size: null,
      file_type: null,
      file_ext: null,
      file_name_hash: null,
    };

  logCvProxy('cv_extract_proxy_started', {
    request_id: requestId,
    auth_subject_hash: authSubjectHash,
    ...fileMeta,
  });

  try {
    const upstream = await fetch(`${supabaseUrl}/functions/v1/cv-extract`, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        apikey: supabaseAnonKey,
        'x-ctc-request-id': requestId,
      },
      body: formData,
    });

    const responseText = await upstream.text();
    const contentType = upstream.headers.get('content-type') ?? 'application/json';
    const durationMs = Date.now() - startedAt;

    logCvProxy(upstream.ok ? 'cv_extract_proxy_completed' : 'cv_extract_proxy_upstream_failed', {
      request_id: requestId,
      auth_subject_hash: authSubjectHash,
      upstream_status: upstream.status,
      duration_ms: durationMs,
      error_kind: upstream.ok ? null : classifyUpstreamError(upstream.status, responseText),
      ...fileMeta,
    });

    return new Response(responseText, {
      status: upstream.status,
      headers: { 'content-type': contentType, 'x-ctc-request-id': requestId },
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: 'cv_extract_proxy_fetch_failed',
      request_id: requestId,
      auth_subject_hash: authSubjectHash,
      error_message: error instanceof Error ? error.message : String(error),
      duration_ms: Date.now() - startedAt,
      ...fileMeta,
    }));
    return Response.json({ error: CV_UPLOAD_ERROR }, { status: 502, headers: { 'x-ctc-request-id': requestId } });
  }
}
