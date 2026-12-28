/** The POS header stays on screen, so it would cover what scrolls to the top. */
export function scrollUnderHeader(element: Element) {
  window.scrollBy({
    top: element.getBoundingClientRect().top - headerHeight() - 16,
  });
}

export function headerHeight(): number {
  const header = document.querySelector('.staff-workspace-header');
  return header?.getBoundingClientRect().height ?? 0;
}
