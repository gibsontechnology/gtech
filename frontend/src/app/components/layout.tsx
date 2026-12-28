import { Outlet, useLocation } from 'react-router';
import { MotionConfig, motion } from 'motion/react';
import { Navbar } from './navbar';
import { Footer } from './footer';
import { Chatbot } from './chatbot';

export function Layout() {
  const { pathname } = useLocation();
  // Fade only between top-level sections (/courses → /store), never within one, so pages such as
  // the course player keep their state when their own sub-route changes.
  const section = pathname.split('/')[1] ?? '';

  return (
    // reducedMotion="user": motion animations skip movement when the visitor asks for less motion.
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen flex flex-col">
        {/* Ambient backdrop shared by every page */}
        <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
          <div className="aurora aurora-a -top-48 -left-40 h-[36rem] w-[36rem] bg-brand-tint-100 opacity-70" />
          <div className="aurora aurora-b top-1/3 -right-48 h-[32rem] w-[32rem] bg-[#F6E7C8] opacity-50" />
          <div className="absolute inset-0 bg-grid" />
        </div>

        <Navbar />
        {/* Opacity-only fade: a transform here would break position:fixed elements inside pages. */}
        <motion.main
          key={section}
          className="flex-1"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
        >
          <Outlet />
        </motion.main>
        <Footer />
        <Chatbot />
      </div>
    </MotionConfig>
  );
}
