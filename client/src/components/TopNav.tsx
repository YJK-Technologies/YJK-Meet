import { Link, useLocation } from 'react-router-dom';

export function TopNav() {
  const location = useLocation();
  const isAdmin = location.pathname.startsWith('/admin');

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
      <div className="max-w-[1360px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
        <Link
          to="/"
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          YJK Meet
        </Link>

        <nav
          aria-label="Primary"
          className="flex items-center gap-6 text-sm font-medium text-slate-600"
        >
          <Link
            to="/"
            className={`whitespace-nowrap shrink-0 py-1 transition-colors hover:text-slate-900 ${
              location.pathname === '/'
                ? 'text-slate-900 underline decoration-blue-600 decoration-2 underline-offset-8'
                : ''
            }`}
          >
            Book Session
          </Link>
          <Link
            to="/admin"
            className={`whitespace-nowrap shrink-0 py-1 transition-colors hover:text-slate-900 ${
              isAdmin
                ? 'text-slate-900 underline decoration-blue-600 decoration-2 underline-offset-8'
                : ''
            }`}
          >
            Admin Scheduler
          </Link>
        </nav>

        <div className="shrink-0">
          {isAdmin ? (
            <Link
              to="/"
              className="inline-flex items-center justify-center px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              New Booking
            </Link>
          ) : (
            <Link
              to="/admin"
              className="inline-flex items-center justify-center px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
            >
              Open Scheduler
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
