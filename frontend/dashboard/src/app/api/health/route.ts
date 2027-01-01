export function GET(): Response {
  const headers = new Headers();
  if (process.env.APP_ENV === 'staging') {
    headers.set('X-Robots-Tag', 'noindex');
  }
  return Response.json({ status: 'ok' }, { status: 200, headers });
}
