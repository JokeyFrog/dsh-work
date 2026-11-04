/** Same-origin DSH pages do not inherit CSS variables across the iframe boundary. */
export function followHostTheme() {
  if (window.parent === window) return;
  let host: Document;
  try {
    host = window.parent.document;
  } catch {
    return;
  }
  const root = document.documentElement;
  let copied = new Set<string>();
  const sync = () => {
    const styles = window.parent.getComputedStyle(host.body);
    const current = new Set<string>();
    for (const name of styles) {
      if (!name.startsWith("--dsw-") && !name.startsWith("--ds-")) continue;
      const value = styles.getPropertyValue(name).trim();
      if (!value) continue;
      root.style.setProperty(name, value);
      current.add(name);
    }
    for (const name of copied) if (!current.has(name)) root.style.removeProperty(name);
    copied = current;
    root.style.setProperty("--work-font-family", styles.fontFamily);
    root.setAttribute("data-work-host-theme", "");
    root.toggleAttribute("data-ds-dark-theme", host.body.hasAttribute("data-ds-dark-theme"));
    root.style.colorScheme = host.body.hasAttribute("data-ds-dark-theme") ? "dark" : "light";
  };
  sync();
  const observer = new MutationObserver(sync);
  const options = { attributes: true, attributeFilter: ["style", "class", "data-ds-dark-theme", "data-ds-theme-source"] };
  observer.observe(host.documentElement, options);
  observer.observe(host.body, options);
  window.addEventListener("pagehide", () => observer.disconnect(), { once: true });
}
