const tomlTokens = new RegExp([
  /^(?<header>[ \t]*\[\[?[^#\r\n]*\]\]?)(?=[ \t]*(?:#|$))/,
  /(?<basicBlock>"""(?:\\[\s\S]|(?!""")[^\\])*(?:"""|(?![\s\S])))/,
  /(?<literalBlock>'''[\s\S]*?(?:'''|(?![\s\S])))/,
  /(?<string>"(?:\\[^\n]|[^"\\\n])*"?|'[^'\n]*'?)/,
  /(?<comment>#[^\r\n]*)/,
  /(?<boolean>(?<![\w-])(?:true|false)(?![\w-]|[ \t]*=))/,
].map((token) => token.source).join('|'), 'gm');

function paintToml(target: HTMLElement, text: string) {
  const content = document.createDocumentFragment();
  let offset = 0;
  for (const token of text.matchAll(tomlTokens)) {
    content.append(text.slice(offset, token.index));
    const { header, basicBlock, literalBlock, string, comment, boolean } = token.groups ?? {};
    const color = header ? 'h' : basicBlock || literalBlock || string ? 's' : comment ? 'c' : boolean ? 'k' : '';
    if (color) {
      const mark = document.createElement('span');
      mark.className = color;
      mark.textContent = token[0];
      content.append(mark);
    } else {
      content.append(token[0]);
    }
    offset = token.index + token[0].length;
  }
  content.append(text.slice(offset), '\u200b');
  target.replaceChildren(content);
}

function layer(root: HTMLElement, selector: string) {
  const pre = root.querySelector(selector);
  if (!pre) throw new Error(`Missing editor layer ${selector}.`);
  const content = document.createElement('span');
  content.style.display = 'block';
  pre.append(content);
  return content;
}

export function wireEditor(root: HTMLElement, textarea: HTMLTextAreaElement, highlight: boolean | (() => boolean) = false): () => void {
  const numbers = layer(root, '.ln');
  const mirror = highlight ? layer(root, '.editor-highlight') : undefined;

  function syncScroll() {
    numbers.style.transform = `translateY(${-textarea.scrollTop}px)`;
    if (mirror) mirror.style.transform = `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`;
  }

  function refresh() {
    const text = textarea.value;
    numbers.textContent = text.split('\n').map((_, index) => index + 1).join('\n');
    if (mirror) {
      const styled = typeof highlight === 'function' ? highlight() : highlight;
      root.classList.toggle('highlighted', styled);
      if (styled) paintToml(mirror, text);
      else mirror.textContent = '';
    }
    syncScroll();
  }

  textarea.addEventListener('input', refresh);
  textarea.addEventListener('scroll', syncScroll, { passive: true });
  refresh();
  return refresh;
}
