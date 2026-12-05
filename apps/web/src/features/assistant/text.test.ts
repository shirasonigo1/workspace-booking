import { describe, expect, it } from 'vitest';
import { inline, isAppPath, pageContext, paragraphs } from './text';

describe('assistant text', () => {
  it('bold, app links and plain text', () => {
    expect(
      inline('The assistant is unavailable. You can [book manually](/book) or **wait**.'),
    ).toEqual([
      { kind: 'text', text: 'The assistant is unavailable. You can ' },
      { kind: 'link', text: 'book manually', href: '/book' },
      { kind: 'text', text: ' or ' },
      { kind: 'bold', text: 'wait' },
      { kind: 'text', text: '.' },
    ]);
  });

  it.each([
    ['https://evil.example/x', false],
    ['//evil.example', false],
    ['/\\evil.example', false],
    ['javascript:alert(1)', false],
    ['mailto:a@b.c', false],
    ['/bookings/abc', true],
    ['/book', true],
    ['/book now', false],
  ])('link %s allowed: %s', (href, ok) => {
    expect(isAppPath(href)).toBe(ok);
    const [first] = inline(`[x](${href})`);
    expect(first!.kind).toBe(ok ? 'link' : 'text');
  });

  it('paragraphs and bullet lists; HTML stays text', () => {
    expect(paragraphs('Hello\nthere\n\n- one\n* two\n\n<b>hi</b>')).toEqual([
      { kind: 'p', inline: [{ kind: 'text', text: 'Hello there' }] },
      { kind: 'list', items: [[{ kind: 'text', text: 'one' }], [{ kind: 'text', text: 'two' }]] },
      { kind: 'p', inline: [{ kind: 'text', text: '<b>hi</b>' }] },
    ]);
    expect(paragraphs('  \n\n ')).toEqual([]);
  });

  it('page context only for real resource and booking pages', () => {
    const id = '0d6f2b1e-6a3c-4d8e-9f00-123456789abc';
    expect(pageContext(`/book/${id}`)).toEqual({ kind: 'resource', id });
    expect(pageContext(`/bookings/${id}/`)).toEqual({ kind: 'booking', id });
    expect(pageContext(`/bookings/${id.toUpperCase()}`)).toEqual({ kind: 'booking', id });
    expect(pageContext('/book/draft')).toBeNull();
    expect(pageContext('/book')).toBeNull();
    expect(pageContext(`/admin/resources/${id}`)).toBeNull();
    expect(pageContext(`/book/${id}/extra`)).toBeNull();
  });
});
