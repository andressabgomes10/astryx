// Copyright (c) Meta Platforms, Inc. and affiliates.

/**
 * @file treeRowControls.ts
 * @input FOCUSABLE_SELECTOR, isTabStop, isVisiblyFocusable, the flat-tree
 *   helpers, the shared mutation observer, and the start and end content
 *   wrappers TreeListItem registers with `rowSlotRef`
 * @output `rowSlotRef`, `rowControlOf`, `rowOf` and `handleRowControlKey`:
 *   the controls in a row's start and end content, kept out of the Tab order,
 *   and F2, Escape and Tab between a row and those controls
 * @position Internal; used by TreeList and TreeListItem.
 *
 * The tree is one Tab stop, so those controls are not Tab stops. F2 on a row
 * moves focus into them, Tab and Shift+Tab move between them, and Escape or
 * F2 moves focus back to the row.
 */
import type React from 'react';
import {
  FOCUSABLE_SELECTOR,
  isTabStop,
  isVisiblyFocusable,
} from '../hooks/focusableSelector';
import {
  containsAlongFlatTree,
  deepActiveElement,
  parentAcrossShadow,
} from '../utils/flatTree';
import {isElement, isHTMLElement} from '../utils/nodeType';
import {sharedState} from '../utils/sharedRealm';
import {observeMutations} from '../utils/sharedMutationObserver';

type RowControl = HTMLElement | SVGElement;

/**
 * The tree gives each row control `tabindex="-1"`, which FOCUSABLE_SELECTOR
 * skips on an element that is focusable only through `tabindex`.
 */
const ROW_CONTROL_SELECTOR = `${FOCUSABLE_SELECTOR}, [tabindex]`;

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** The start and end content wrappers of every mounted row. */
const rowSlots = sharedState(
  'tree-list/tree-row-controls/row-slots',
  1,
  () => new Set<Element>(),
);

const SLOT_CHANGES: MutationObserverInit = {
  // A control becomes a Tab stop when one of these attributes changes.
  attributeFilter: [
    'contenteditable',
    'controls',
    'disabled',
    'href',
    'tabindex',
  ],
  attributes: true,
  childList: true,
  subtree: true,
};

/**
 * Registers a row's start or end content wrapper while it is mounted, and
 * keeps the controls the content renders out of the Tab order, including
 * those it renders on its own state and those in open shadow roots inside it.
 */
export function rowSlotRef(node: HTMLElement | null): (() => void) | undefined {
  if (node == null) {
    return undefined;
  }
  rowSlots.add(node);
  const observed = new Map<Node, () => void>();
  const update = (): void => {
    const controls: RowControl[] = [];
    const roots: ShadowRoot[] = [];
    collectControls(node, controls, roots);
    for (const control of controls) {
      if (isTabStop(control)) {
        control.setAttribute('tabindex', '-1');
      }
    }
    // A shadow root's own changes do not reach an observer on the slot.
    for (const root of roots) {
      if (!observed.has(root)) {
        observed.set(root, observeMutations(root, SLOT_CHANGES, update));
      }
    }
  };
  observed.set(node, observeMutations(node, SLOT_CHANGES, update));
  update();
  return () => {
    for (const stop of observed.values()) {
      stop();
    }
    observed.clear();
    rowSlots.delete(node);
  };
}

function isRowControlElement(element: Element): element is RowControl {
  return (
    (isHTMLElement(element) || element.namespaceURI === SVG_NAMESPACE) &&
    element.matches(ROW_CONTROL_SELECTOR)
  );
}

/**
 * Every control in `scope`, in DOM order, open shadow roots included, and
 * those shadow roots. A closed shadow root is out of reach, so its controls
 * keep their Tab stops.
 */
function collectControls(
  scope: ParentNode,
  out: RowControl[],
  roots?: ShadowRoot[],
): void {
  for (const element of scope.querySelectorAll('*')) {
    if (isRowControlElement(element)) {
      out.push(element);
    }
    if (element.shadowRoot != null) {
      roots?.push(element.shadowRoot);
      collectControls(element.shadowRoot, out, roots);
    }
  }
}

/**
 * The controls in the start and end content of the rows in `root`, open
 * shadow roots included, in DOM order.
 */
function rowControlsIn(root: Element): RowControl[] {
  const slots = Array.from(rowSlots).filter(slot => root.contains(slot));
  // Slots register in mount order; Tab and F2 follow DOM order.
  slots.sort((a, b) =>
    // Node.DOCUMENT_POSITION_FOLLOWING; a constant, so another window's node works.
    a.compareDocumentPosition(b) & 4 ? -1 : 1,
  );
  const controls: RowControl[] = [];
  for (const slot of slots) {
    collectControls(slot, controls);
  }
  return controls;
}

/** The row that holds `element`, across shadow roots. */
export function rowOf(element: Element): HTMLElement | null {
  for (let node: Node | null = element; node != null;) {
    if (isHTMLElement(node) && node.getAttribute('role') === 'treeitem') {
      return node;
    }
    node = parentAcrossShadow(node);
  }
  return null;
}

/** Whether `element` is inside the start or end content of its row. */
function isInRowSlot(element: Element): boolean {
  for (let node = parentAcrossShadow(element); node != null;) {
    if (isElement(node)) {
      if (rowSlots.has(node)) {
        return true;
      }
      if (node.getAttribute('role') === 'treeitem') {
        return false;
      }
    }
    node = parentAcrossShadow(node);
  }
  return false;
}

/**
 * The row control that has focus when an event reaches the tree with
 * `target`: the focused element itself, found inside a shadow root when the
 * event was retargeted to its host. Null when focus is not on a row control.
 */
export function rowControlOf(target: Element): RowControl | null {
  const focused = deepActiveElement(target.ownerDocument);
  const control =
    focused != null && containsAlongFlatTree(target, focused)
      ? focused
      : target;
  return isRowControlElement(control) && isInRowSlot(control) ? control : null;
}

/** A control that F2 and Tab can move focus to now. */
function isReachable(control: RowControl): boolean {
  if (control.matches(':disabled')) {
    return false;
  }
  if (isHTMLElement(control) && !isVisiblyFocusable(control)) {
    return false;
  }
  return control.checkVisibility?.() ?? true;
}

function reachableRowControls(row: HTMLElement): RowControl[] {
  return rowControlsIn(row).filter(
    control => rowOf(control) === row && isReachable(control),
  );
}

function hasCommandModifier(e: React.KeyboardEvent): boolean {
  return e.altKey || e.ctrlKey || e.metaKey;
}

/**
 * Handles a key on a row or on a control in its start or end content.
 * Returns true when the tree's own keyboard model must not see the key:
 * while focus is on a row control, its arrows, typing and Enter belong to
 * that control. `focusRow` moves focus and the Tab stop to a row.
 */
export function handleRowControlKey(
  e: React.KeyboardEvent,
  target: Element,
  focusRow: (row: HTMLElement) => void,
): boolean {
  if (isHTMLElement(target) && target.getAttribute('role') === 'treeitem') {
    if (e.key !== 'F2' || hasCommandModifier(e) || e.shiftKey) {
      return false;
    }
    const first = reachableRowControls(target)[0];
    if (first == null) {
      return false;
    }
    e.preventDefault();
    first.focus();
    return true;
  }
  // A control in a closed shadow root is out of reach, so its host stands in.
  const control = rowControlOf(target) ?? (isInRowSlot(target) ? target : null);
  const row = control == null ? null : rowOf(control);
  if (control == null || row == null) {
    return false;
  }
  if ((e.key === 'Escape' || e.key === 'F2') && !hasCommandModifier(e)) {
    e.preventDefault();
    focusRow(row);
    return true;
  }
  if (e.key === 'Tab' && !hasCommandModifier(e)) {
    const controls = reachableRowControls(row);
    const index = controls.indexOf(control as RowControl);
    const next =
      index < 0 ? undefined : controls[index + (e.shiftKey ? -1 : 1)];
    if (next != null) {
      e.preventDefault();
      next.focus();
    } else if (e.shiftKey) {
      e.preventDefault();
      focusRow(row);
    }
    // Tab on the last control leaves the tree: the row holds the Tab stop,
    // and every later row and control is out of the Tab order.
  }
  return true;
}
