const navigationKeys = new Set(['Tab', 'Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

/** 文本框被鼠标点中时也匹配 :focus-visible，额外记录操作方式以隐藏指针焦点框。 */
export function trackFocusInput(document: Document): () => void {
  const root = document.documentElement;
  const previous = root.getAttribute('data-focus-input');
  const pointer = (): void => { root.setAttribute('data-focus-input', 'pointer'); };
  const keyboard = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    const target = event.target;
    const editing = target instanceof HTMLElement
      && (target.isContentEditable || target instanceof HTMLTextAreaElement
        || (target instanceof HTMLInputElement && ['text', 'search', 'email', 'password', 'url', 'tel', 'number'].includes(target.type)));
    if (navigationKeys.has(event.key) || (event.key === ' ' && !editing)) root.removeAttribute('data-focus-input');
  };
  document.addEventListener('pointerdown', pointer, true);
  document.addEventListener('keydown', keyboard, true);
  return () => {
    document.removeEventListener('pointerdown', pointer, true);
    document.removeEventListener('keydown', keyboard, true);
    if (previous === null) root.removeAttribute('data-focus-input');
    else root.setAttribute('data-focus-input', previous);
  };
}
