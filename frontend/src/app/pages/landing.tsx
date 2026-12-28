import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { Link } from 'react-router';
import {
  ArrowRight, ArrowUpRight, Rocket, GraduationCap, Handshake, Quote, Pause, Play, BookOpen, HeartPulse,
  MapPin, Sparkles, FlaskConical, Hammer, Lightbulb,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { GlassCard, trackSpotlight } from '../components/glass-card';
import { NeuralCanvas } from '../components/neural-canvas';
import { Reveal, SectionHeading } from '../components/reveal';
import { StarRating } from '../components/star-rating';
import { ProjectCard, type OrganizationalProject } from './projects';
import type { Course } from '../store/courseStore';
import { api } from '../utils/api';

type PartnerItem = { id: string; name: string; logo_url: string; website_url: string };
type BusinessItem = { id: string; name: string; logo_url: string; website_url: string };
type TestimonialItem = { id: string; author_name: string; author_title: string | null; content: string; rating: number };

// Keeps "NeuroGibs Lab" together on one line.
const Brand = () => <span className="whitespace-nowrap">NeuroGibs Lab</span>;
const ease = [0.22, 1, 0.36, 1] as const;

function LogoCarousel({ items, label }: { items: { id: string; name: string; logo_url: string; website_url: string }[]; label: string }) {
  // Duplicate items for the infinite scroll effect; hovering pauses it.
  const doubled = [...items, ...items];

  return (
    <section className="py-14 px-4 sm:px-6 lg:px-8 overflow-hidden" aria-label={label}>
      <div className="max-w-7xl mx-auto">
        <p className="mb-8 text-center text-sm font-semibold uppercase tracking-[0.18em] text-text-secondary">{label}</p>
        <div className="relative group">
          <div
            className="flex gap-12 items-center group-hover:[animation-play-state:paused]"
            style={{ animation: `scroll-logos ${items.length * 3}s linear infinite` }}
          >
            {doubled.map((item, idx) => (
              <a
                key={`${item.id}-${idx}`}
                href={item.website_url}
                target="_blank"
                rel="noopener noreferrer"
                aria-hidden={idx >= items.length ? true : undefined}
                tabIndex={idx >= items.length ? -1 : undefined}
                className="flex-shrink-0 flex items-center justify-center h-16 w-36 grayscale hover:grayscale-0 transition-all duration-300 opacity-60 hover:opacity-100 hover:scale-105"
                title={item.name}
              >
                {item.logo_url ? (
                  <img src={item.logo_url} alt={item.name} className="h-full w-full object-contain" />
                ) : (
                  <div className="h-12 w-32 flex items-center justify-center rounded-lg border border-surface-border bg-surface text-sm text-text-secondary font-medium px-3 text-center leading-tight">
                    {item.name}
                  </div>
                )}
              </a>
            ))}
          </div>
          <div className="pointer-events-none absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-white to-transparent" />
          <div className="pointer-events-none absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-white to-transparent" />
        </div>
      </div>
    </section>
  );
}

const bannerSlides = [
  { image: '/img/stem_education.png', eyebrow: 'STEM Education', title: 'Build understanding. Develop practical skills.' },
  { image: '/img/research_and_innovation.png', eyebrow: 'Applied Research', title: 'Investigate meaningful questions. Develop and test ideas.' },
  { image: '/img/tech_entrepreneurship.png', eyebrow: 'Technology Ventures', title: 'Turn validated ideas into useful products and sustainable businesses.' },
];

const focusAreas = [
  {
    icon: Rocket,
    title: 'Technology Ventures',
    description: 'We develop ideas into useful products and sustainable businesses. Our approach begins with understanding a problem, testing a solution, and building around the needs of the people who will use it.',
    link: { to: '/projects', label: 'Explore Our Ventures' },
  },
  {
    icon: GraduationCap,
    title: 'STEM Education and Research',
    description: 'We help learners build technical understanding and practical skills through STEM education, hands-on projects, and opportunities to engage with research.',
    link: { to: '/courses', label: 'Explore Learning Opportunities' },
  },
  {
    icon: Handshake,
    title: 'Collaboration and Partnerships',
    description: 'We welcome collaboration with educators, researchers, entrepreneurs, healthcare providers, and institutions to investigate problems and develop useful solutions.',
    link: { to: '/contact', label: 'Discuss a Partnership' },
  },
];

const disciplines = ['STEM Education', 'Applied Research', 'Technology Ventures', 'Healthcare Software', 'Hands-on Projects', 'Entrepreneurship', 'Partnerships', 'Liberia · Africa · Beyond'];

const cycle = [
  { icon: Lightbulb, label: 'Learn', text: 'Learning informs research' },
  { icon: FlaskConical, label: 'Research', text: 'Research strengthens products' },
  { icon: Hammer, label: 'Build', text: 'Practice creates new questions' },
];

function HeroCarousel() {
  const reduceMotion = useReducedMotion();
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const playing = !paused && !interacting && !reduceMotion;
  const count = bannerSlides.length;

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setActive((c) => (c + 1) % count), 6000);
    return () => window.clearInterval(id);
  }, [playing, count]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); setActive((c) => (c + 1) % count); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); setActive((c) => (c - 1 + count) % count); }
  };

  const slide = bannerSlides[active];

  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label="NeuroGibs Lab focus areas"
      tabIndex={0}
      onKeyDown={onKeyDown}
      onMouseEnter={() => setInteracting(true)}
      onMouseLeave={() => setInteracting(false)}
      onFocus={() => setInteracting(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setInteracting(false); }}
      className="relative rounded-[1.75rem] overflow-hidden border border-white/15 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.7)] aspect-[4/5] sm:aspect-[5/4] lg:aspect-auto lg:min-h-[520px] bg-black/30"
    >
      {bannerSlides.map((s, index) => (
        <motion.div
          key={s.title}
          className="absolute inset-0"
          initial={false}
          animate={{ opacity: index === active ? 1 : 0, scale: index === active ? 1 : 1.06 }}
          transition={{ duration: 1.1, ease }}
          aria-hidden={index !== active}
        >
          <img src={s.image} alt="" className="h-full w-full object-cover" />
        </motion.div>
      ))}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 via-45% to-transparent" />

      <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8 text-white" aria-live={playing ? 'off' : 'polite'}>
        <motion.div key={slide.title} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease }}>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold mb-3">{slide.eyebrow}</p>
          <h2 className="text-2xl sm:text-3xl max-w-xl leading-tight text-white font-semibold">{slide.title}</h2>
        </motion.div>
        <div className="flex items-center gap-1 mt-5 -ml-3">
          {bannerSlides.map((s, index) => (
            <button
              key={s.eyebrow}
              type="button"
              aria-label={`Show slide ${index + 1}: ${s.eyebrow}`}
              aria-current={index === active}
              onClick={() => setActive(index)}
              className="h-11 min-w-11 px-3 flex items-center justify-center rounded-lg"
            >
              <span className="relative block h-1.5 w-10 overflow-hidden rounded-full bg-white/30">
                {index === active && (
                  <motion.span
                    key={`${active}-${playing}`}
                    className="absolute inset-y-0 left-0 rounded-full bg-white"
                    initial={{ width: playing ? '0%' : '100%' }}
                    animate={{ width: '100%' }}
                    transition={{ duration: playing ? 6 : 0, ease: 'linear' }}
                  />
                )}
              </span>
            </button>
          ))}
          {!reduceMotion && (
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
              className="ml-auto h-11 w-11 flex items-center justify-center rounded-full text-white/85 hover:text-white bg-white/10 hover:bg-white/20 backdrop-blur transition-colors"
            >
              {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Hero() {
  const lines = ['Building skills,', 'advancing research,'];
  return (
    <section className="relative isolate overflow-hidden bg-ink text-white pt-32 lg:pt-36">
      {/* Decorative layers */}
      <div aria-hidden className="absolute inset-0 -z-10">
        <div className="aurora aurora-a -top-40 -left-32 h-[34rem] w-[34rem] bg-brand-700" />
        <div className="aurora aurora-b top-1/3 -right-40 h-[30rem] w-[30rem] bg-[#7a3b12] opacity-40" />
        <div className="absolute inset-0 bg-grid-dark" />
        <NeuralCanvas className="opacity-80" />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-ink" />
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-[1.05fr_0.95fr] gap-12 lg:gap-14 items-center pb-20 lg:pb-24">
        <div>
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease }}>
            <a
              href="#health"
              className="group inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-white/[0.06] py-1.5 pl-2 pr-3.5 text-sm text-white/85 backdrop-blur-md transition-colors hover:border-gold/50 hover:bg-white/10 mb-7"
            >
              <span className="inline-flex items-center gap-1.5 rounded-full bg-gold/15 px-2 py-0.5 text-xs font-semibold text-gold">
                <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-gold" aria-hidden />
                New
              </span>
              NeuroGibs Health is in development
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </a>
          </motion.div>

          <h1 className="text-[clamp(2.3rem,4.4vw,3.75rem)] leading-[1.05] font-extrabold tracking-[-0.03em] text-white mb-7">
            {lines.map((line, i) => (
              <motion.span key={line} className="block" initial={{ opacity: 0, y: 28 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.1 + i * 0.12, ease }}>
                {line}
              </motion.span>
            ))}
            <motion.span className="block text-gradient" initial={{ opacity: 0, y: 28 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.34, ease }}>
              creating technology that matters.
            </motion.span>
          </h1>

          <motion.p className="text-lg sm:text-xl text-white/75 leading-relaxed max-w-xl mb-10" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.5, ease }}>
            <Brand /> brings together STEM learning, applied research, and entrepreneurship to address practical challenges in Liberia, across Africa, and beyond.
          </motion.p>

          <motion.div className="flex flex-col sm:flex-row gap-3" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.62, ease }}>
            <Button asChild size="lg" className="group h-13 px-7 bg-white text-ink hover:bg-white shadow-[0_10px_40px_-10px_rgba(214,168,79,0.6)] hover:shadow-[0_14px_50px_-10px_rgba(214,168,79,0.85)]">
              <Link to="/projects">
                Explore Our Work
                <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" aria-hidden />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="h-13 px-7 bg-white/[0.04] border-white/25 text-white backdrop-blur-md hover:bg-white/10 hover:text-white hover:border-white/50">
              <Link to="/courses">Explore Courses</Link>
            </Button>
          </motion.div>

          <motion.ul className="mt-10 flex flex-wrap gap-x-6 gap-y-3 text-sm text-white/65" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1, delay: 0.85 }}>
            {focusAreas.map(({ icon: Icon, title }) => (
              <li key={title} className="inline-flex items-center gap-2"><Icon className="h-4 w-4 text-gold" aria-hidden />{title}</li>
            ))}
          </motion.ul>
        </div>

        <motion.div className="relative" initial={{ opacity: 0, y: 30, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 1, delay: 0.25, ease }}>
          <div aria-hidden className="absolute -inset-6 rounded-[2.5rem] bg-gradient-to-tr from-brand-700/50 via-transparent to-gold/25 blur-3xl" />
          <HeroCarousel />
          <div className="animate-float absolute -bottom-5 -left-4 sm:-left-8 hidden sm:flex items-center gap-3 rounded-2xl border border-white/15 bg-ink-2/80 px-4 py-3 shadow-2xl backdrop-blur-xl">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gold/15"><MapPin className="h-4 w-4 text-gold" aria-hidden /></span>
            <span className="text-sm leading-tight">
              <span className="block font-semibold text-white">Rooted in Liberia</span>
              <span className="block text-white/60">Working across Africa</span>
            </span>
          </div>
        </motion.div>
      </div>

      {/* Discipline ticker */}
      <div aria-hidden className="relative border-y border-white/10 bg-white/[0.02] py-5 overflow-hidden">
        <div className="marquee">
          {[...disciplines, ...disciplines].map((item, i) => (
            <span key={`${item}-${i}`} className="flex items-center gap-8 pr-8 text-sm font-medium uppercase tracking-[0.2em] text-white/55 whitespace-nowrap">
              {item}
              <Sparkles className="h-3.5 w-3.5 text-gold/70" />
            </span>
          ))}
        </div>
        <div className="pointer-events-none absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-ink to-transparent" />
        <div className="pointer-events-none absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-ink to-transparent" />
      </div>
    </section>
  );
}

function FocusBento() {
  const [ventures, education, partnerships] = focusAreas;
  const SmallCard = ({ area, index }: { area: typeof focusAreas[number]; index: number }) => {
    const Icon = area.icon;
    return (
      <GlassCard hover className="group relative h-full p-8 flex flex-col overflow-hidden">
        <span aria-hidden className="absolute right-6 top-4 font-heading text-6xl font-extrabold text-black/[0.05]">0{index + 1}</span>
        <div className="mb-6 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-900 shadow-[0_8px_20px_-8px_rgba(139,21,34,0.7)] transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
          <Icon className="h-6 w-6 text-white" aria-hidden />
        </div>
        <h3 className="text-2xl font-bold mb-3">{area.title}</h3>
        <p className="text-base text-text-secondary leading-relaxed mb-6">{area.description}</p>
        <Link to={area.link.to} className="mt-auto inline-flex items-center gap-1.5 font-semibold text-primary hover:text-primary-hover min-h-11">
          {area.link.label}
          <ArrowUpRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
        </Link>
      </GlassCard>
    );
  };
  const VenturesIcon = ventures.icon;

  return (
    <section className="relative py-24 px-4 sm:px-6 lg:px-8" aria-labelledby="what-we-do">
      <div aria-hidden className="absolute inset-x-0 top-0 h-[480px] bg-grid -z-10" />
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6 mb-14">
          <div id="what-we-do"><SectionHeading eyebrow="What we do" title={<>Three areas of work, <span className="text-gradient-brand">one connected mission.</span></>} /></div>
          <Reveal delay={0.1} className="max-w-md">
            <p className="text-lg text-text-secondary leading-relaxed">From the classroom to the lab to the market, each part of our work strengthens the others.</p>
          </Reveal>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Ventures: wide image card */}
          <Reveal className="lg:col-span-2">
            <div onPointerMove={trackSpotlight} className="spotlight group relative h-full min-h-[380px] overflow-hidden rounded-2xl bg-ink text-white shadow-[0_20px_50px_-20px_rgba(18,7,11,0.6)]">
              <img src="/img/tech_entrepreneurship.png" alt="" className="absolute inset-0 h-full w-full object-cover opacity-55 transition-transform duration-[1.2s] ease-out group-hover:scale-105" />
              <div className="absolute inset-0 bg-gradient-to-tr from-ink via-ink/80 to-transparent" />
              <div className="relative flex h-full flex-col justify-end p-8 sm:p-10">
                <span aria-hidden className="absolute right-8 top-6 font-heading text-6xl font-extrabold text-white/10">01</span>
                <div className="mb-6 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/15 bg-white/10 backdrop-blur-md">
                  <VenturesIcon className="h-6 w-6 text-gold" aria-hidden />
                </div>
                <h3 className="text-3xl font-bold mb-3 text-white">{ventures.title}</h3>
                <p className="max-w-xl text-lg text-white/80 leading-relaxed mb-6">{ventures.description}</p>
                <Link to={ventures.link.to} className="inline-flex w-fit items-center gap-1.5 font-semibold text-gold hover:text-white min-h-11 transition-colors">
                  {ventures.link.label}
                  <ArrowUpRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
                </Link>
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.1}><SmallCard area={education} index={1} /></Reveal>
          <Reveal delay={0.05}><SmallCard area={partnerships} index={2} /></Reveal>

          {/* How the work connects */}
          <Reveal delay={0.15} className="lg:col-span-2">
            <GlassCard className="h-full p-8 sm:p-10 overflow-hidden">
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-primary mb-3">How it connects</p>
              <h3 className="text-2xl sm:text-3xl font-bold mb-8 max-w-xl">A cycle where every stage feeds the next.</h3>
              <ol className="relative grid gap-6 sm:grid-cols-3">
                <div aria-hidden className="absolute left-6 right-6 top-6 hidden h-0.5 sm:block bg-gradient-to-r from-brand-700 via-gold to-brand-700 bg-[length:200%_100%] [animation:gradient-pan_4s_linear_infinite_alternate] rounded-full opacity-60" />
                {cycle.map(({ icon: Icon, label, text }, i) => (
                  <motion.li
                    key={label}
                    className="relative"
                    initial={{ opacity: 0, y: 14 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true }}
                    transition={{ duration: 0.6, delay: 0.2 + i * 0.18, ease }}
                  >
                    <span className="relative z-10 mb-4 flex h-12 w-12 items-center justify-center rounded-full border-4 border-white bg-brand-tint-100 shadow-md">
                      <Icon className="h-5 w-5 text-primary" aria-hidden />
                    </span>
                    <p className="font-heading text-lg font-bold">{label}</p>
                    <p className="text-text-secondary">{text}</p>
                  </motion.li>
                ))}
              </ol>
            </GlassCard>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

function WhySection() {
  const ref = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const y = useTransform(scrollYProgress, [0, 1], reduceMotion ? ['0%', '0%'] : ['-8%', '8%']);

  return (
    <section className="py-24 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto grid lg:grid-cols-2 gap-12 lg:gap-16 items-center">
        <div>
          <SectionHeading eyebrow={<>Why <Brand /></>} title="Connecting what we learn with what we build." />
          <Reveal delay={0.1}>
            <div className="mt-6 space-y-4 text-lg text-text-secondary leading-relaxed mb-9">
              <p><Brand /> connects education, research, and entrepreneurship because progress depends on people who can understand problems, investigate ideas, and turn knowledge into practical solutions.</p>
              <p>Our goal is to help learners develop their capabilities, support meaningful research, and build technology ventures that respond to real needs. We begin with the communities and institutions we aim to serve, using their experiences to guide what we explore and develop.</p>
              <p>Starting with Liberia and looking across Africa, we are building an organization where learning informs research, research strengthens products, and practical experience creates new questions worth investigating.</p>
            </div>
            <Button asChild size="lg" variant="outline" className="group rounded-full px-6">
              <Link to="/team">
                Learn About <Brand />
                <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" aria-hidden />
              </Link>
            </Button>
          </Reveal>
        </div>

        <Reveal delay={0.1}>
          <div ref={ref} className="relative overflow-hidden rounded-[1.75rem] aspect-[4/5] sm:aspect-[5/4] lg:aspect-[4/5] shadow-[0_30px_70px_-25px_rgba(18,7,11,0.55)]">
            <motion.img style={{ y }} src="/img/research_and_innovation.png" alt="" className="absolute inset-0 h-[116%] -top-[8%] w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-ink/90 via-ink/20 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 p-8 text-white">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold mb-2">Applied Research</p>
              <p className="text-2xl font-semibold leading-snug max-w-md">Investigate meaningful questions. Develop and test ideas.</p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

const healthRoadmap = [
  { stage: 'Initial focus', text: 'Understanding clinic and laboratory workflows, and where better software can make a measurable difference.' },
  { stage: 'Exploring', text: 'Insurance administration through licensed partners.' },
  { stage: 'Planned', text: 'A computational medical AI research program.' },
];

function HealthInitiative() {
  return (
    <section id="health" className="scroll-mt-24 py-16 px-4 sm:px-6 lg:px-8" aria-labelledby="health-heading">
      <Reveal>
        <div className="relative isolate max-w-7xl mx-auto overflow-hidden rounded-[2rem] bg-ink text-white shadow-[0_40px_90px_-30px_rgba(18,7,11,0.7)]">
          <div aria-hidden className="absolute inset-0 -z-10">
            <div className="aurora aurora-a -top-32 right-0 h-96 w-96 bg-brand-700" />
            <div className="absolute inset-0 bg-grid-dark opacity-70" />
          </div>
          {/* Heartbeat line */}
          <svg aria-hidden viewBox="0 0 1200 80" preserveAspectRatio="none" className="absolute inset-x-0 top-10 h-16 w-full opacity-40">
            <path className="ecg-path" d="M0 40 H420 L450 40 L470 12 L495 70 L515 22 L535 40 H760 L780 40 L795 28 L810 52 L825 40 H1200" fill="none" stroke="#D6A84F" strokeWidth="2" strokeLinejoin="round" />
          </svg>

          <div className="relative grid lg:grid-cols-[1.1fr_0.9fr] gap-12 p-8 sm:p-12 lg:p-16 pt-28 sm:pt-32 lg:pt-36">
            <div>
              <div className="flex flex-wrap items-center gap-3 mb-6">
                <p className="text-xs sm:text-sm font-semibold uppercase tracking-[0.18em] text-gold">Introducing NeuroGibs Health</p>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-gold/40 bg-gold/10 px-3 py-1 text-xs font-semibold text-white">
                  <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-gold" aria-hidden />
                  In Development
                </span>
              </div>
              <h2 id="health-heading" className="text-[clamp(1.9rem,3.6vw,3rem)] leading-[1.1] font-bold tracking-tight text-white mb-6">
                Developing technology for <span className="text-gradient">better healthcare operations.</span>
              </h2>
              <div className="space-y-4 text-lg text-white/80 leading-relaxed mb-9">
                <p>NeuroGibs Health is our developing healthcare division, beginning with software designed around the everyday needs of healthcare providers in Liberia.</p>
                <p>Our initial focus is understanding clinic and laboratory workflows and identifying where better software can make a measurable difference. Our roadmap also includes exploring insurance administration through licensed partners and establishing a computational medical AI research program.</p>
                <p>We welcome conversations with healthcare providers, insurance organizations, and researchers interested in helping shape this work.</p>
              </div>
              <Button asChild size="lg" className="group rounded-full px-7 bg-white text-ink hover:bg-white shadow-[0_10px_40px_-12px_rgba(214,168,79,0.7)]">
                <Link to="/contact">
                  Discuss a Pilot or Partnership
                  <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" aria-hidden />
                </Link>
              </Button>
            </div>

            <div className="lg:pl-12 lg:border-l lg:border-white/10 flex flex-col justify-center">
              <div className="w-12 h-12 rounded-2xl border border-white/15 bg-white/10 flex items-center justify-center mb-6 backdrop-blur">
                <HeartPulse className="w-6 h-6 text-gold" aria-hidden />
              </div>
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-white/60 mb-6">Roadmap</p>
              <ol className="relative space-y-7 before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-gradient-to-b before:from-gold before:via-gold/40 before:to-white/10">
                {healthRoadmap.map((item, i) => (
                  <motion.li
                    key={item.stage}
                    className="relative pl-9"
                    initial={{ opacity: 0, x: 16 }}
                    whileInView={{ opacity: 1, x: 0 }}
                    viewport={{ once: true }}
                    transition={{ duration: 0.6, delay: 0.15 + i * 0.15, ease }}
                  >
                    <span aria-hidden className={`absolute left-0 top-1.5 h-[15px] w-[15px] rounded-full border-2 border-gold ${i === 0 ? 'bg-gold pulse-dot' : 'bg-ink'}`} />
                    <p className="text-sm font-semibold text-gold mb-1">{item.stage}</p>
                    <p className="text-base text-white/85 leading-relaxed">{item.text}</p>
                  </motion.li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

function FeaturedCourses({ courses }: { courses: Course[] }) {
  return (
    <section className="py-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-12">
          <SectionHeading eyebrow={<>Learn with <Brand /></>} title="Featured courses" />
          <Link to="/courses" className="group inline-flex items-center gap-1.5 font-semibold text-primary hover:text-primary-hover min-h-11">
            View all courses <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" aria-hidden />
          </Link>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {courses.map((course, i) => (
            <Reveal key={course.id} delay={i * 0.08}>
              <Link to={`/courses/${course.id}`} className="group block h-full rounded-2xl">
                <GlassCard hover className="h-full overflow-hidden flex flex-col">
                  <div className="relative aspect-video bg-gradient-to-br from-brand-tint-100 to-brand-tint-50 overflow-hidden">
                    {course.thumbnail_url ? (
                      <img src={course.thumbnail_url} alt="" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-110" />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center"><BookOpen className="w-10 h-10 text-primary/40" aria-hidden /></div>
                    )}
                    <span className="absolute left-4 top-4 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold capitalize text-ink backdrop-blur">
                      {String(course.level ?? '').replace(/_/g, ' ') || 'Course'}
                    </span>
                  </div>
                  <div className="p-6 flex flex-col flex-1">
                    <h3 className="text-xl font-bold leading-snug mb-2 group-hover:text-primary transition-colors">{course.title}</h3>
                    {course.short_description && <p className="text-base text-text-secondary leading-relaxed line-clamp-3 mb-5">{course.short_description}</p>}
                    <div className="mt-auto flex items-center justify-between">
                      <p className="font-bold text-primary">{course.is_free || !Number(course.price) ? 'Free' : `$${Number(course.price).toFixed(2)}`}</p>
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-tint-100 text-primary transition-all group-hover:bg-primary group-hover:text-white">
                        <ArrowUpRight className="h-4 w-4" aria-hidden />
                      </span>
                    </div>
                  </div>
                </GlassCard>
              </Link>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

function ClosingCta() {
  return (
    <section className="py-24 px-4 sm:px-6 lg:px-8">
      <Reveal>
        <div className="border-glow max-w-5xl mx-auto rounded-[2rem]">
          <div className="relative isolate overflow-hidden rounded-[2rem] bg-ink px-8 py-16 sm:px-16 sm:py-20 text-center text-white">
            <div aria-hidden className="absolute inset-0 -z-10">
              <div className="aurora aurora-a -bottom-40 left-1/4 h-96 w-96 bg-brand-700" />
              <div className="aurora aurora-b -top-40 right-1/4 h-80 w-80 bg-[#7a3b12] opacity-40" />
              <NeuralCanvas className="opacity-50" />
            </div>
            <h2 className="text-[clamp(2rem,4vw,3.25rem)] leading-[1.08] font-extrabold tracking-tight text-white mb-6">
              Learn with us. Build with us. <span className="text-gradient">Work with us.</span>
            </h2>
            <p className="text-lg text-white/75 mb-10 max-w-2xl mx-auto leading-relaxed">
              Explore learning opportunities, discover our developing initiatives, or start a conversation about a research collaboration, product idea, or partnership.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Button asChild size="lg" className="group rounded-full px-7 bg-white text-ink hover:bg-white shadow-[0_10px_40px_-10px_rgba(214,168,79,0.6)]">
                <Link to="/projects">Explore Our Work <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" aria-hidden /></Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="rounded-full px-7 bg-white/[0.04] border-white/25 text-white backdrop-blur-md hover:bg-white/10 hover:text-white hover:border-white/50">
                <Link to="/contact">Contact Us</Link>
              </Button>
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

export function Landing() {
  const [partners, setPartners] = useState<PartnerItem[]>([]);
  const [businesses, setBusinesses] = useState<BusinessItem[]>([]);
  const [testimonials, setTestimonials] = useState<TestimonialItem[]>([]);
  const [projects, setProjects] = useState<OrganizationalProject[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);

  useEffect(() => {
    api.get<PartnerItem[]>('/partners').then(setPartners).catch(() => {});
    api.get<BusinessItem[]>('/partners/businesses').then(setBusinesses).catch(() => {});
    api.get<TestimonialItem[]>('/portfolio/testimonials').then(setTestimonials).catch(() => {});
    api.get<OrganizationalProject[]>('/team/projects/organizational').then(setProjects).catch(() => {});
    api.get<Course[]>('/courses/?limit=3').then((c) => setCourses(c.slice(0, 3))).catch(() => {});
  }, []);

  return (
    <div className="min-h-screen">
      <Hero />
      <FocusBento />
      <WhySection />
      <HealthInitiative />

      {courses.length > 0 && <FeaturedCourses courses={courses} />}
      {partners.length > 0 && <LogoCarousel items={partners} label="Our Partners" />}
      {businesses.length > 0 && <LogoCarousel items={businesses} label="Businesses & NGOs" />}

      {projects.length > 0 && (
        <section className="py-20 px-4 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto">
            <div className="mb-12"><SectionHeading align="center" eyebrow="Organization" title="Our Projects" /></div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6 mb-12">
              {projects.slice(0, 6).map((project, index) => (
                <ProjectCard key={project.id} project={project} index={index} />
              ))}
            </div>
            <div className="text-center">
              <Button asChild size="lg" variant="outline" className="group rounded-full px-7">
                <Link to="/projects">
                  View All Projects
                  <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" aria-hidden />
                </Link>
              </Button>
            </div>
          </div>
        </section>
      )}

      {testimonials.length > 0 && (
        <section className="py-20 px-4 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto">
            <div className="mb-12"><SectionHeading align="center" eyebrow="Testimonials" title="What our community says" /></div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {testimonials.map((t, index) => (
                <Reveal key={t.id} delay={index * 0.08}>
                  <GlassCard hover className="p-7 h-full flex flex-col">
                    <Quote className="w-8 h-8 text-gold mb-4 flex-shrink-0" aria-hidden />
                    <p className="text-base text-text-secondary leading-relaxed flex-1 mb-5">"{t.content}"</p>
                    <div className="flex items-center justify-between gap-3 mt-auto pt-5 border-t border-surface-border">
                      <div className="flex items-center gap-3">
                        <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-brand-600 to-brand-900 font-semibold text-white">
                          {t.author_name.trim().charAt(0).toUpperCase()}
                        </span>
                        <div>
                          <p className="font-semibold text-sm">{t.author_name}</p>
                          {t.author_title && <p className="text-sm text-text-secondary mt-0.5">{t.author_title}</p>}
                        </div>
                      </div>
                      <StarRating value={t.rating} readOnly size="sm" />
                    </div>
                  </GlassCard>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      )}

      <ClosingCta />
    </div>
  );
}
