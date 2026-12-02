// View changes never send a Blender action or change a lesson's verified state.
export function setupNavigation(root = document) {
  const tabs = [...root.querySelectorAll('[role="tab"][data-view]')];
  const workspace = root.querySelector('#workspace');
  const positions = new Map();
  let active = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true')?.dataset.view;

  function show(view, { focus = false } = {}) {
    const next = tabs.find((tab) => tab.dataset.view === view);
    if (!next) return;
    const focusWillBeHidden = tabs.some((tab) => tab !== next && root.getElementById(tab.getAttribute('aria-controls')).contains(root.activeElement));
    if (active !== view) positions.set(active, workspace.scrollTop);
    for (const tab of tabs) {
      const selected = tab === next;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      root.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
    }
    if (active !== view) workspace.scrollTop = positions.get(view) || 0;
    const changed = active !== view;
    active = view;
    if (changed) root.dispatchEvent(new CustomEvent("studio:view-change", { detail: { view } }));
    if (focus || focusWillBeHidden) next.focus();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => show(tab.dataset.view));
    tab.addEventListener('keydown', (event) => {
      const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
      if (next === null) return;
      event.preventDefault();
      show(tabs[next].dataset.view, { focus: true });
    });
  });
  return { show };
}
