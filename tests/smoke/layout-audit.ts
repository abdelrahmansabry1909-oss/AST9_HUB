import type { Page } from '@playwright/test';

interface ElementIdentity {
  tag: string;
  id: string;
  classes: string[];
  path: string;
}

export interface LayoutFindings {
  viewport: { width: number; height: number };
  documentScrollWidth: number;
  horizontalOverflow: boolean;
  hOverflow: ElementIdentity[];
  covered: { element: ElementIdentity; covering: ElementIdentity | null; scrollY: number }[];
  overlaps: { first: ElementIdentity; second: ElementIdentity; scrollY: number }[];
  collapsed: ElementIdentity[];
  textClipped: ElementIdentity[];
  smallTargets: number;
}

export async function auditLayout(page: Page): Promise<LayoutFindings> {
  // Browser helpers must live in this closure for Playwright serialization.
  // Revisit the function-size exception if the detector gains another execution context.
  return page.evaluate(async () => {
    const width = document.documentElement.clientWidth;
    const height = innerHeight;
    const originalScroll = { left: scrollX, top: scrollY };
    const all = Array.from(document.querySelectorAll('body *'));
    const identity = (element: Element): ElementIdentity => {
      const path: string[] = [];
      for (let node: Element | null = element; node && path.length < 4; node = node.parentElement) {
        const siblings = node.parentElement ? Array.from(node.parentElement.children) : [node];
        path.unshift(`${node.tagName.toLowerCase()}:nth-child(${siblings.indexOf(node) + 1})`);
      }
      // This is the only serialization boundary for DOM identities. Never add content/attributes here.
      return {
        tag: element.tagName.toLowerCase(), id: element.id,
        classes: Array.from(element.classList).slice(0, 2), path: path.join(' > '),
      };
    };
    const hiddenByAncestor = (element: Element) => {
      for (let node: Element | null = element; node; node = node.parentElement) {
        if (getComputedStyle(node).display === 'none') return true;
      }
      return false;
    };
    const visible = (element: Element) => {
      const box = element.getBoundingClientRect();
      for (let node: Element | null = element; node; node = node.parentElement) {
        if (Number(getComputedStyle(node).opacity) <= 0.05) return false;
      }
      return box.width > 1 && box.height > 1 && !hiddenByAncestor(element)
        && !['hidden', 'collapse'].includes(getComputedStyle(element).visibility);
    };
    const clippedByAncestor = (element: Element) => {
      // Body overflow propagates to the viewport; it is not an inner clipping container.
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const box = parent.getBoundingClientRect();
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowX)
          && box.left >= -1 && box.right <= width + 1) return true;
      }
      return false;
    };
    const fixed = (element: Element) => {
      for (let node: Element | null = element; node; node = node.parentElement) {
        if (getComputedStyle(node).position === 'fixed') return true;
      }
      return false;
    };
    const findings: LayoutFindings = {
      viewport: { width, height }, documentScrollWidth: document.documentElement.scrollWidth,
      horizontalOverflow: false, hOverflow: [], covered: [], overlaps: [], collapsed: [],
      textClipped: [], smallTargets: 0,
    };
    const overflowElements = new Set<Element>();
    const smallElements = new Set<Element>();
    const coveredElements = new Set<Element>();
    const overlapPairs = new Map<Element, Set<Element>>();
    const interactive = all.filter(element => element.matches('a[href], button, input, select, textarea, [role=button]'));

    const inspectContainers = () => {
      for (const element of all) {
        if (!element.matches('main, section, header, footer, nav, form, article, aside')) continue;
        if (hiddenByAncestor(element) || getComputedStyle(element).display === 'contents') continue;
        // Hidden pre-login shells and hidden modal descendants must not become layout findings.
        const shell = element.closest('#screen-app');
        if (shell && !visible(shell)) continue;
        const box = element.getBoundingClientRect();
        if (element.children.length && (element.textContent || '').trim().length > 20
          && (box.height < 2 || box.width < 2)) findings.collapsed.push(identity(element));
      }
    };
    const inspectText = () => {
      for (const element of all) {
        if (element.children.length || !visible(element) || !(element.textContent || '').trim()) continue;
        const style = getComputedStyle(element);
        if (/(hidden|clip)/.test(style.overflowX) && style.textOverflow !== 'ellipsis'
          && element.scrollWidth > element.clientWidth + 2) findings.textClipped.push(identity(element));
      }
    };
    const inspectOverflow = () => {
      const scrollWidth = document.documentElement.scrollWidth;
      findings.documentScrollWidth = Math.max(findings.documentScrollWidth, scrollWidth);
      if (scrollWidth <= width + 1) return;
      findings.horizontalOverflow = true;
      for (const element of all) {
        if (!visible(element) || fixed(element) || clippedByAncestor(element)) continue;
        const box = element.getBoundingClientRect();
        if (box.right > width + 1 || box.left < -1) overflowElements.add(element);
      }
    };
    const headersNow = () => all.filter(element => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return ['fixed', 'sticky'].includes(style.position) && visible(element)
        && box.top <= 1 && box.height < 140 && box.width > innerWidth * 0.5;
    });
    const inspectCovered = (elements: Element[], headerBottom: number) => {
      for (const element of elements) {
        const box = element.getBoundingClientRect();
        if (box.top < headerBottom + 2 || box.bottom > height || box.left < 0 || box.right > width) continue;
        const covering = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        if (covering && (element.contains(covering) || covering.contains(element))) continue;
        if (coveredElements.has(element)) continue;
        coveredElements.add(element);
        findings.covered.push({ element: identity(element), covering: covering ? identity(covering) : null, scrollY });
      }
    };
    // Rects are measured once per scroll stop by the caller: this runs for every pair of
    // controls, so measuring inside it made large screens (hundreds of controls) time out.
    const inspectPair = (first: Element, a: DOMRect, second: Element, b: DOMRect) => {
      const intersectionWidth = Math.min(a.right, b.right, width) - Math.max(a.left, b.left, 0);
      const intersectionHeight = Math.min(a.bottom, b.bottom, height) - Math.max(a.top, b.top, 0);
      const smallerArea = Math.min(a.width * a.height, b.width * b.height);
      if (intersectionWidth <= 0 || intersectionHeight <= 0 || intersectionWidth * intersectionHeight <= smallerArea * 0.2) return;
      if (first.contains(second) || second.contains(first) || overlapPairs.get(first)?.has(second)) return;
      if (!overlapPairs.has(first)) overlapPairs.set(first, new Set());
      overlapPairs.get(first)!.add(second);
      findings.overlaps.push({ first: identity(first), second: identity(second), scrollY });
    };
    const inspectInteractive = () => {
      const elements = interactive.filter(visible);
      for (const element of elements) {
        const box = element.getBoundingClientRect();
        if (Math.min(box.width, box.height) < 24) smallElements.add(element);
      }
      const headers = headersNow();
      const headerBottom = Math.max(0, ...headers.map(element => element.getBoundingClientRect().bottom));
      inspectCovered(elements, headerBottom);
      const withoutHeaders = elements.filter(element => !headers.some(header => header.contains(element)));
      const rects = withoutHeaders.map(element => element.getBoundingClientRect());
      for (let i = 0; i < withoutHeaders.length; i++) {
        for (let j = i + 1; j < withoutHeaders.length; j++) {
          inspectPair(withoutHeaders[i], rects[i], withoutHeaders[j], rects[j]);
        }
      }
    };

    try {
      inspectContainers();
      inspectText();
      // Boundary cases: a short page gets one stop; long pages include the exact final stop.
      const bottom = Math.max(0, document.documentElement.scrollHeight - height);
      const step = Math.max(1, Math.round(height * 0.7));
      for (let top = 0; ; top = Math.min(top + step, bottom)) {
        window.scrollTo({ left: 0, top, behavior: 'instant' });
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        inspectOverflow();
        inspectInteractive();
        if (top === bottom) break;
      }
      findings.hOverflow = Array.from(overflowElements, identity);
      findings.smallTargets = smallElements.size;
      return findings;
    } finally {
      window.scrollTo({ ...originalScroll, behavior: 'instant' });
    }
  });
}
