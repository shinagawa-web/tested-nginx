import { describe, expect, it } from 'vitest'
import { removeSpaceBetweenTags } from '../scripts/html-space.ts'

describe('removeSpaceBetweenTags', () => {
  it('removes newlines and indentation between tags', () => {
    expect(removeSpaceBetweenTags('<h1>a</h1>\n  <dl><dt>b</dt></dl>\n  \n  <p>c</p>')).toBe('<h1>a</h1><dl><dt>b</dt></dl><p>c</p>')
  })

  it('removes tabs, form feeds and carriage returns as well', () => {
    expect(removeSpaceBetweenTags('<p>a</p>\t\r\n\f<p>b</p>')).toBe('<p>a</p><p>b</p>')
  })

  it('keeps whitespace next to text', () => {
    expect(removeSpaceBetweenTags('<code>1.25</code> next <b>x</b> <i>y</i>')).toBe('<code>1.25</code> next <b>x</b><i>y</i>')
    expect(removeSpaceBetweenTags('<p> a </p>')).toBe('<p> a </p>')
  })

  it('keeps a no-break space, which is not HTML whitespace', () => {
    expect(removeSpaceBetweenTags('<b>a</b> <b>b</b>')).toBe('<b>a</b> <b>b</b>')
  })

  it('keeps whitespace inside pre and textarea', () => {
    const pre = '<pre class="diff"><span class="add">+a</span>\n<span class="del">-b</span>\n  </pre>'
    const textarea = '<textarea id="uc">\n  <b>x</b>\n</textarea>'
    expect(removeSpaceBetweenTags(`<h2>h</h2>\n  ${pre}\n  ${textarea}\n<p>c</p>`)).toBe(`<h2>h</h2>${pre}${textarea}<p>c</p>`)
  })

  it('removes whitespace again after a pre ends', () => {
    expect(removeSpaceBetweenTags('<pre>a\n</pre>\n<pre> b </pre> <div>\n<p>c</p></div>')).toBe(
      '<pre>a\n</pre><pre> b </pre><div><p>c</p></div>',
    )
  })

  it('does not take a tag that starts with pre for a pre', () => {
    expect(removeSpaceBetweenTags('<preview>\n<p>a</p>\n</preview>')).toBe('<preview><p>a</p></preview>')
  })

  it('leaves html without whitespace between tags unchanged', () => {
    const html = '<!DOCTYPE html><html lang="en"><body><h1>a <code class="nw">b</code></h1></body></html>'
    expect(removeSpaceBetweenTags(html)).toBe(html)
  })
})
