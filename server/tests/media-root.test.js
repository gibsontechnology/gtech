import path from 'node:path';
import { describe, expect, it } from 'vitest';

process.env.SECRET_KEY ??= 'test-secret-key-that-is-at-least-thirty-two-characters';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test';

const { projectRoot, resolveMediaRoot } = await import('../src/services/storage.js');

describe('resolveMediaRoot', () => {
  it('keeps production uploads outside the app directory, which deploys replace', () => {
    const root = resolveMediaRoot({ configured: '', environment: 'production', home: '/home/u1' });
    expect(root).toBe(path.resolve('/home/u1', 'neurogibs-media', 'media'));
    expect(root.startsWith(projectRoot)).toBe(false);
  });

  it('uses the repository media folder in development', () => {
    expect(resolveMediaRoot({ configured: '', environment: 'development', home: '/home/u1' })).toBe(path.resolve(projectRoot, 'media'));
  });

  it('resolves a relative LOCAL_MEDIA_ROOT inside ~/neurogibs-media in production, so media=… survives deploys', () => {
    expect(resolveMediaRoot({ configured: 'media', environment: 'production', home: '/home/u1' })).toBe(path.resolve('/home/u1', 'neurogibs-media', 'media'));
  });

  it('resolves a relative LOCAL_MEDIA_ROOT from the repository outside production', () => {
    expect(resolveMediaRoot({ configured: 'uploads', environment: 'development' })).toBe(path.resolve(projectRoot, 'uploads'));
  });

  it('uses an absolute LOCAL_MEDIA_ROOT as given', () => {
    const absolute = path.resolve('/srv/media');
    expect(resolveMediaRoot({ configured: absolute, environment: 'production' })).toBe(absolute);
  });
});
