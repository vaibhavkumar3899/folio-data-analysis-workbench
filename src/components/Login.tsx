import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck } from 'lucide-react';
import {
  isSupabaseAuthActive,
  loginWithCredentials,
  requestPasswordReset,
  supabaseConfigured,
  updateAuthenticatedPassword,
  type UserProfile,
} from '../lib/supabase';

interface LoginProps {
  onSuccess: (user: UserProfile) => void;
  onNavigateSignup: () => void;
  onCancel: () => void;
  recoveryMode?: boolean;
  onRecoveryComplete?: () => void;
}

export const Login: React.FC<LoginProps> = ({
  onSuccess,
  onNavigateSignup,
  onCancel,
  recoveryMode = false,
  onRecoveryComplete,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [forgotMode, setForgotMode] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const usingSupabaseAuth = supabaseConfigured || isSupabaseAuthActive();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setNotice(null);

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

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setNotice(null);

    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      setError('Enter a valid email address.');
      return;
    }

    setSubmitting(true);
    try {
      await requestPasswordReset(trimmedEmail);
      setNotice('If an account exists for that email, a password reset link has been sent to your inbox.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoveryUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setNotice(null);

    if (
      newPassword.length < 10 ||
      !/[a-z]/.test(newPassword) ||
      !/[A-Z]/.test(newPassword) ||
      !/\d/.test(newPassword) ||
      !/[^A-Za-z0-9]/.test(newPassword)
    ) {
      setError('Password must be 10+ chars with uppercase, lowercase, number, and symbol.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await updateAuthenticatedPassword(newPassword);
      setNotice('Password updated. You can now continue with your workbench session.');
      setNewPassword('');
      setConfirmNewPassword('');
      onRecoveryComplete?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="panel auth-card">
        <div className="auth-header">
          <div className="landing-eyebrow">
            Folio · {usingSupabaseAuth ? 'Supabase PKCE Auth' : 'Verified Session Auth'}
          </div>
          <h1 className="auth-title">
            {recoveryMode
              ? 'Set a new password'
              : forgotMode
                ? 'Reset your password'
                : 'Sign in to your workbench'}
          </h1>
          <p className="panel-sub" style={{ margin: 0 }}>
            {recoveryMode
              ? 'Choose a strong password for your analyst account.'
              : forgotMode
                ? 'Enter your registered email to receive a Supabase recovery link.'
                : 'Access saved plan limits, PDF executive briefs, and governance controls.'}
          </p>
        </div>

        {recoveryMode ? (
          <form onSubmit={(e) => void handleRecoveryUpdate(e)} noValidate>
            <div className="form-field">
              <label className="form-label" htmlFor="recovery-password">
                New password
              </label>
              <input
                id="recovery-password"
                type="password"
                className="text-control form-input"
                autoComplete="new-password"
                required
                maxLength={128}
                placeholder="Minimum 10 characters with symbol"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="recovery-confirm">
                Confirm new password
              </label>
              <input
                id="recovery-confirm"
                type="password"
                className="text-control form-input"
                autoComplete="new-password"
                required
                maxLength={128}
                placeholder="Re-enter new password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
              />
            </div>

            {error && (
              <div className="error-banner" role="alert" style={{ marginTop: 0, marginBottom: 14 }}>
                {error}
              </div>
            )}

            {notice && (
              <div className="success-banner" role="status" style={{ marginBottom: 14 }}>
                {notice}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting}
              style={{ width: '100%', justifyContent: 'center', height: 38 }}
            >
              <KeyRound size={14} />
              {submitting ? 'Updating password…' : 'Update password'}
            </button>
          </form>
        ) : forgotMode ? (
          <form onSubmit={(e) => void handleForgotSubmit(e)} noValidate>
            <div className="form-field">
              <label className="form-label" htmlFor="reset-email">
                Work email
              </label>
              <input
                id="reset-email"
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

            {error && (
              <div className="error-banner" role="alert" style={{ marginTop: 0, marginBottom: 14 }}>
                {error}
              </div>
            )}

            {notice && (
              <div className="success-banner" role="status" style={{ marginBottom: 14 }}>
                {notice}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting}
              style={{ width: '100%', justifyContent: 'center', height: 38 }}
            >
              <Mail size={14} />
              {submitting ? 'Sending reset link…' : 'Send password reset link'}
            </button>

            <div style={{ marginTop: 10, textAlign: 'right' }}>
              <button
                type="button"
                className="inline-link-btn"
                onClick={() => {
                  setForgotMode(false);
                  setError(null);
                  setNotice(null);
                }}
              >
                Back to sign in
              </button>
            </div>
          </form>
        ) : (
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
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label className="form-label" htmlFor="login-password">
                  Password
                </label>
                {usingSupabaseAuth && (
                  <button
                    type="button"
                    className="inline-link-btn"
                    style={{ fontSize: 12 }}
                    onClick={() => {
                      setForgotMode(true);
                      setError(null);
                      setNotice(null);
                    }}
                  >
                    Forgot password?
                  </button>
                )}
              </div>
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
        )}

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
