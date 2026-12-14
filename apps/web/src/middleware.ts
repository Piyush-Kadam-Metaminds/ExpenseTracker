import { NextResponse, type NextRequest } from 'next/server';

const PUBLIC = ['/login', '/verify', '/register', '/accept-invite', '/forgot-password', '/reset-password', '/approve'];

/** Sends visitors without a session cookie to sign-in. The API still checks every request. */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return NextResponse.next();
  if (!req.cookies.has('et_session')) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + req.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|sw.js$|manifest.webmanifest$|icon-\\d+.png$).*)'],
};
