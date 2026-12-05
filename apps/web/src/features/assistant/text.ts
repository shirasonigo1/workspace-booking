/**
 * The small Markdown subset the assistant writes (AI_DESIGN §5): paragraphs, "- " bullets,
 * **bold** and [links](/path). Rendered as React elements, never as HTML, so a reply cannot
 * inject markup. Links go only to pages of this app; anything else stays plain text.
 */
export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'link'; text: string; href: string };
export type Paragraph = { kind: 'p'; inline: Inline[] } | { kind: 'list'; items: Inline[][] };

const INLINE = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** An in-app path: starts with one "/", no scheme, no "//" host. */
export const isAppPath = (href: string) => /^\/(?![/\\])[^\s]*$/.test(href);

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ kind: 'bold', text: m[1] });
    else if (isAppPath(m[3]!)) out.push({ kind: 'link', text: m[2]!, href: m[3]! });
    else out.push({ kind: 'text', text: m[2]! });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

export function paragraphs(markdown: string): Paragraph[] {
  const out: Paragraph[] = [];
  for (const chunk of markdown.replace(/\r\n/g, '\n').split(/\n\s*\n/)) {
    const lines = chunk.split('\n').filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;
    if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      out.push({ kind: 'list', items: lines.map((l) => inline(l.replace(/^\s*[-*]\s+/, ''))) });
    } else {
      out.push({ kind: 'p', inline: inline(lines.join(' ')) });
    }
  }
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the user is looking at, for `clientContext.page` (UX_DESIGN §5). */
export function pageContext(pathname: string): { kind: 'resource' | 'booking'; id: string } | null {
  const m = /^\/(book|bookings)\/([^/]+)\/?$/.exec(pathname);
  if (!m || !UUID.test(m[2]!)) return null;
  return { kind: m[1] === 'book' ? 'resource' : 'booking', id: m[2]!.toLowerCase() };
}
