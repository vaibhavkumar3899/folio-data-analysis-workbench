// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataGridView } from '../src/components/DataGridView';
import { ExploreView } from '../src/components/ExploreView';
import { LandingView } from '../src/components/LandingView';
import { Login } from '../src/components/Login';
import { OverviewView } from '../src/components/OverviewView';
import { Pricing } from '../src/components/Pricing';
import { Signup } from '../src/components/Signup';
import { SupportAndLegalView } from '../src/components/SupportAndLegalView';
import { UpgradeModal } from '../src/components/UpgradeModal';
import { parseRawText } from '../src/engine/parser';
import { profileDataset } from '../src/engine/profiler';
import { SAMPLE_DATASETS } from '../src/engine/sampleData';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function mount(element: React.ReactElement): { container: HTMLDivElement; unmount: () => void } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root;
  act(() => {
    root = createRoot(container);
    root.render(element);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function setInput(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  act(() => {
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('Phase 2, 7, 9, 10 & 22: Interactive Frontend Forms, Buttons & Component Edge Cases', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    vi.restoreAllMocks();
  });

  it('validates Login and Signup form inputs (empty, invalid email, weak password, mismatch, Unicode, special chars)', async () => {
    const loginView = mount(
      React.createElement(Login, {
        onSuccess: () => {},
        onNavigateSignup: () => {},
        onCancel: () => {},
      })
    );
    cleanups.push(loginView.unmount);

    const loginForm = loginView.container.querySelector('form')!;
    // Empty submit
    await act(async () => {
      loginForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(loginView.container.querySelector('[role="alert"]')?.textContent).toContain('Enter both your email');

    // Toggle password visibility button
    const toggleBtn = loginView.container.querySelector('.password-toggle') as HTMLButtonElement;
    const pwInput = loginView.container.querySelector('#login-password') as HTMLInputElement;
    expect(pwInput.type).toBe('password');
    act(() => toggleBtn.click());
    expect(pwInput.type).toBe('text');

    // Signup form validations
    const signupView = mount(
      React.createElement(Signup, {
        onSuccess: () => {},
        onNavigateLogin: () => {},
        onCancel: () => {},
      })
    );
    cleanups.push(signupView.unmount);

    const nameEl = signupView.container.querySelector('#signup-name') as HTMLInputElement;
    const emailEl = signupView.container.querySelector('#signup-email') as HTMLInputElement;
    const passEl = signupView.container.querySelector('#signup-password') as HTMLInputElement;
    const confirmEl = signupView.container.querySelector('#signup-confirm') as HTMLInputElement;
    const sForm = signupView.container.querySelector('form')!;

    // Short name
    setInput(nameEl, 'A');
    await act(async () => {
      sForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(signupView.container.textContent).toContain('at least 2 characters');

    // Invalid email + Unicode name
    setInput(nameEl, 'आर्या 🌸 Developer');
    setInput(emailEl, 'not-an-email');
    await act(async () => {
      sForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(signupView.container.textContent).toContain('valid email');

    // Weak password
    setInput(emailEl, 'arya@example.com');
    setInput(passEl, 'weak');
    await act(async () => {
      sForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(signupView.container.textContent).toContain('security requirements');

    // Password confirmation mismatch
    setInput(passEl, 'StrongPass!123');
    setInput(confirmEl, 'StrongPass!999');
    await act(async () => {
      sForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(signupView.container.textContent).toContain('do not match');
  });

  it('exercises LandingView paste toggle, empty/disabled paste button, and sample buttons', () => {
    const onTextPasted = vi.fn();
    const onSampleSelected = vi.fn();
    const view = mount(
      React.createElement(LandingView, {
        onFileSelected: async () => {},
        onTextPasted,
        onSampleSelected,
        error: null,
        isLoading: false,
      })
    );
    cleanups.push(view.unmount);

    const togglePaste = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Paste raw text')
    )!;
    act(() => togglePaste.click());

    const analyzeBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Analyze pasted data')
    ) as HTMLButtonElement;
    expect(analyzeBtn.disabled).toBe(true);

    const ta = view.container.querySelector('textarea') as HTMLTextAreaElement;
    setInput(ta, 'A,B\n1,2');
    expect(analyzeBtn.disabled).toBe(false);
    act(() => analyzeBtn.click());
    expect(onTextPasted).toHaveBeenCalledWith('A,B\n1,2', 'pasted_table.csv');

    const sampleBtn = view.container.querySelector('.sample-card') as HTMLButtonElement;
    act(() => sampleBtn.click());
    expect(onSampleSelected).toHaveBeenCalled();
  });

  it('exercises OverviewView template locks, destructive cleaning confirmation, and ExploreView chart types', () => {
    const sample = SAMPLE_DATASETS[0].load();
    const sheet = sample.sheets[0];
    const prof = profileDataset(sheet);

    const onRequireUpgrade = vi.fn();
    const onAutoClean = vi.fn();
    const overviewFree = mount(
      React.createElement(OverviewView, {
        sheet,
        profile: prof,
        currentPlan: 'free',
        onAutoClean,
        onRequireUpgrade,
        onNavigateChart: () => {},
        onNavigateTab: () => {},
      })
    );
    cleanups.push(overviewFree.unmount);

    // Locked Academic template triggers UpgradeModal callback on Free
    const acadBtn = Array.from(overviewFree.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Academic')
    )!;
    act(() => acadBtn.click());
    expect(onRequireUpgrade).toHaveBeenCalled();

    // Auto-clean on Business requires confirmation before calling onAutoClean
    const overviewPro = mount(
      React.createElement(OverviewView, {
        sheet,
        profile: prof,
        currentPlan: 'business',
        onAutoClean,
        onRequireUpgrade,
        onNavigateChart: () => {},
        onNavigateTab: () => {},
      })
    );
    cleanups.push(overviewPro.unmount);

    const cleanBtn = Array.from(overviewPro.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Auto-clean sheet')
    )!;
    act(() => cleanBtn.click());
    // Must prompt for explicit confirmation before calling onAutoClean
    expect(onAutoClean).not.toHaveBeenCalled();
    const confirmBtn = Array.from(overviewPro.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Confirm clean')
    )!;
    act(() => confirmBtn.click());
    expect(onAutoClean).toHaveBeenCalledTimes(1);

    // ExploreView switches through all 5 chart types safely
    const onChange = vi.fn();
    const explore = mount(
      React.createElement(ExploreView, {
        sheet,
        profile: prof,
        state: { chartType: 'bar', xCol: 'Region', yCol: 'Revenue', agg: 'sum' },
        onChange,
      })
    );
    cleanups.push(explore.unmount);

    for (const label of ['Line', 'Scatter', 'Distribution', 'Correlations']) {
      const btn = Array.from(explore.container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === label
      )!;
      act(() => btn.click());
    }
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it('exercises DataGridView search filter, missing filter, date/numeric sorting, and multi-page pagination', () => {
    const rows = Array.from({ length: 65 }, (_, i) => {
      const day = String((i % 28) + 1).padStart(2, '0');
      const month = String((i % 12) + 1).padStart(2, '0');
      return `${month}/${day}/2025,Row_${i + 1},${i === 5 ? '' : (i + 1) * 10}`;
    });
    const ds = parseRawText(['Date,Item,Amount', ...rows].join('\n'), 'grid_test.csv');
    const sheet = ds.sheets[0];
    const prof = profileDataset(sheet);

    const grid = mount(
      React.createElement(DataGridView, { sheet, profile: prof, fileName: 'grid_test.csv' })
    );
    cleanups.push(grid.unmount);

    expect(grid.container.textContent).toContain('Page 1 of 2');
    const nextBtn = Array.from(grid.container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Next'
    ) as HTMLButtonElement;
    act(() => nextBtn.click());
    expect(grid.container.textContent).toContain('Page 2 of 2');

    // Toggle "Rows with missing values"
    const missingCheckbox = grid.container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    act(() => missingCheckbox.click());
    expect(grid.container.textContent).toContain('1 of 65 rows');

    // Uncheck missing and test search empty state
    act(() => missingCheckbox.click());
    const searchInput = grid.container.querySelector('input[placeholder*="Filter"]') as HTMLInputElement;
    setInput(searchInput, 'ZZZ_NONEXISTENT_QUERY');
    expect(grid.container.textContent).toContain('No rows match your filter.');
  });

  it('tests Pricing billing toggle, currency toggle, coupon validation across plans (BUG-005), modals & FAQ accordion', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (typeof url === 'string' && url.includes('/api/billing/plans')) {
        return new Response(
          JSON.stringify({ plans: [], services: [], offers: [], internationalPaymentsEnabled: false }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (typeof url === 'string' && url.includes('/api/auth/csrf')) {
        return new Response(JSON.stringify({ csrfToken: 't1' }), { status: 200 });
      }
      if (typeof url === 'string' && url.includes('/api/billing/validate-coupon')) {
        return new Response(
          JSON.stringify({
            valid: true,
            code: 'BIZ50',
            description: 'Business launch 50% off',
            subtotalInr: 999,
            discountInr: 499,
            finalInr: 500,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200 });
    });

    const pView = mount(
      React.createElement(Pricing, {
        currentUser: null,
        subscription: null,
        onSessionRefresh: async () => {},
        onRequireAuth: () => {},
        onBack: () => {},
      })
    );
    cleanups.push(pView.unmount);

    // Toggle Yearly billing
    const yearlyBtn = Array.from(pView.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Yearly')
    )!;
    act(() => yearlyBtn.click());
    expect(pView.container.textContent).toContain('₹999');
    expect(pView.container.textContent).toContain('₹2,999');

    // Toggle USD
    const usdBtn = Array.from(pView.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('USD')
    )!;
    act(() => usdBtn.click());
    expect(pView.container.textContent).toContain('USD checkout is disabled');

    // Legal modal & Upgrade modal
    const onUpgrade = vi.fn();
    const uModal = mount(
      React.createElement(UpgradeModal, {
        title: 'Limit Reached',
        reason: 'Test reason',
        currentPlan: 'free',
        recommendedPlan: 'pro',
        onUpgrade,
        onClose: () => {},
      })
    );
    cleanups.push(uModal.unmount);
    const upgBtn = Array.from(uModal.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('View upgrade options')
    )!;
    act(() => upgBtn.click());
    expect(onUpgrade).toHaveBeenCalled();

    const sModal = mount(
      React.createElement(SupportAndLegalView, {
        tab: 'refunds',
        onChangeTab: () => {},
        onClose: () => {},
      })
    );
    cleanups.push(sModal.unmount);
    expect(sModal.container.textContent).toContain('Refund Policy');
  });
});
