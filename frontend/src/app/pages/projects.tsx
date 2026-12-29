import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { motion } from 'motion/react';
import { ArrowUpRight, ExternalLink, FolderKanban, Github, Sparkles } from 'lucide-react';
import { trackSpotlight } from '../components/glass-card';
import { Reveal, SectionHeading } from '../components/reveal';
import { api } from '../utils/api';

/** A team member's project, as returned by /team/projects/*. */
export type OrganizationalProject = {
  id: string;
  title: string;
  description: string;
  tech_stack: string[];
  github_url: string | null;
  live_url: string | null;
  image_url: string | null;
  contributor_name: string;
  contributor_slug: string;
  contributor_photo_url: string | null;
  is_organizational: boolean;
};

/** A lab project added from Admin → Projects (/portfolio/projects). */
type AdminProject = {
  id: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  github_url: string | null;
  live_url: string | null;
  image_url: string | null;
  featured: boolean;
  order_index: number;
};

/** One shape for every lab project, whichever table it came from. */
export type LabProject = {
  key: string;
  href: string;
  title: string;
  description: string;
  category: string | null;
  tags: string[];
  github_url: string | null;
  live_url: string | null;
  image_url: string | null;
  featured: boolean;
  contributor: { name: string; slug: string; photo_url: string | null } | null;
};

const fromAdmin = (p: AdminProject): LabProject => ({
  key: `lab-${p.id}`,
  href: `/projects/lab/${p.id}`,
  title: p.title,
  description: p.description,
  category: p.category || null,
  tags: p.tags ?? [],
  github_url: p.github_url,
  live_url: p.live_url,
  image_url: p.image_url,
  featured: p.featured,
  contributor: null,
});

const fromTeam = (p: OrganizationalProject): LabProject => ({
  key: `team-${p.id}`,
  href: `/projects/${p.id}`,
  title: p.title,
  description: p.description,
  category: null,
  tags: p.tech_stack ?? [],
  github_url: p.github_url,
  live_url: p.live_url,
  image_url: p.image_url,
  featured: false,
  contributor: { name: p.contributor_name, slug: p.contributor_slug, photo_url: p.contributor_photo_url },
});

/**
 * Lab projects are the ones added in Admin → Projects plus team-member projects
 * explicitly marked organizational. Members' personal portfolio projects stay
 * on their own profile pages. Fails only if both sources fail.
 */
export async function loadLabProjects(): Promise<LabProject[]> {
  const [admin, team] = await Promise.allSettled([
    api.get<AdminProject[]>('/portfolio/projects'),
    api.get<OrganizationalProject[]>('/team/projects/organizational'),
  ]);
  if (admin.status === 'rejected' && team.status === 'rejected') throw admin.reason;
  const adminProjects = admin.status === 'fulfilled' ? admin.value.map(fromAdmin) : [];
  const teamProjects = team.status === 'fulfilled' ? team.value.map(fromTeam) : [];
  const all = [...adminProjects, ...teamProjects];
  // Featured first, otherwise keep the order the admin set.
  return [...all.filter((p) => p.featured), ...all.filter((p) => !p.featured)];
}

function ProjectLinks({ project, dark = false }: { project: LabProject; dark?: boolean }) {
  const tone = dark ? 'text-white/70 hover:text-gold' : 'text-black/45 hover:text-primary';
  return (
    <div className="flex gap-3 flex-shrink-0">
      {project.github_url && (
        <a href={project.github_url} target="_blank" rel="noopener noreferrer" className={`${tone} transition-colors`} aria-label={`${project.title} source code`}>
          <Github className="w-4 h-4" />
        </a>
      )}
      {project.live_url && (
        <a href={project.live_url} target="_blank" rel="noopener noreferrer" className={`${tone} transition-colors`} aria-label={`${project.title} live site`}>
          <ExternalLink className="w-4 h-4" />
        </a>
      )}
    </div>
  );
}

function Placeholder({ title }: { title: string }) {
  return (
    <div className="absolute inset-0 bg-gradient-to-br from-primary via-[#5c0d17] to-ink flex items-center justify-center overflow-hidden">
      <div className="absolute inset-0 bg-grid-dark opacity-60" aria-hidden />
      <span className="relative text-6xl font-bold text-white/15 select-none" aria-hidden>
        {title.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
      </span>
    </div>
  );
}

export function ProjectCard({ project, index }: { project: LabProject; index: number }) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-40px' }}
      transition={{ duration: 0.55, delay: (index % 3) * 0.08, ease: [0.22, 1, 0.36, 1] }}
      onPointerMove={trackSpotlight}
      className="spotlight group h-full flex flex-col overflow-hidden rounded-2xl border border-black/[0.07] bg-white/85 backdrop-blur-xl shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_24px_48px_-24px_rgba(139,21,34,0.35)]"
    >
      <Link to={project.href} tabIndex={-1} aria-hidden className="relative block aspect-[16/9] overflow-hidden">
        {project.image_url
          ? <img src={project.image_url} alt="" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
          : <Placeholder title={project.title} />}
        {project.category && (
          <span className="absolute left-4 top-4 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-primary backdrop-blur">{project.category}</span>
        )}
      </Link>
      <div className="flex flex-1 flex-col p-6">
        <h3 className="text-xl font-semibold leading-snug mb-2">
          <Link to={project.href} className="hover:text-primary transition-colors">{project.title}</Link>
        </h3>
        <p className="text-sm leading-relaxed text-black/60 line-clamp-3 mb-4">{project.description}</p>
        {project.tags.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 mb-5" aria-label="Tags">
            {project.tags.slice(0, 5).map((tag) => (
              <li key={tag} className="rounded-full bg-brand-tint-100 px-2.5 py-0.5 text-xs text-primary/90">{tag}</li>
            ))}
          </ul>
        )}
        <div className="mt-auto flex items-center justify-between gap-3 border-t border-black/[0.07] pt-4">
          {project.contributor ? (
            <Link to={`/team/${project.contributor.slug}`} className="flex min-w-0 items-center gap-2 text-xs text-black/55 hover:text-primary">
              {project.contributor.photo_url
                ? <img src={project.contributor.photo_url} alt="" className="h-6 w-6 flex-shrink-0 rounded-full object-cover" />
                : <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">{project.contributor.name.charAt(0)}</span>}
              <span className="truncate">{project.contributor.name}</span>
            </Link>
          ) : (
            <Link to={project.href} className="inline-flex items-center gap-1 text-sm font-medium text-primary" aria-label={`View project: ${project.title}`}>
              View project <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </Link>
          )}
          <div className="flex items-center gap-3">
            {project.contributor && (
              <Link to={project.href} className="text-sm font-medium text-primary" aria-label={`View project: ${project.title}`}>View</Link>
            )}
            <ProjectLinks project={project} />
          </div>
        </div>
      </div>
    </motion.article>
  );
}

function FeaturedProject({ project }: { project: LabProject }) {
  return (
    <Reveal>
      <article className="group relative grid overflow-hidden rounded-3xl bg-ink text-white lg:grid-cols-[1.15fr_1fr]">
        <div className="aurora aurora-a -top-32 -left-20 h-96 w-96 bg-brand-700" aria-hidden />
        <div className="aurora aurora-b -bottom-40 right-0 h-80 w-80 bg-[#7a3b12] opacity-40" aria-hidden />
        <Link to={project.href} tabIndex={-1} aria-hidden className="relative block min-h-[16rem] overflow-hidden lg:min-h-[24rem]">
          {project.image_url
            ? <img src={project.image_url} alt="" className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
            : <Placeholder title={project.title} />}
          <div className="absolute inset-0 bg-gradient-to-t from-ink/70 via-transparent to-transparent lg:bg-gradient-to-r lg:from-transparent lg:to-ink/60" />
        </Link>
        <div className="relative flex flex-col justify-center p-8 sm:p-10 lg:p-12">
          <p className="mb-4 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-gold">
            <Sparkles className="h-4 w-4" /> Featured{project.category ? ` · ${project.category}` : ''}
          </p>
          <h2 className="text-[clamp(1.6rem,2.8vw,2.4rem)] font-bold leading-tight mb-4">{project.title}</h2>
          <p className="text-white/70 leading-relaxed line-clamp-5 mb-6">{project.description}</p>
          {project.tags.length > 0 && (
            <ul className="mb-8 flex flex-wrap gap-2" aria-label="Tags">
              {project.tags.slice(0, 6).map((tag) => (
                <li key={tag} className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs text-white/80">{tag}</li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-5">
            <Link
              to={project.href}
              className="btn-shine inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-ink transition-transform active:scale-[0.97]"
              aria-label={`View project: ${project.title}`}
            >
              Explore project <ArrowUpRight className="h-4 w-4" />
            </Link>
            <ProjectLinks project={project} dark />
          </div>
        </div>
      </article>
    </Reveal>
  );
}

export function Projects() {
  const [projects, setProjects] = useState<LabProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    loadLabProjects()
      .then(setProjects)
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, []);

  // Spotlight one project: the first featured one, or the only one.
  const spotlight = projects.find((p) => p.featured) ?? (projects.length === 1 ? projects[0] : undefined);
  const rest = spotlight ? projects.filter((p) => p !== spotlight) : projects;

  return (
    <div className="min-h-screen pt-28 pb-24 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        <header className="mb-14">
          <SectionHeading
            align="center"
            eyebrow={<><FolderKanban className="h-4 w-4" /> Lab projects</>}
            title={<>What we're <span className="text-gradient-brand">building</span></>}
            intro="Ventures, research and initiatives from NeuroGibs Lab."
          />
        </header>

        {loading ? (
          <div className="space-y-8" aria-busy="true">
            <div className="h-80 rounded-3xl bg-black/5 animate-pulse" />
            <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
              {[...Array(3)].map((_, i) => <div key={i} className="h-96 rounded-2xl bg-black/5 animate-pulse" />)}
            </div>
          </div>
        ) : error ? (
          <p role="alert" className="text-center text-black/60 py-20">Unable to load projects. Please try again shortly.</p>
        ) : projects.length === 0 ? (
          <Reveal className="mx-auto max-w-md rounded-3xl border border-dashed border-primary/25 bg-white/60 px-8 py-16 text-center backdrop-blur">
            <FolderKanban className="mx-auto mb-4 h-10 w-10 text-primary/40" />
            <p className="font-semibold">Projects are on the way</p>
            <p className="mt-2 text-sm text-black/55">We're preparing our first lab projects for publication. Check back soon.</p>
          </Reveal>
        ) : (
          <div className="space-y-12">
            {spotlight && <FeaturedProject project={spotlight} />}
            {rest.length > 0 && (
              <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
                {rest.map((project, index) => <ProjectCard key={project.key} project={project} index={index} />)}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
