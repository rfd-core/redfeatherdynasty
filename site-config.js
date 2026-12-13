(function () {
  const configUrl = new URL('./site-config.json', document.currentScript.src);

  function safeHttpUrl(value) {
    if (typeof value !== 'string' || value.trim() === '') return null;
    try {
      const url = new URL(value, window.location.href);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
    } catch {
      return null;
    }
  }

  function youtubeEmbedUrl(value) {
    const url = safeHttpUrl(value);
    if (!url) return null;

    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = url.pathname.split('/').filter(Boolean)[0] || '';
    } else if (host === 'youtube.com' || host === 'm.youtube.com') {
      const parts = url.pathname.split('/').filter(Boolean);
      if (url.pathname === '/watch') videoId = url.searchParams.get('v') || '';
      else if (['embed', 'shorts', 'live'].includes(parts[0])) videoId = parts[1] || '';
    }

    return /^[A-Za-z0-9_-]{6,20}$/.test(videoId)
      ? 'https://www.youtube-nocookie.com/embed/' + videoId
      : null;
  }

  async function loadSiteConfig() {
    const controller = new AbortController();
    const timeout = window.setTimeout(function () { controller.abort(); }, 5000);
    let response;
    try {
      response = await fetch(configUrl, { cache: 'no-store', signal: controller.signal });
    } finally {
      window.clearTimeout(timeout);
    }
    if (!response.ok) throw new Error('Site configuration returned HTTP ' + response.status);
    const config = await response.json();

    document.querySelectorAll('[data-site-link]').forEach(function (link) {
      const url = safeHttpUrl(config[link.getAttribute('data-site-link')]);
      if (url) {
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
    });

    document.querySelectorAll('[data-youtube-embed]').forEach(function (container) {
      const key = container.getAttribute('data-youtube-embed');
      const source = config[key];
      const embedUrl = youtubeEmbedUrl(source);
      if (embedUrl) {
        const iframe = document.createElement('iframe');
        iframe.src = embedUrl;
        iframe.title = container.getAttribute('data-video-title') || 'Red Feather Dynasty video';
        iframe.loading = 'lazy';
        iframe.referrerPolicy = 'strict-origin-when-cross-origin';
        iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
        iframe.allowFullscreen = true;
        container.replaceChildren(iframe);
      } else {
        const url = safeHttpUrl(source);
        container.textContent = '';
        if (url) {
          const link = document.createElement('a');
          link.href = url.href;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = 'Watch on YouTube ↗';
          container.appendChild(link);
        } else {
          container.textContent = 'Video unavailable: add a valid link in site configuration.';
        }
      }
    });

    document.querySelectorAll('[data-formspree-form]').forEach(function (form) {
      const endpoint = safeHttpUrl(config.formspreeEndpoint);
      if (endpoint && endpoint.hostname === 'formspree.io' && /^\/f\/[A-Za-z0-9]+$/.test(endpoint.pathname)) {
        form.action = endpoint.href;
      }
    });

    return config;
  }

  window.RFD_SITE_CONFIG_READY = loadSiteConfig().catch(function (error) {
    console.error('Unable to load public site configuration:', error);
    document.querySelectorAll('[data-youtube-embed]').forEach(function (container) {
      container.textContent = 'Video unavailable because site configuration could not be loaded.';
    });
    return null;
  });
})();
