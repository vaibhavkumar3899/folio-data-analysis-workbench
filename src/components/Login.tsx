import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { loginWithCredentials, supabaseConfigured, type UserProfile } from '../lib/supabase';

interface LoginProps {
  onSuccess: (user: UserProfile) => void;
  onNavigateSignup: () => void;
  onCancel: () => void;
}

export const Login: React.FC<LoginProps> = ({
  onSuccess,
  onNavigateSignup,
  onCancel,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('Enter both your email address and password.');
      return;
    }

    setSubmitting(true);
    try {
      const { user } = await loginWithCredentials(trimmedEmail, password);
      onSuccess(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="panel auth-card">
        <div className="auth-header">
          <div className="landing-eyebrow">
            Folio · {supabaseConfigured ? 'Supabase PKCE Auth' : 'Verified Session Auth'}
          </div>
          <h1 className="auth-title">Sign in to your workbench</h1>
          <p className="panel-sub" style={{ margin: 0 }}>
            Access saved plan limits, PDF executive briefs, and governance controls.
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate>
          <div className="form-field">
            <label className="form-label" htmlFor="login-email">
              Work email
            </label>
            <input
              id="login-email"
              type="email"
              className="text-control form-input"
              autoComplete="email"
              required
              maxLength={254}
              placeholder="analyst@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="login-password">
              Password
            </label>
            <div className="password-wrap">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                className="text-control form-input"
                autoComplete="current-password"
                required
                maxLength={128}
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={{ paddingRight: 38 }}
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          {error && (
            <div className="error-banner" role="alert" style={{ marginTop: 0, marginBottom: 14 }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
            style={{ width: '100%', justifyContent: 'center', height: 38 }}
          >
            <Lock size={14} />
            {submitting ? 'Verifying credentials…' : 'Sign in'}
          </button>
        </form>

        <div className="auth-security-note">
          <ShieldCheck size={14} color="#1f6b4e" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            Protected by rate limiting, CSRF double-submit tokens, and{' '}
            <span className="mono">HttpOnly</span> <span className="mono">SameSite=Strict</span>{' '}
            sessions. Your uploaded spreadsheets remain strictly local in your browser.
          </span>
        </div>

        <div className="auth-footer">
          <span className="panel-sub">
            New to Folio?{' '}
            <button type="button" className="inline-link-btn" onClick={onNavigateSignup}>
              Create an account
            </button>
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
            Back to workbench
          </button>
        </div>
      </div>
    </div>
  );
};
