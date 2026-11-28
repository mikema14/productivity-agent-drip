import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import Markdown from './markdown';

const draft = 'Hi Jana,\n\nthe limit is in the **upload node**.\n\n- limit: 50 MB\n- see [the log](https://example.com/r/1)\n  - nested *item*\n\n| File | Size |\n|---|---|\n| a.csv | 120 MB |\n| b.csv | 180 MB |\n\n1. one\n2. two\n\nPlain line one\nline two with `code`';

describe('Markdown (drafts)', () => {
  it('shows bold, lists, links and tables formatted, with no raw marks left', () => {
    const { container } = render(<Markdown text={draft} />);
    expect(container.textContent).not.toContain('**');
    expect(container.textContent).not.toContain('|---');
    expect(container.textContent).not.toContain('|');
    expect(container.querySelector('strong')?.textContent).toBe('upload node');
    expect(container.querySelectorAll('ul > li').length).toBe(3);
    expect(container.querySelectorAll('ul ul > li').length).toBe(1);
    expect(container.querySelectorAll('ol > li').length).toBe(2);
    expect(container.querySelectorAll('table tbody tr').length).toBe(2);
    expect(container.querySelectorAll('th').length).toBe(2);
    const a = container.querySelector('a');
    expect(a?.getAttribute('href')).toBe('https://example.com/r/1');
    expect(a?.getAttribute('rel')).toContain('noopener');
    expect(container.querySelector('code')?.textContent).toBe('code');
    expect(container.querySelector('em')?.textContent).toBe('item');
    expect(container.querySelector('br')).not.toBeNull();
  });

  it('runs nothing from a draft: script and onerror stay plain text, bad links are not links', () => {
    const evil = 'Hello <script>window.__pwned = 1</script>\n\n<img src=x onerror="window.__pwned = 2">\n\n[click](javascript:alert(1)) and ![pic](javascript:alert(2))\n\n<a href="javascript:alert(3)" onclick="x()">raw</a>';
    const { container } = render(<Markdown text={evil} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[onerror], [onclick]')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('click (javascript:alert(1))'); // Marek sees the label and the raw address
    expect(container.textContent).toContain('pic (javascript:alert(2))');
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    expect(container.textContent).toContain('<script>window.__pwned = 1</script>');
    expect(container.textContent).toContain('onerror=');
  });

  it('does not mangle ordinary text: snake_case, math stars, escaped marks, code fences', () => {
    const { container } = render(<Markdown text={'use snake_case_name and 2 * 3 * 4, \\*not bold\\*\n\n```\n**raw** | x\n```'} />);
    expect(container.querySelector('em')).toBeNull();
    expect(container.textContent).toContain('snake_case_name');
    expect(container.textContent).toContain('2 * 3 * 4');
    expect(container.textContent).toContain('*not bold*');
    expect(container.querySelector('pre code')?.textContent).toBe('**raw** | x');
  });
});
