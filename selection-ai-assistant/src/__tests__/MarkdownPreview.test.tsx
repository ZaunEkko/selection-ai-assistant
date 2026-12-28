import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarkdownPreview } from '../components/MarkdownPreview';

describe('MarkdownPreview image privacy', () => {
  it.each([
    'https://tracker.example/pixel.gif?uid=123',
    'http://127.0.0.1/private.png',
    '/relative.png',
    'file:///C:/secret.png',
    'blob:https://example.com/image-id',
    'data:image/svg+xml;base64,PHN2Zz4=',
  ])('blocks image URL without creating an img element: %s', (url) => {
    render(<MarkdownPreview markdown={`![测试图](${url})`} />);

    expect(screen.queryByRole('img', { name: '测试图' })).not.toBeInTheDocument();
    expect(screen.getByText('远程图片已阻止：测试图')).toBeInTheDocument();
  });

  it('renders allowlisted base64 raster images', () => {
    const url = 'data:image/png;base64,aGVsbG8=';

    render(<MarkdownPreview markdown={`![内嵌图片](${url})`} />);

    expect(screen.getByRole('img', { name: '内嵌图片' })).toHaveAttribute('src', url);
    expect(screen.queryByText(/远程图片已阻止/)).not.toBeInTheDocument();
  });

  it('keeps normal HTTPS links user-triggered and isolated from the opener', () => {
    render(<MarkdownPreview markdown="[查看文档](https://example.com/docs)" />);

    expect(screen.getByRole('link', { name: '查看文档' })).toHaveAttribute('href', 'https://example.com/docs');
    expect(screen.getByRole('link', { name: '查看文档' })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: '查看文档' })).toHaveAttribute('rel', 'noopener noreferrer');
  });
});

describe('MarkdownPreview blocks', () => {
  function html(markdown: string) {
    const { container } = render(<MarkdownPreview markdown={markdown} />);
    return container.querySelector('.markdown-preview')?.innerHTML;
  }

  it('keeps ordered list numbering across blank lines', () => {
    expect(html('1. 甲\n\n2. 乙')).toBe('<ol start="1"><li>甲</li><li>乙</li></ol>');
  });

  it('nests indented lists and separates ordered from unordered items', () => {
    expect(html('1. 甲\n   - 子项\n2. 乙')).toBe('<ol start="1"><li>甲<ul><li>子项</li></ul></li><li>乙</li></ol>');
    expect(html('- 甲\n1. 乙')).toBe('<ul><li>甲</li></ul><ol start="1"><li>乙</li></ol>');
  });

  it('renders inline code literally', () => {
    expect(html('用 `a **b** [c](https://example.com)` 调用')).toBe(
      '<p>用 <code>a **b** [c](https://example.com)</code> 调用</p>',
    );
  });

  it('renders emphasis without touching snake_case or arithmetic', () => {
    expect(html('*重点* 和 **加粗**')).toBe('<p><em>重点</em> 和 <strong>加粗</strong></p>');
    expect(html('some_snake_case 与 2 * 3 * 4')).toBe('<p>some_snake_case 与 2 * 3 * 4</p>');
  });

  it('renders quotes and deep headings', () => {
    expect(html('#### 小节')).toBe('<h4>小节</h4>');
    expect(html('> 引用')).toBe('<blockquote><div class="markdown-preview"><p>引用</p></div></blockquote>');
  });
});
