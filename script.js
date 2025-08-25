/* Player da Radio Comunitaria do Calabetão */
(function () {
  const audio = document.getElementById('radioAudio');
  const playBtn = document.getElementById('playBtn');
  const pauseBtn = document.getElementById('pauseBtn');
  const stopBtn = document.getElementById('stopBtn');
  const muteBtn = document.getElementById('muteBtn');
  const volumeRange = document.getElementById('volumeRange');
  const statusEl = document.getElementById('playerStatus');
  const nowPlayingEl = document.getElementById('nowPlaying');
  const bitrateEl = document.getElementById('bitrate');
  const anoEl = document.getElementById('ano');

  anoEl.textContent = new Date().getFullYear();

  const STREAM_URL = window.RADIO_STREAM_URL || '';
  const STREAM_TYPE = window.RADIO_STREAM_CONTENT_TYPE || '';
  const NOW_PLAYING_ENDPOINT = window.NOW_PLAYING_ENDPOINT || '';

  let isLoading = false;
  let isStarted = false;
  let metadataTimer = null;

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function setButtons({ playing }) {
    playBtn.disabled = playing;
    pauseBtn.disabled = !playing;
    stopBtn.disabled = !playing && !isStarted;
  }

  function ensureSource() {
    if (!audio.src) {
      if (!STREAM_URL) {
        setStatus('Configure a URL do stream em window.RADIO_STREAM_URL');
        return false;
      }
      audio.src = STREAM_URL;
      if (STREAM_TYPE) audio.type = STREAM_TYPE;
    }
    return true;
  }

  function startMetadataPolling() {
    if (!NOW_PLAYING_ENDPOINT) return;
    stopMetadataPolling();
    metadataTimer = setInterval(async () => {
      try {
        const res = await fetch(NOW_PLAYING_ENDPOINT, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (data && (data.title || data.now_playing)) {
          nowPlayingEl.textContent = data.title || data.now_playing;
        }
        if (data && (data.bitrate || data.stream_bitrate)) {
          bitrateEl.textContent = `${data.bitrate || data.stream_bitrate} kbps`;
        }
      } catch (_) { /* ignore */ }
    }, 5000);
  }

  function stopMetadataPolling() {
    if (metadataTimer) {
      clearInterval(metadataTimer);
      metadataTimer = null;
    }
  }

  playBtn.addEventListener('click', async () => {
    if (!ensureSource()) return;
    try {
      isLoading = true;
      setStatus('Conectando…');
      await audio.play();
      isLoading = false;
      isStarted = true;
      setStatus('Tocando ao vivo');
      setButtons({ playing: true });
      startMetadataPolling();
    } catch (err) {
      isLoading = false;
      setStatus('Falha ao tocar. Clique novamente para tentar.');
      setButtons({ playing: false });
    }
  });

  pauseBtn.addEventListener('click', () => {
    audio.pause();
    setStatus('Pausado');
    setButtons({ playing: false });
  });

  stopBtn.addEventListener('click', () => {
    audio.pause();
    audio.currentTime = 0;
    audio.removeAttribute('src');
    audio.load();
    stopMetadataPolling();
    nowPlayingEl.textContent = '—';
    bitrateEl.textContent = '—';
    isStarted = false;
    setStatus('Parado');
    setButtons({ playing: false });
  });

  volumeRange.addEventListener('input', () => {
    audio.volume = Number(volumeRange.value);
  });

  muteBtn.addEventListener('click', () => {
    audio.muted = !audio.muted;
    muteBtn.setAttribute('aria-pressed', String(audio.muted));
    muteBtn.textContent = audio.muted ? '🔈' : '🔇';
  });

  audio.addEventListener('waiting', () => {
    if (!isLoading) setStatus('Carregando…');
  });
  audio.addEventListener('playing', () => {
    setStatus('Tocando ao vivo');
  });
  audio.addEventListener('error', () => {
    setStatus('Erro de reprodução. Verifique a URL do stream.');
  });
})();

/* Notícias - integração */
(function () {
  const newsGrid = document.getElementById('newsGrid');
  const newsStatus = document.getElementById('newsStatus');
  const newsScope = document.getElementById('newsScope');
  const newsCategory = document.getElementById('newsCategory');
  const newsQuery = document.getElementById('newsQuery');
  const newsRefreshBtn = document.getElementById('newsRefreshBtn');

  if (!newsGrid) return; // página sem seção de notícias

  const PROVIDER = (window.NEWS_PROVIDER || 'gnews').toLowerCase();
  const API_KEY = window.NEWS_API_KEY || '';
  const COUNTRY = window.NEWS_COUNTRY || 'br';
  const CITY = window.NEWS_CITY || 'Salvador';
  const BAIRRO = window.NEWS_BAIRRO || 'Calabetão';

  function setNewsStatus(text) {
    newsStatus.textContent = text;
  }

  function cardTemplate(article) {
    const image = article.image || article.urlToImage || '';
    const title = article.title || 'Sem título';
    const source = (article.source && (article.source.name || article.source)) || '';
    const published = article.publishedAt ? new Date(article.publishedAt).toLocaleString('pt-BR') : '';
    const url = article.url || '#';

    const wrapper = document.createElement('article');
    wrapper.className = 'news-card';
    wrapper.setAttribute('role', 'listitem');
    wrapper.innerHTML = `
      <img class="news-thumb" src="${image || 'https://picsum.photos/seed/news/600/400'}" alt="" loading="lazy" />
      <div class="news-content">
        <h3 class="news-title">${title}</h3>
        <div class="news-meta">${source}${published ? ' • ' + published : ''}</div>
        <div class="news-actions">
          <button class="news-read-btn" data-url="${url}">Ler aqui</button>
          <a href="${url}" target="_blank" rel="noopener">Ir ao site</a>
        </div>
      </div>
    `;
    return wrapper;
  }

  function scopeToQuery(scope) {
    switch (scope) {
      case 'bairro':
        return BAIRRO + ' Salvador';
      case 'cidade':
        return CITY;
      case 'brasil':
        return '';
      case 'mundo':
        return '';
      default:
        return '';
    }
  }

  function buildUrl({ scope, category, query }) {
    const baseQuery = [scopeToQuery(scope), query].filter(Boolean).join(' ');
    if (PROVIDER === 'gnews') {
      // Docs: https://gnews.io/
      const params = new URLSearchParams({
        q: baseQuery || 'notícias',
        lang: 'pt',
        country: scope === 'mundo' ? '' : COUNTRY,
        max: '12',
        token: API_KEY
      });
      // gnews não tem category estável no free, usa q combinada
      if (category && category !== 'general') {
        params.set('q', `${params.get('q')} ${category}`.trim());
      }
      // remove country se vazio
      if (!params.get('country')) params.delete('country');
      return `https://gnews.io/api/v4/search?${params.toString()}`;
    }

    // NewsAPI.org
    const url = new URL('https://newsapi.org/v2/top-headlines');
    const params = url.searchParams;
    if (scope === 'mundo') {
      url.pathname = '/v2/everything';
      params.set('q', baseQuery || 'news');
      if (category && category !== 'general') params.set('q', `${params.get('q')} ${category}`);
    } else if (scope === 'brasil') {
      params.set('country', COUNTRY);
      if (category && category !== 'general') params.set('category', category);
      if (baseQuery) params.set('q', baseQuery);
    } else {
      // bairro/cidade vão em q
      url.pathname = '/v2/everything';
      params.set('q', baseQuery || CITY);
      if (category && category !== 'general') params.set('q', `${params.get('q')} ${category}`);
    }
    params.set('pageSize', '12');
    params.set('language', 'pt');
    return `${url.toString()}&apiKey=${API_KEY}`;
  }

  async function fetchNews() {
    const scope = newsScope.value;
    const category = newsCategory.value;
    const query = newsQuery.value.trim();

    try {
      setNewsStatus('Carregando…');
      newsGrid.innerHTML = '';
      // Preferir backend Python, se configurado via window.NEWS_BACKEND_URL
      const backend = window.NEWS_BACKEND_URL || '';
      let res;
      if (backend) {
        const url = new URL(backend.replace(/\/$/, '') + '/news');
        url.searchParams.set('scope', scope);
        url.searchParams.set('category', category);
        if (query) url.searchParams.set('q', query);
        res = await fetch(url.toString(), { cache: 'no-store' });
      } else {
        // fallback: provedor público
        if (!API_KEY) {
          setNewsStatus('Configure o backend (Python) ou NEWS_API_KEY no index.html.');
          return;
        }
        const url = buildUrl({ scope, category, query });
        res = await fetch(url, { cache: 'no-store' });
      }
      if (!res.ok) throw new Error('Falha ao buscar');
      const data = await res.json();

      const articles = data.results || data.articles || [];
      if (!articles.length) {
        setNewsStatus('Nenhuma notícia encontrada para os filtros.');
        return;
      }
      setNewsStatus(`${articles.length} notícias encontradas.`);
      const frag = document.createDocumentFragment();
      articles.slice(0, 12).forEach(a => frag.appendChild(cardTemplate(a)));
      newsGrid.appendChild(frag);
    } catch (e) {
      setNewsStatus('Erro ao carregar notícias. Tente novamente.');
    }
  }

  newsRefreshBtn.addEventListener('click', fetchNews);
  [newsScope, newsCategory].forEach(el => el.addEventListener('change', fetchNews));
  newsQuery.addEventListener('keydown', (e) => { if (e.key === 'Enter') fetchNews(); });

  // inicia automaticamente
  fetchNews();

  // Modal de leitura de notícia
  const modal = document.getElementById('articleModal');
  const articleTitle = document.getElementById('articleTitle');
  const articleContent = document.getElementById('articleContent');
  const articleSourceLink = document.getElementById('articleSourceLink');
  const closeArticleBtn = document.getElementById('closeArticleBtn');
  const closeArticleBtn2 = document.getElementById('closeArticleBtn2');

  function closeModal() {
    if (!modal) return;
    modal.style.display = 'none';
    modal.setAttribute('aria-hidden', 'true');
    if (articleTitle) articleTitle.textContent = '';
    if (articleContent) articleContent.innerHTML = '';
    if (articleSourceLink) articleSourceLink.href = '#';
  }
  function openModal() {
    if (!modal) return;
    modal.style.display = 'flex';
    modal.setAttribute('aria-hidden', 'false');
  }

  if (closeArticleBtn) closeArticleBtn.addEventListener('click', closeModal);
  if (closeArticleBtn2) closeArticleBtn2.addEventListener('click', closeModal);
  if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

  newsGrid.addEventListener('click', async (e) => {
    const btn = e.target.closest('.news-read-btn');
    if (!btn) return;
    const url = btn.getAttribute('data-url');
    if (!url) return;

    if (articleTitle) articleTitle.textContent = 'Carregando…';
    if (articleContent) articleContent.innerHTML = '';
    if (articleSourceLink) articleSourceLink.href = url;
    openModal();

    try {
      const backend = window.NEWS_BACKEND_URL || '';
      if (!backend) {
        if (articleTitle) articleTitle.textContent = 'Backend não configurado';
        if (articleContent) articleContent.innerHTML = '<p>Configure o NEWS_BACKEND_URL para ler aqui.</p>';
        return;
      }
      const api = new URL(backend.replace(/\/$/, '') + '/article');
      api.searchParams.set('url', url);
      const res = await fetch(api.toString(), { cache: 'no-store' });
      if (!res.ok) throw new Error('Falha ao extrair');
      const data = await res.json();
      if (articleTitle) articleTitle.textContent = data.title || 'Notícia';
      const imgHtml = data.image ? `<img src="${data.image}" alt="" style="max-width:100%;margin-bottom:12px"/>` : '';
      if (articleContent) articleContent.innerHTML = imgHtml + (data.content_html || '<p>Sem conteúdo.</p>');
    } catch (err) {
      if (articleTitle) articleTitle.textContent = 'Erro ao carregar';
      if (articleContent) articleContent.innerHTML = '<p>Tente novamente mais tarde.</p>';
    }
  });
})();


