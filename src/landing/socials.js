// Renders the social list. Entries without a web URL become plain "soon" items.

function safeUrl(url) {
  const value = String(url ?? '').trim();
  return /^https:\/\/[^\s]+$/i.test(value) ? value : '';
}

function part(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function renderSocials(list, links) {
  const doc = list.ownerDocument;
  list.replaceChildren();
  links.forEach((link, index) => {
    const url = safeUrl(link.url);
    const item = part(doc, 'li', 'ld-outs__item');
    const jack = part(doc, url ? 'a' : 'span', url ? 'ld-jack' : 'ld-jack is-off');
    jack.dataset.social = link.id;
    if (url) {
      jack.href = url;
      jack.rel = 'me noopener noreferrer';
    }
    const socket = part(doc, 'span', 'ld-jack__socket');
    socket.setAttribute('aria-hidden', 'true');
    const num = part(doc, 'span', 'ld-jack__num', `Out ${index + 1}`);
    num.setAttribute('aria-hidden', 'true');
    const text = part(doc, 'span', 'ld-jack__text');
    text.append(num, part(doc, 'span', 'ld-jack__name', link.label));
    jack.append(socket, text);
    if (!url) jack.append(part(doc, 'span', 'ld-jack__soon', 'Soon'));
    item.append(jack);
    list.append(item);
  });
  return list;
}
