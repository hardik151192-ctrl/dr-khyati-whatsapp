import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * First line of defence for /admin and /api/admin: refreshes the Supabase
 * login cookie and turns away anyone who is not ADMIN_EMAIL. Every page,
 * server action and API route checks again with getAdmin(), so a mistake in
 * this file can't expose data.
 */
export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const path = request.nextUrl.pathname;
  const isApi = path.startsWith("/api/admin");
  const isLogin = path === "/admin/login";

  let response = NextResponse.next({ request });
  let email: string | undefined;
  if (url && key && adminEmail) {
    const supabase = createServerClient(url, key, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookies) => {
          for (const { name, value } of cookies) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookies) response.cookies.set(name, value, options);
        },
      },
    });
    // getUser() asks Supabase to verify the token (and refreshes it if needed).
    const { data } = await supabase.auth.getUser();
    email = data.user?.email?.toLowerCase();
  }
  const signedIn = !!email && email === adminEmail;

  if (isLogin) {
    return signedIn ? NextResponse.redirect(new URL("/admin", request.url)) : response;
  }
  if (signedIn) return response;
  if (isApi) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.redirect(new URL("/admin/login", request.url));
}

export const config = {
  matcher: ["/admin/:path*", "/api/admin/:path*"],
};
