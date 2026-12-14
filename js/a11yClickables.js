(() => {
  const clickables = 'div[onclick], span[onclick], li[onclick]';
  const excluded = '[aria-hidden="true"], [disabled], .disabled';

  function enhance(element) {
    if (!(element instanceof HTMLElement) || !element.matches(clickables)) return;
    if (element.closest(excluded) || element.isContentEditable) return;
    if (!element.hasAttribute('role')) element.setAttribute('role', 'button');
    if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '0');
  }

  function scan(root) {
    enhance(root);
    root.querySelectorAll(clickables).forEach(enhance);
  }

  function start() {
    scan(document);
    new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.type === 'attributes') enhance(mutation.target);
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType === 1) scan(node);
        });
      });
    }).observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['onclick']
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || (event.key !== 'Enter' && event.key !== ' ')) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.matches(clickables)) return;
    if (target.closest(excluded) || target.isContentEditable) return;
    if (target.closest('input, textarea, select, button, a')) return;
    if (event.key === ' ') event.preventDefault();
    target.click();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
