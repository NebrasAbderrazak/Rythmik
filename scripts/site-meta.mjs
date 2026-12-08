// Link preview tags that need an absolute URL. Built only when VITE_SITE_URL is set.

export function normalizeSiteUrl(value) {
  const url = String(value ?? '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s/]+/i.test(url) ? url : '';
}

// pagePath is the HTML file path as Vite reports it, e.g. "/index.html" or "/studio/index.html".
export function siteMetaTags(siteUrl, pagePath = '/index.html') {
  const site = normalizeSiteUrl(siteUrl);
  if (!site) return [];
  const page = site + String(pagePath).replace(/index\.html$/, '');
  const image = `${site}/og.png`;
  const meta = (attrs) => ({ tag: 'meta', attrs, injectTo: 'head' });
  return [
    { tag: 'link', attrs: { rel: 'canonical', href: page }, injectTo: 'head' },
    meta({ property: 'og:url', content: page }),
    meta({ property: 'og:image', content: image }),
    meta({ property: 'og:image:width', content: '1200' }),
    meta({ property: 'og:image:height', content: '630' }),
    meta({ property: 'og:image:alt', content: 'Rythmik, a drum machine in your browser' }),
    meta({ name: 'twitter:image', content: image }),
  ];
}

export function siteMetaPlugin(siteUrl) {
  return {
    name: 'rythmik-site-meta',
    transformIndexHtml(html, ctx) {
      return siteMetaTags(siteUrl, ctx.path);
    },
  };
}
