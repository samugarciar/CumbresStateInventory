'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { login } from '@/app/actions/auth';
import { Home, Mail, Lock, ArrowRight, Loader2 } from 'lucide-react';

/**
 * A dónde ir después de entrar: al destino que traía la persona (`next`, que
 * pone middleware.ts al desviar a alguien sin sesión) o, si no hay, al que
 * diga la acción.
 *
 * Solo destinos de ESTE sitio. Con `startsWith('/')` bastaría «//otro.com»
 * para que el login mandara a otro dominio después de entrar (redirección
 * abierta): se resuelve contra el origen propio y se compara.
 */
function destinoTrasEntrar(porDefecto: string): string {
  const pedido = new URLSearchParams(window.location.search).get('next');
  if (!pedido) return porDefecto;
  try {
    const url = new URL(pedido, window.location.origin);
    if (url.origin !== window.location.origin) return porDefecto;
    if (url.pathname.startsWith('/login')) return porDefecto;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return porDefecto;
  }
}

export default function LoginPage() {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);

    startTransition(async () => {
      const result = await login(null, formData);
      if (result.success && result.redirect) {
        router.push(destinoTrasEntrar(result.redirect));
        router.refresh();
      } else {
        setError(result.error || 'Ocurrió un error inesperado.');
      }
    });
  };

  return (
    <div style={styles.container}>
      {/* Círculos de luz flotantes para estética premium */}
      <div style={{ ...styles.glowOrb, ...styles.orb1 }} />
      <div style={{ ...styles.glowOrb, ...styles.orb2 }} />

      <div className="glass-container animate-fade-in" style={styles.card}>
        <div style={styles.header}>
          <div style={styles.logoContainer}>
            <img src="/logo.png" alt="Cumbres Inmobiliaria" style={{ height: '48px', width: 'auto', maxWidth: '100%' }} />
          </div>
          <h1 style={styles.title}>Iniciar Sesión</h1>
          <p style={styles.subtitle}>Ingresa tus credenciales para acceder a la plataforma</p>
        </div>

        {error && (
          <div className="badge badge-danger" style={styles.errorBadge}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} style={styles.form}>
          <div className="form-group">
            <label className="form-label" htmlFor="email">
              Correo Electrónico
            </label>
            <div style={styles.inputWrapper}>
              <Mail size={18} style={styles.inputIcon} />
              <input
                id="email"
                name="email"
                type="email"
                required
                placeholder="ejemplo@cumbres.com"
                className="form-input"
                style={styles.inputWithIcon}
                disabled={isPending}
              />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="password">
              Contraseña
            </label>
            <div style={styles.inputWrapper}>
              <Lock size={18} style={styles.inputIcon} />
              <input
                id="password"
                name="password"
                type="password"
                required
                placeholder="••••••••"
                className="form-input"
                style={styles.inputWithIcon}
                disabled={isPending}
              />
            </div>
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={styles.submitBtn}
            disabled={isPending}
          >
            {isPending ? (
              <>
                <Loader2 size={18} className="animate-spin" style={styles.spinner} />
                Ingresando...
              </>
            ) : (
              <>
                Ingresar
                <ArrowRight size={18} />
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '1.5rem',
    position: 'relative',
    overflow: 'hidden',
  },
  glowOrb: {
    position: 'absolute',
    borderRadius: '50%',
    filter: 'blur(100px)',
    opacity: 0.15,
    zIndex: -1,
  },
  orb1: {
    width: '350px',
    height: '350px',
    background: 'var(--primary)',
    top: '10%',
    left: '15%',
  },
  orb2: {
    width: '400px',
    height: '400px',
    background: 'var(--secondary)',
    bottom: '10%',
    right: '15%',
  },
  card: {
    width: '100%',
    maxWidth: '460px',
    padding: '2.5rem',
    display: 'flex',
    flexDirection: 'column',
    gap: '1.75rem',
  },
  header: {
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '0.75rem',
  },
  logoContainer: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    marginBottom: '0.5rem',
  },
  logoText: {
    fontSize: '1.75rem',
    fontWeight: '800',
    letterSpacing: '-0.03em',
    background: 'linear-gradient(135deg, var(--text-primary) 40%, var(--primary) 100%)',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
  },
  title: {
    fontSize: '1.5rem',
    fontWeight: '700',
    /* Iba en blanco sobre la tarjeta blanca: 1,01:1, es decir invisible. */
    color: 'var(--text-primary)',
  },
  subtitle: {
    fontSize: '0.9rem',
    color: 'var(--text-secondary)',
    lineHeight: '1.4',
  },
  errorBadge: {
    padding: '0.75rem 1rem',
    fontSize: '0.85rem',
    borderRadius: 'var(--border-radius-sm)',
    display: 'block',
    textAlign: 'center',
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.5rem',
  },
  inputWrapper: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
  },
  inputIcon: {
    position: 'absolute',
    left: '1rem',
    color: 'var(--text-muted)',
    pointerEvents: 'none',
  },
  inputWithIcon: {
    paddingLeft: '2.75rem',
    width: '100%',
  },
  submitBtn: {
    marginTop: '1rem',
    width: '100%',
    padding: '0.85rem',
  },
  spinner: {
    animation: 'spin 1s linear infinite',
    marginRight: '0.5rem',
  },
};
