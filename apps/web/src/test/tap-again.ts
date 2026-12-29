/**
 * Taps the button once more in the first moment that it works again after a
 * save, before the next page or address is on screen. Start it before the save.
 */
export function tapAgainAsSoonAsPossible(name: string, before?: () => void) {
  let wasLocked = false;
  let hasTapped = false;
  const watch = new MutationObserver(() => {
    const button = Array.from(document.querySelectorAll('button')).find(
      (one) => one.textContent?.includes(name),
    );
    if (!button || hasTapped) return;
    const isLocked =
      button.disabled ||
      button.getAttribute('aria-disabled') === 'true' ||
      document.querySelector('form[inert]') !== null;
    if (isLocked) {
      wasLocked = true;
    } else if (wasLocked) {
      hasTapped = true;
      before?.();
      button.click();
    }
  });
  watch.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  return { stop: () => watch.disconnect(), hasTapped: () => hasTapped };
}
