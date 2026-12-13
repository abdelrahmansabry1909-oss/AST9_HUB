import { test, expect } from '@playwright/test';
import { attachConsoleGuard, assertNoErrors, stubSentry } from './helpers';
import { auditLayout } from './layout-audit';

test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true,
  trace: 'off', screenshot: 'off', video: 'off' });

test('layout audit ignores hidden forms and detects injected layout defects', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await stubSentry(page);
  await page.goto('');
  const clean = await auditLayout(page);
  expect(clean.horizontalOverflow).toBe(false);
  expect(clean.hOverflow).toEqual([]);
  expect(clean.collapsed).toEqual([]);

  await page.evaluate(() => {
    const wide = document.createElement('div');
    wide.id = 'audit-wide';
    wide.style.cssText = 'position:absolute;left:0;top:200px;width:600px;height:40px';
    document.body.append(wide);
  });
  const overflow = await auditLayout(page);
  expect(overflow.horizontalOverflow).toBe(true);
  expect(overflow.hOverflow.some(element => element.id === 'audit-wide')).toBe(true);

  await page.evaluate(() => {
    document.getElementById('audit-wide')!.remove();
    const cover = document.createElement('div');
    cover.id = 'audit-cover';
    cover.style.cssText = 'position:fixed;inset:0;background:transparent;z-index:2147483647';
    document.body.append(cover);
  });
  const covered = await auditLayout(page);
  expect(covered.covered.some(finding => finding.covering?.id === 'audit-cover')).toBe(true);

  await page.evaluate(() => {
    document.getElementById('audit-cover')!.remove();
    for (const [id, left] of [['audit-first', 30], ['audit-second', 50]] as const) {
      const button = document.createElement('button');
      button.id = id;
      button.textContent = 'Synthetic control';
      button.style.cssText = `position:absolute;top:250px;left:${left}px;width:120px;height:50px;z-index:2147483646`;
      document.body.append(button);
    }
    const collapsed = document.createElement('section');
    collapsed.id = 'audit-collapsed';
    collapsed.style.cssText = 'height:0;overflow:hidden;padding:0;border:0';
    const child = document.createElement('p');
    child.textContent = 'Synthetic container with enough content to detect collapse.';
    collapsed.append(child);
    document.body.append(collapsed);
  });
  const defects = await auditLayout(page);
  expect(defects.overlaps.some(pair => pair.first.id === 'audit-first' && pair.second.id === 'audit-second')).toBe(true);
  expect(defects.collapsed.some(element => element.id === 'audit-collapsed')).toBe(true);
  assertNoErrors(guard);
});
