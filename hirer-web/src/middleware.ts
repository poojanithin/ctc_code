import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options?: any }>) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options as any)
          )
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()


  const path = request.nextUrl.pathname
  const isAuthPath = path === '/auth' || path.startsWith('/auth/')
  const isPublicPath = path === '/' || path.startsWith('/_next') || path.startsWith('/api/auth') || path.startsWith('/review/') || path === '/candidate' || path.startsWith('/candidate/')
  const isPendingPath = path === '/pending'

  if (!user && !isAuthPath && !isPublicPath) {
    const url = request.nextUrl.clone()
    url.pathname = '/auth'
    return NextResponse.redirect(url)
  }

  if (user && isAuthPath) {
    const url = request.nextUrl.clone()
    url.pathname = '/dashboard'
    return NextResponse.redirect(url)
  }

  // Approval gate: if user is authenticated and on a protected page,
  // check if they have an approved hirer account
  if (user && !isAuthPath && !isPublicPath && !isPendingPath && !path.startsWith('/auth/')) {
    const { data: hirer } = await supabase
      .from('hirers')
      .select('approved_at')
      .eq('auth_user_id', user.id)
      .single()

    // If hirer row exists but not approved, redirect to pending page
    if (hirer && !hirer.approved_at) {
      const url = request.nextUrl.clone()
      url.pathname = '/pending'
      return NextResponse.redirect(url)
    }
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
