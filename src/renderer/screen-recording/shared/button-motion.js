// Button motion for the screen-recording windows, matching the studio's buttons: every button presses in,
// and text buttons swap their label on hover or keyboard focus (styles in button-motion.css, layout in
// lib/swap-label.ts). Labels are set by `data-i18n`, by code, or written in the markup, so one observer
// wraps each text button's label in whichever way it arrives and wraps it again when the text changes.
// Choice buttons (radios, tabs, toggles, options, menu rows) and icon-only buttons keep their text as is.

import { swapLabelLayout } from '../../lib/swap-label';
import './button-motion.css';

const SKIPPED = '[role="radio"], [role="tab"], [role="switch"], [role="option"], [role="menuitem"], [role="checkbox"], [aria-pressed], [aria-checked]';

/** @param {string} text */
function render(element, text) {
  // The same text keeps its boxes, so a state update never restarts a running swap.
  if (element.dataset.swapText === text && element.childElementCount > 0) return;
  element.dataset.swapText = text;
  element.classList.add('swap-label');
  const spoken = document.createElement('span');
  spoken.className = 'visually-hidden';
  spoken.textContent = text;
  const motion = document.createElement('span');
  motion.setAttribute('aria-hidden', 'true');
  const layout = swapLabelLayout(text);
  layout.words.forEach((word, wordIndex) => {
    if (wordIndex > 0) motion.append(' ');
    const wordBox = document.createElement('span');
    wordBox.className = 'swap-word';
    // Each word keeps its own direction, so a Latin word inside a right-to-left label keeps its letter order.
    wordBox.dir = 'auto';
    word.pieces.forEach((piece, index) => {
      const box = document.createElement('span');
      box.className = 'swap-piece';
      box.style.setProperty('--swap-delay', `${(word.start + index) * layout.stepMs}ms`);
      const current = document.createElement('span');
      current.textContent = piece;
      const incoming = document.createElement('span');
      incoming.textContent = piece;
      box.append(current, incoming);
      wordBox.append(box);
    });
    motion.append(wordBox);
  });
  element.replaceChildren(spoken, motion);
}

/** @param {HTMLButtonElement} button */
function enhance(button) {
  if (button.matches(SKIPPED) || button.hasAttribute('data-no-swap')) return;
  for (const node of Array.from(button.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').trim();
      if (!text) continue;
      const label = document.createElement('span');
      node.replaceWith(label);
      render(label, text);
    } else if (node instanceof HTMLElement) {
      // A label element: text only, not a drawing, not already swapping, not an invisible helper.
      if (node.childElementCount > 0 || node.classList.contains('visually-hidden') || node.hasAttribute('aria-hidden')) continue;
      if (node.hasAttribute('data-no-swap')) continue;
      const text = (node.textContent ?? '').trim();
      if (text) render(node, text);
    }
  }
}

/** @param {Node} node */
function buttonsIn(node) {
  const element = node instanceof Element ? node : node.parentElement;
  if (!element) return [];
  const own = element.closest('button');
  if (own) return [own];
  return Array.from(element.querySelectorAll('button'));
}

let installed = false;

export function installButtonMotion() {
  if (installed) return;
  installed = true;
  for (const button of document.querySelectorAll('button')) enhance(button);
  const observer = new MutationObserver((records) => {
    const pending = new Set();
    for (const record of records) {
      for (const button of buttonsIn(record.target)) pending.add(button);
      for (const added of record.addedNodes) for (const button of buttonsIn(added)) pending.add(button);
    }
    for (const button of pending) enhance(button);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}
