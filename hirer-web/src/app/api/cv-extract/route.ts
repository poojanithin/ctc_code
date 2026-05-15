export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const CV_UPLOAD_ERROR =
  'Could not upload CV. Please retry, or open this page in Chrome/Safari if this browser blocks uploads.';

export async function POST(request: Request) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const authorization = request.headers.get('authorization');

  if (!supabaseUrl || !supabaseAnonKey) {
    return Response.json({ error: 'CV extraction is not configured.' }, { status: 500 });
  }

  if (!authorization) {
    return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json({ error: 'Could not read CV upload.' }, { status: 400 });
  }

  try {
    const upstream = await fetch(`${supabaseUrl}/functions/v1/cv-extract`, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        apikey: supabaseAnonKey,
      },
      body: formData,
    });

    const responseText = await upstream.text();
    const contentType = upstream.headers.get('content-type') ?? 'application/json';

    return new Response(responseText, {
      status: upstream.status,
      headers: { 'content-type': contentType },
    });
  } catch (error) {
    console.error('cv-extract proxy failed', error);
    return Response.json({ error: CV_UPLOAD_ERROR }, { status: 502 });
  }
}
