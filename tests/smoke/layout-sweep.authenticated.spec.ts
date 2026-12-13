import { mkdir, writeFile } from 'node:fs/promises';
import { test, expect, errors, type Page } from '@playwright/test';
import { attachConsoleGuard, assertNoErrors, stubSentry, login } from './helpers';
import { auditLayout, type LayoutFindings } from './layout-audit';
import {
  assertNoProductionRequests, getRoleCredentials, getStagingConfig, installStagingBackend,
} from './staging';

test.describe.configure({ mode: 'serial', retries: 0 });
const STAGING = getStagingConfig();
type Role = 'admin' | 'coach' | 'client';

// Derived from app.html #nav-* in the rehab sidebar (lines 445-536), filtered
// by role classes and js/dashboard.js CLIENT_SAFE_SECTIONS / ADMIN_ONLY_SECTIONS.
// Athletic-only nav (app.html 543-579) is intentionally outside this default-lane sweep.
const SECTIONS: Record<Role, string[]> = {
  admin: [
    'dashboard', 'new-session', 'programs', 'daily-routine', 'clients', 'appointments',
    'subscriptions', 'billing', 'coach-profile', 'exercise-library', 'progress',
    'workout-history', 'progression', 'services', 'case-studies', 'analytics',
    'rpm-approvals', 'community', 'notifications', 'coaches', 'admin-business', 'settings',
  ],
  coach: [
    'dashboard', 'new-session', 'programs', 'daily-routine', 'clients', 'appointments',
    'subscriptions', 'billing', 'coach-profile', 'exercise-library', 'progress',
    'workout-history', 'progression', 'services', 'case-studies', 'analytics',
    'rpm-approvals', 'community', 'notifications',
  ],
  client: [
    'dashboard', 'nutrition-plan', 'services', 'case-studies', 'my-graph',
    'client-train', 'client-progress', 'client-coach', 'community', 'client-settings',
  ],
};
const CREDENTIAL_KEYS: Record<Role, [string, string]> = {
  admin: ['AST9_E2E_ADMIN_EMAIL', 'AST9_E2E_ADMIN_PASSWORD'],
  coach: ['AST9_E2E_COACH_EMAIL', 'AST9_E2E_COACH_PASSWORD'],
  client: ['AST9_E2E_CLIENT_EMAIL', 'AST9_E2E_CLIENT_PASSWORD'],
};

async function prepare(page: Page) {
  test.skip(!STAGING, 'isolated staging Supabase project is not configured');
  const productionGuard = await installStagingBackend(page, STAGING!);
  const consoleGuard = attachConsoleGuard(page);
  await stubSentry(page);
  return { productionGuard, consoleGuard };
}

function credentials(emailKey: string, passwordKey: string, role: string) {
  test.skip(!STAGING, 'isolated staging Supabase project is not configured');
  return getRoleCredentials(emailKey, passwordKey, role, STAGING!);
}

async function expectRole(page: Page, role: Role) {
  await expect.poll(
    () => page.evaluate(() => (window as any).Auth?.getProfile?.()?.role || null),
    { timeout: 20_000, message: `expected authenticated staging role ${role}` }
  ).toBe(role);
  await expect(page.locator('body')).toHaveClass(new RegExp(`nc-${role}`));
}

async function expectActiveApp(page: Page, section = '#section-dashboard') {
  await expect(page.locator('#login-form-signin')).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('#screen-app')).toBeVisible();
  await expect(page.locator(section)).toBeVisible();
  await expect(page).toHaveURL(/app\.html/);
}

async function settle(page: Page) {
  try {
    await page.waitForLoadState('networkidle', { timeout: 1_500 });
  } catch (error) {
    // Realtime/background traffic must not prevent a bounded layout measurement.
    if (!(error instanceof errors.TimeoutError)) throw error;
  }
  await page.waitForTimeout(350); // app section-in lasts 300ms, including on static sections.
}

async function navigationIntegrity(page: Page, expectedId: string) {
  const state = await page.evaluate(expected => {
    const active = Array.from(document.querySelectorAll('.section.active'));
    const box = document.getElementById(expected)?.getBoundingClientRect();
    return {
      activeIds: active.map(element => element.id),
      exactlyOne: active.length === 1,
      expectedActive: active.length === 1 && active[0].id === expected,
      nonZeroBox: !!box && box.width > 0 && box.height > 0,
      onApp: /app\.html/.test(location.pathname),
    };
  }, expectedId);
  return { expectedId, ...state,
    ok: state.exactlyOne && state.expectedActive && state.nonZeroBox && state.onApp };
}

function sectionId(role: Role, section: string) {
  return `section-${role === 'client' && section === 'dashboard' ? 'client-dashboard' : section}`;
}

function errorCounts(messages: string[]) {
  return {
    console: messages.filter(message => message.startsWith('console.error:')).length,
    pageerror: messages.filter(message => message.startsWith('pageerror:')).length,
  };
}

type Navigation = Awaited<ReturnType<typeof navigationIntegrity>>;
interface SectionReport {
  section: string;
  navigation: Navigation;
  findings: LayoutFindings;
  errors: ReturnType<typeof errorCounts>;
}

function printSection(prefix: string, report: SectionReport) {
  const { findings: f, errors: e } = report;
  console.log(`${prefix} ${report.section}: hOverflow=${Number(f.horizontalOverflow)} covered=${f.covered.length}`
    + ` overlaps=${f.overlaps.length} collapsed=${f.collapsed.length} clipped=${f.textClipped.length}`
    + ` errors=${e.console + e.pageerror} nav=${report.navigation.ok ? 'ok' : 'failed'}`);
}

for (const role of ['admin', 'coach', 'client'] as const) {
  for (const viewport of [{ width: 375, height: 812 }, { width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    test.describe(`${role}@${viewport.width} layout sweep`, () => {
      test.use({ viewport, isMobile: viewport.width === 375, hasTouch: viewport.width === 375 });
      test('reports signed-in layout and navigation stability', async ({ page }) => {
        // Admin visits 22 screens, each scrolled end to end; a timeout would lose the whole report.
        test.setTimeout(420_000);
        const { productionGuard, consoleGuard } = await prepare(page);
        const account = credentials(...CREDENTIAL_KEYS[role], role);
        const prefix = `[${role}@${viewport.width}]`;
        const report = {
          role, viewport, sections: [] as SectionReport[], skipped: [] as string[],
          sequence: [] as { section: string; navigation: Navigation; errors: ReturnType<typeof errorCounts> }[],
          reloads: [] as { attempt: number; beforeActiveIds: string[]; activeIds: string[] }[],
          errors: { console: 0, pageerror: 0 }, productionRequests: 0, landingBounce: false,
        };
        let monitorNavigation = false;
        page.on('framenavigated', frame => {
          if (monitorNavigation && frame === page.mainFrame() && !/app\.html/.test(new URL(frame.url()).pathname)) {
            report.landingBounce = true;
          }
        });
        try {
          await login(page, account.email, account.password);
          await expectActiveApp(page, `#${sectionId(role, 'dashboard')}`);
          await expectRole(page, role);
          monitorNavigation = true;
          const available: string[] = [];
          for (const section of SECTIONS[role]) {
            // Closed mobile sidebars still contain valid nav items; absence means not attached.
            if (await page.locator(`#nav-${section}`).count() === 0) {
              report.skipped.push(`skipped:${section}`);
              console.log(`${prefix} skipped:${section}`);
              continue;
            }
            available.push(section);
            const errorStart = consoleGuard.errors.length;
            await page.evaluate(id => (window as any).Dashboard.showSection(id), section);
            await settle(page);
            const navigation = await navigationIntegrity(page, sectionId(role, section));
            const findings = await auditLayout(page);
            const entry = { section, navigation, findings, errors: errorCounts(consoleGuard.errors.slice(errorStart)) };
            report.sections.push(entry);
            printSection(prefix, entry);
            expect(navigation.onApp, 'section navigation must stay on app.html').toBe(true);
          }

          // Reload before returning to A (home), so reset-to-home differs from section restoration.
          for (const attempt of [1, 2]) {
            const beforeActiveIds = await page.locator('.section.active').evaluateAll(elements => elements.map(element => element.id));
            await page.reload();
            await expect(page).toHaveURL(/app\.html/);
            await expect(page.locator('#screen-app')).toBeVisible({ timeout: 20_000 });
            await expect(page.locator('#loading-overlay')).toBeHidden({ timeout: 20_000 });
            await settle(page);
            const activeIds = await page.locator('.section.active').evaluateAll(elements => elements.map(element => element.id));
            report.reloads.push({ attempt, beforeActiveIds, activeIds });
          }

          // Boundary cases: fewer than three available sections cannot form A, B, A, C, A.
          if (available.length >= 3) {
            const [a, b, c] = available;
            for (const section of [a, b, a, c, a]) {
              const errorStart = consoleGuard.errors.length;
              await page.evaluate(id => (window as any).Dashboard.showSection(id), section);
              await settle(page);
              const navigation = await navigationIntegrity(page, sectionId(role, section));
              report.sequence.push({ section, navigation, errors: errorCounts(consoleGuard.errors.slice(errorStart)) });
              expect(navigation.onApp, 'navigation sequence must stay on app.html').toBe(true);
            }
          } else {
            report.skipped.push('skipped:navigation-sequence');
          }
        } finally {
          // Raw console messages, exception messages, request URLs and account data never enter the report.
          report.errors = errorCounts(consoleGuard.errors);
          report.productionRequests = productionGuard.requests.length;
          await mkdir('test-results/layout-sweep', { recursive: true });
          await writeFile(`test-results/layout-sweep/${role}-${viewport.width}.json`, JSON.stringify(report, null, 2));
          const totals = report.sections.reduce((sum, { findings: f, navigation: n }) => ({
            hOverflow: sum.hOverflow + Number(f.horizontalOverflow), covered: sum.covered + f.covered.length,
            overlaps: sum.overlaps + f.overlaps.length, collapsed: sum.collapsed + f.collapsed.length,
            clipped: sum.clipped + f.textClipped.length, smallTargets: sum.smallTargets + f.smallTargets,
            navFailures: sum.navFailures + Number(!n.ok),
          }), { hOverflow: 0, covered: 0, overlaps: 0, collapsed: 0, clipped: 0, smallTargets: 0, navFailures: 0 });
          console.log(`${prefix} totals: ${JSON.stringify({ ...totals, sections: report.sections.length,
            skipped: report.skipped.length, sequenceFailures: report.sequence.filter(step => !step.navigation.ok).length,
            errors: report.errors })}`);
        }
        assertNoProductionRequests({ requests: productionGuard.requests.map(() => 'blocked production request') });
        assertNoErrors({ errors: Array.from({ length: report.errors.pageerror }, () => 'uncaught pageerror (details omitted)') });
        expect(report.landingBounce, 'authenticated navigation must never leave app.html').toBe(false);
      });
    });
  }
}
