import React, { useMemo, useState } from 'react';
import { Check, Eye, EyeOff, ShieldCheck, UserPlus } from 'lucide-react';
import {
  isSupabaseAuthActive,
  resendVerificationEmail,
  signupWithCredentials,
  supabaseConfigured,
  type UserProfile,
} from '../lib/supabase';

interface SignupProps {
  onSuccess: (user: UserProfile) => void;
  onNavigateLogin: () => void;
  onCancel: () => void;
}

interface PasswordRule {
  label: string;
  met: boolean;
}

export const Signup: React.FC<SignupProps> = ({
  onSuccess,
  onNavigateLogin,
  onCancel,
}) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const usingSupabaseAuth = supabaseConfigured || isSupabaseAuthActive();

  const rules: PasswordRule[] = useMemo(
    () => [
      { label: 'At least 10 characters', met: password.length >= 10 },
      { label: 'Uppercase & lowercase letters', met: /[a-z]/.test(password) && /[A-Z]/.test(password) },
      { label: 'At least one number', met: /\d/.test(password) },
      { label: 'At least one symbol', met: /[^A-Za-z0-9]/.test(password) },
    ],
    [password]
  );

  const allRulesMet = rules.every((r) => r.met);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setVerificationNotice(null);

    const cleanName = name.trim();
    const cleanEmail = email.trim();

    if (cleanName.length < 2) {
      setError('Enter your name (at least 2 characters).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    if (!allRulesMet) {
      setError('Password does not meet all security requirements.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await signupWithCredentials(cleanName, cleanEmail, password);
      if (result.requiresEmailVerification) {
        setVerificationNotice(
          'Account created. Check your inbox to verify your email address before signing in.'
        );
        return;
      }
      if (result.user) {
        onSuccess(result.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    const cleanEmail = email.trim();
    if (!cleanEmail || resending) return;
    setError(null);
    setResending(true);
    try {
      await resendVerificationEmail(cleanEmail);
      setVerificationNotice('Verification email resent. Please check your inbox and spam folder.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend verification email.');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="panel auth-card">
        <div className="auth-header">
          <div className="landing-eyebrow">
            Folio · {usingSupabaseAuth ? 'Supabase PKCE Auth' : 'Verified Account Registration'}
          </div>
          <h1 className="auth-title">Create your analyst account</h1>
          <p className="panel-sub" style={{ margin: 0 }}>
            New accounts start on Workbench Free with strict least-privilege defaults.
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate>
          <div className="form-field">
            <label className="form-label" htmlFor="signup-name">
              Full name
            </label>
            <input
              id="signup-name"
              type="text"
              className="text-control form-input"
              autoComplete="name"
              required
              maxLength={80}
              placeholder="Avery Chen"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="signup-email">
              Work email
            </label>
            <input
              id="signup-email"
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
            <label className="form-label" htmlFor="signup-password">
              Password
            </label>
            <div className="password-wrap">
              <input
                id="signup-password"
                type={showPassword ? 'text' : 'password'}
                className="text-control form-input"
                autoComplete="new-password"
                required
                maxLength={128}
                placeholder="Minimum 10 characters"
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

            <div className="pw-rules-grid">
              {rules.map((r) => (
                <div key={r.label} className={`pw-rule ${r.met ? 'met' : ''}`}>
                  <Check size={12} />
                  <span>{r.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="signup-confirm">
              Confirm password
            </label>
            <input
              id="signup-confirm"
              type={showPassword ? 'text' : 'password'}
              className="text-control form-input"
              autoComplete="new-password"
              required
              maxLength={128}
              placeholder="Re-enter password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>

          {error && (
            <div className="error-banner" role="alert" style={{ marginTop: 0, marginBottom: 14 }}>
              {error}
            </div>
          )}

          {verificationNotice && (
            <div className="success-banner" role="status" style={{ marginBottom: 14 }}>
              <div>{verificationNotice}</div>
              {usingSupabaseAuth && (
                <button
                  type="button"
                  className="inline-link-btn"
                  disabled={resending}
                  onClick={() => void handleResendVerification()}
                  style={{ marginTop: 6 }}
                >
                  {resending ? 'Sending verification email…' : 'Resend verification email'}
                </button>
              )}
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
            style={{ width: '100%', justifyContent: 'center', height: 38 }}
          >
            <UserPlus size={14} />
            {submitting ? 'Creating account…' : 'Create account'}
          </button>
        </form>

        <div className="auth-security-note">
          <ShieldCheck size={14} color="#1f6b4e" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            Passwords are salted and hashed with <span className="mono">scrypt</span> on the server.
            Roles and billing entitlements are verified exclusively server-side.
          </span>
        </div>

        <div className="auth-footer">
          <span className="panel-sub">
            Already have an account?{' '}
            <button type="button" className="inline-link-btn" onClick={onNavigateLogin}>
              Sign in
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
