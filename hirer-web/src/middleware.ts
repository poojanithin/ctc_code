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
  const isCandidatePath = path === '/candidate' || path.startsWith('/candidate/')
  const isAdminPath = path === '/admin' || path.startsWith('/admin/')
  const isCandidateApiPath = path === '/api/cv-extract'
  const isPublicPath = path === '/' || path.startsWith('/_next') || path.startsWith('/api/auth') || path.startsWith('/review/') || isCandidatePath || isCandidateApiPath
  const isPendingPath = path === '/pending'
  const isOnboardingPath = path === '/onboarding'
  const isCompleteProfilePath = path === '/auth/complete-profile'
  const isHirerSetupPath = isOnboardingPath || isCompleteProfilePath

  if (!user && !isAuthPath && !isPublicPath) {
    const url = request.nextUrl.clone()
    url.pathname = '/auth'
    url.searchParams.set('type', 'hirer')
    return NextResponse.redirect(url)
  }

  if (user && path === '/auth') {
    const { data: profile } = await supabase
      .from('profiles')
      .select('account_type,deactivated_at')
      .eq('auth_user_id', user.id)
      .single()

    if (profile?.deactivated_at) {
      return supabaseResponse
    }

    if (profile?.account_type === 'candidate') {
      const url = request.nextUrl.clone()
      url.pathname = '/candidate'
      url.search = ''
      return NextResponse.redirect(url)
    }

    if (profile?.account_type === 'admin') {
      const url = request.nextUrl.clone()
      url.pathname = '/admin/accounts'
      url.search = ''
      return NextResponse.redirect(url)
    }

    if (profile?.account_type === 'hirer') {
      const url = request.nextUrl.clone()
      url.pathname = '/dashboard'
      url.search = ''
      return NextResponse.redirect(url)
    }
  }

  if (user && isAdminPath) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('account_type,deactivated_at')
      .eq('auth_user_id', user.id)
      .single()

    if (profile?.deactivated_at) {
      const url = request.nextUrl.clone()
      url.pathname = '/auth'
      url.search = '?deactivated=true'
      return NextResponse.redirect(url)
    }

    if (profile?.account_type !== 'admin') {
      const url = request.nextUrl.clone()
      url.pathname = profile?.account_type === 'candidate' ? '/candidate' : '/dashboard'
      url.search = ''
      return NextResponse.redirect(url)
    }

    return supabaseResponse
  }

  if (user && isHirerSetupPath) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('account_type,deactivated_at')
      .eq('auth_user_id', user.id)
      .single()

    if (profile?.deactivated_at) {
      const url = request.nextUrl.clone()
      url.pathname = '/auth'
      url.search = '?deactivated=true'
      return NextResponse.redirect(url)
    }

    if (profile?.account_type === 'candidate') {
      const url = request.nextUrl.clone()
      url.pathname = '/candidate'
      url.search = ''
      return NextResponse.redirect(url)
    }

    if (profile?.account_type === 'admin') {
      const url = request.nextUrl.clone()
      url.pathname = '/admin/accounts'
      url.search = ''
      return NextResponse.redirect(url)
    }

    if (profile?.account_type !== 'hirer') {
      const url = request.nextUrl.clone()
      url.pathname = '/auth'
      url.searchParams.set('type', 'hirer')
      return NextResponse.redirect(url)
    }

    const { data: hirer } = await supabase
      .from('hirers')
      .select('approved_at')
      .eq('auth_user_id', user.id)
      .maybeSingle()

    if (!hirer) {
      return supabaseResponse
    }

    const url = request.nextUrl.clone()
    url.pathname = hirer.approved_at ? '/dashboard' : '/pending'
    url.search = ''
    return NextResponse.redirect(url)
  }

  // Account-type gate: protected hirer routes require a hirer profile.
  if (user && !isAuthPath && !isPublicPath && !isPendingPath && !path.startsWith('/auth/')) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('account_type,deactivated_at')
      .eq('auth_user_id', user.id)
      .single()

    if (profile?.deactivated_at) {
      const url = request.nextUrl.clone()
      url.pathname = '/auth'
      url.search = '?deactivated=true'
      return NextResponse.redirect(url)
    }

    if (!profile || !['hirer', 'admin'].includes(profile.account_type)) {
      const url = request.nextUrl.clone()
      url.pathname = profile?.account_type === 'candidate' ? '/candidate' : '/auth'
      if (!profile) url.searchParams.set('type', 'hirer')
      return NextResponse.redirect(url)
    }

    if (profile.account_type === 'admin') {
      const url = request.nextUrl.clone()
      url.pathname = '/admin/accounts'
      url.search = ''
      return NextResponse.redirect(url)
    }

    const { data: hirer } = await supabase
      .from('hirers')
      .select('approved_at')
      .eq('auth_user_id', user.id)
      .maybeSingle()

    if (!hirer) {
      const url = request.nextUrl.clone()
      url.pathname = '/onboarding'
      return NextResponse.redirect(url)
    }

    if (!hirer.approved_at) {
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
