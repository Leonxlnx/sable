/**
 * Where a streaming answer's newest words are (2.34): the write head (chat.css `[data-head]::after`) stands
 * at the end of the innermost last block, a list's last item or a quote's last line. Drawn after the
 * answer's last child it stood alone on a line of its own under every list while the list was written.
 * Reads the tree only (no layout); pure but for the nodes it is given.
 */
const HEAD_IN = /^(UL|OL|LI|P|BLOCKQUOTE)$/;
/** The innermost last block of `el`: where its newest words are. None in code, a table or a widget's place. */
export function writeHead(el: Element): Element | null {
  const last = el.lastElementChild;
  if (!last || last.classList.contains('md-code') || last.classList.contains('md-table') || last.classList.contains('md-widget')) return null;
  let at: Element = last;
  for (;;) {
    const kid: Element | null = at.lastElementChild;
    // Only a block that ends its parent: words after it belong to the parent's own line.
    if (!kid || !HEAD_IN.test(kid.tagName)) return at;
    for (let n: ChildNode | null = at.lastChild; n && n !== kid; n = n.previousSibling) if (n.nodeType !== 3 || n.textContent?.trim()) return at;
    at = kid;
  }
}
