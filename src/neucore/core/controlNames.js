// src/neucore/core/controlNames.js
// Gives every assessment control a real accessible name. The Objective form shows a name through layout alone
// (a row label on the left, "Left" / "Right" as column headers, a section heading above), which a screen reader
// cannot follow: 46 inputs fell back to their placeholder ("e.g. 22") and the 11 selects had no name at all.
// This builds the name from the same words the sighted user reads, so it never drifts from the screen.

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu;

const squash = (s) => String(s == null ? '' : s).replace(EMOJI, '').replace(/\s+/g, ' ').trim();

// "Hip — Enter degrees…", "Shoulder (degrees)", "Load Tolerance Tests — 0=Pain…" → the first part only.
export function sectionName(headingText) {
  return squash(headingText).split(/\s+—\s+|\s*\(/)[0].trim();
}

// "Left (°)", "Right (0–3)" → "Left", "Right".
export function columnName(headerText) {
  return squash(headerText).replace(/\s*\(.*?\)\s*/g, ' ').trim();
}

// "IR" + "Left" in "Hip" → "Hip IR Left". Empty parts are skipped.
export function controlName({ section, row, column, extra } = {}) {
  return [section, row, column, extra].map(squash).filter(Boolean).join(' ');
}

// Names the controls of one Left/Right grid. `grid.children` is the flat list of cells: a header row first
// (a blank corner, then "Left", "Right", optional norm/notes), then rows of the same width (label, controls, hint).
// Works on any object with `children`, each cell having `tagName`, `textContent`, `setAttribute`, `getAttribute`.
export function nameGridControls(grid, section) {
  const cells = Array.from(grid.children);
  const isControl = (c) => /^(INPUT|SELECT|TEXTAREA)$/i.test(c.tagName);
  const firstControl = cells.findIndex(isControl);
  if (firstControl < 1) return 0;
  const rowLen = firstControl - 1;                      // the header row is the cells before the first row's label
  if (rowLen < 2) return 0;
  const headers = cells.slice(0, rowLen).map((c) => columnName(c.textContent));
  let named = 0;
  cells.forEach((cell, i) => {
    if (!isControl(cell) || i < rowLen) return;
    if (cell.getAttribute && cell.getAttribute('aria-label')) return;
    const col = i % rowLen;
    const label = cells[i - col];
    const isNotes = /notes?$/i.test(String(cell.id || '')) || /notes?$/i.test(headers[col] || '');
    // A control marked ns-both covers both sides in one answer (the overhead squat), so it has no Left or Right.
    const bothSides = /\bns-both\b/.test(String(cell.className || ''));
    const name = controlName({
      section,
      row: label ? label.textContent : '',
      column: isNotes ? 'notes' : (bothSides ? '' : headers[col]),
    });
    if (name) { cell.setAttribute('aria-label', name); named += 1; }
  });
  return named;
}

// Names the single controls that have a visible <label> without a `for`: links the pair, so clicking the
// label focuses the control and the control is announced by that text.
export function linkLabels(root) {
  let linked = 0;
  root.querySelectorAll('.form-group').forEach((group) => {
    const label = group.querySelector('label.form-label');
    const control = group.querySelector('input[id], select[id], textarea[id]');
    if (label && control && !label.getAttribute('for')) { label.setAttribute('for', control.id); linked += 1; }
  });
  return linked;
}

export function nameObjectiveControls(root = document) {
  const tab = root.getElementById ? root.getElementById('tab-objective') : root.querySelector('#tab-objective');
  if (!tab) return { grid: 0, linked: 0 };
  let grid = 0;
  tab.querySelectorAll('.ns-lr').forEach((g) => {
    const card = g.closest('.card');
    const heading = card && card.querySelector('.assess-section-head');
    grid += nameGridControls(g, sectionName(heading ? heading.textContent : ''));
  });
  return { grid, linked: linkLabels(tab) };
}
