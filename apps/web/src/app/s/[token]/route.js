// Public share link (REQUIREMENTS_SPEC 10.4, BR-NTF-04): /s/{token} → the shared PDF from the API
// (GET /api/v1/s/{token}); no sign-in. An expired or unknown link gets a short plain page instead
// of the API's JSON. In production the reverse proxy may route /s/ to the API directly.
export const dynamic = 'force-dynamic';

const page = (title, text, status) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 16px;color:#1d2b3a"><h1 style="font-size:1.3rem">${title}</h1><p>${text}</p><p style="color:#667">Dewan Cement Limited</p></body></html>`,
    {
      status,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    },
  );

export async function GET(request, { params }) {
  const { token } = await params;
  if (!/^[\w-]{43}$/.test(token)) return page('Link not found', 'Please check the link.', 404);
  const base = process.env.API_URL ?? 'http://localhost:4000';
  const fwd = request.headers.get('x-forwarded-for');
  const res = await fetch(`${base}/api/v1/s/${token}`, {
    cache: 'no-store',
    headers: fwd ? { 'x-forwarded-for': fwd } : {},
  });
  if (res.status === 410) {
    return page(
      'This link has expired',
      'Download links are valid for a limited time. Please ask Dewan Cement for a new one.',
      410,
    );
  }
  if (res.status === 429)
    return page('Please wait', 'Too many requests. Try again in a minute.', 429);
  if (!res.ok) return page('Link not found', 'Please check the link.', 404);
  const out = new Headers();
  for (const h of ['content-type', 'content-length', 'content-disposition', 'cache-control']) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  out.set('x-robots-tag', 'noindex');
  return new Response(res.body, { status: 200, headers: out });
}
