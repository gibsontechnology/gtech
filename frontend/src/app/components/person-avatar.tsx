import { useEffect, useState } from 'react';

const initials = (name: string) =>
  name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';

/** A round photo that falls back to the person's initials if there is no photo or it fails to load. */
export function PersonAvatar({ name, src, className, textClassName }: { name: string; src: string | null | undefined; className: string; textClassName: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (src && !failed) {
    return <img src={src} alt={name} onError={() => setFailed(true)} className={`${className} object-cover`} />;
  }
  return (
    <div role="img" aria-label={name} className={`${className} flex items-center justify-center bg-gradient-to-br from-brand-tint-100 to-white`}>
      <span className={`font-bold text-primary ${textClassName}`} aria-hidden>{initials(name)}</span>
    </div>
  );
}
