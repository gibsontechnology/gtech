import { Linkedin, Mail } from 'lucide-react';
import { Link } from 'react-router';

// lucide-react has no X (formerly Twitter) mark.
function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z" />
    </svg>
  );
}

const linkClass = 'relative inline-flex min-h-8 items-center text-white/60 hover:text-white transition-colors after:absolute after:left-0 after:bottom-1 after:h-px after:w-full after:origin-left after:scale-x-0 after:bg-gold after:transition-transform after:duration-300 hover:after:scale-x-100';
const socialClass = 'h-11 w-11 flex items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-white/70 hover:text-ink hover:bg-gold hover:border-gold hover:-translate-y-0.5 transition-all duration-200';

const columns: { title: string; links: { to: string; label: string }[] }[] = [
  {
    title: 'Explore',
    links: [
      { to: '/projects', label: 'Projects' },
      { to: '/courses', label: 'Courses' },
      { to: '/store', label: 'Store' },
      { to: '/gallery', label: 'Gallery' },
    ],
  },
  {
    title: 'Resources',
    links: [
      { to: '/blog', label: 'Blog & News' },
      { to: '/forms', label: 'Apply / Register' },
      { to: '/docs', label: 'Help & Docs' },
    ],
  },
  {
    title: 'Company',
    links: [
      { to: '/team', label: 'Our Team' },
      { to: '/contact', label: 'Contact' },
    ],
  },
];

export function Footer() {
  return (
    <footer className="relative isolate overflow-hidden bg-ink text-white">
      <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-gold/70 to-transparent" />
      <div aria-hidden className="aurora aurora-a -top-56 left-1/3 h-[28rem] w-[28rem] bg-brand-700 opacity-35 -z-10" />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16">
        <div className="grid grid-cols-2 md:grid-cols-[1.4fr_1fr_1fr_1fr] gap-10">
          {/* Brand */}
          <div className="col-span-2 md:col-span-1 space-y-4">
            <Link to="/" className="inline-flex items-center gap-2.5" aria-label="NeuroGibs Lab home">
              <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-brand-600 to-brand-900 font-heading text-sm font-extrabold text-white ring-1 ring-white/15">NG</span>
              <span className="font-heading text-xl font-bold tracking-tight text-white whitespace-nowrap">NeuroGibs<span className="text-gold"> Lab</span></span>
            </Link>
            <p className="text-[15px] text-white/60 leading-relaxed max-w-sm">
              <span className="whitespace-nowrap">NeuroGibs Lab</span> connects STEM education, applied research, and technology entrepreneurship to develop skills and practical solutions for Liberia, Africa, and beyond.
            </p>
            <div className="flex gap-2 pt-1">
              <a href="https://linkedin.com/company/gibson-technologies" target="_blank" rel="noopener noreferrer" className={socialClass} aria-label="NeuroGibs Lab on LinkedIn">
                <Linkedin className="w-5 h-5" aria-hidden />
              </a>
              <a href="https://x.com/gibsontechs" target="_blank" rel="noopener noreferrer" className={socialClass} aria-label="NeuroGibs Lab on X">
                <XIcon className="w-[18px] h-[18px]" />
              </a>
              <Link to="/contact" className={socialClass} aria-label="Contact NeuroGibs Lab">
                <Mail className="w-5 h-5" aria-hidden />
              </Link>
            </div>
          </div>

          {columns.map((column) => (
            <nav key={column.title} aria-label={column.title} className="space-y-3">
              <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-gold">{column.title}</h3>
              <ul className="space-y-1 text-[15px]">
                {column.links.map((link) => (
                  <li key={link.to}><Link to={link.to} className={linkClass}>{link.label}</Link></li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        {/* Extra bottom padding keeps the floating chat button off the copyright line */}
        <div className="mt-14 py-8 pb-24 sm:pb-8 sm:pr-20 border-t border-white/10 text-sm text-white/50 flex flex-col sm:flex-row gap-2 sm:items-center sm:justify-between">
          <p>&copy; {new Date().getFullYear()} NeuroGibs Lab. All rights reserved.</p>
          <p>Liberia · Africa · Beyond</p>
        </div>
        {/* Oversized faded wordmark */}
        <p aria-hidden className="pointer-events-none select-none -mb-[0.22em] text-center font-heading font-extrabold leading-none tracking-[-0.05em] text-[clamp(4rem,17vw,15rem)] bg-gradient-to-b from-white/[0.09] to-transparent bg-clip-text text-transparent">
          NeuroGibs
        </p>
      </div>
    </footer>
  );
}
