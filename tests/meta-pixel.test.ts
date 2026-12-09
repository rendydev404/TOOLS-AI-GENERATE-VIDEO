import { describe, expect, it } from 'vitest';
import { extractPixelId } from '../src/pages/admin/api';

describe('extractPixelId', () => {
  it('menerima ID polos dan membuang selain angka', () => {
    expect(extractPixelId(' 1234 5678 9012 3456 ')).toBe('1234567890123456');
  });
  it('mengambil ID dari kode dasar pixel yang ditempel utuh', () => {
    const snippet = `<script>!function(f,b,e,v,n,t,s){...}(window, document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '987654321012345');
fbq('track', 'PageView');</script>
<noscript><img height="1" width="1" src="https://www.facebook.com/tr?id=987654321012345&ev=PageView&noscript=1"/></noscript>`;
    expect(extractPixelId(snippet)).toBe('987654321012345');
  });
  it('mengambil ID dari tag noscript saja', () => {
    expect(extractPixelId('<img src="https://www.facebook.com/tr?id=1122334455667788&ev=PageView"/>')).toBe('1122334455667788');
  });
});
