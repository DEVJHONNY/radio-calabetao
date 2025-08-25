from fastapi import FastAPI, Query, HTTPException
from fastapi.middleware.cors import CORSMiddleware
import httpx
import feedparser
from datetime import datetime
from dateutil import parser as date_parser
from bs4 import BeautifulSoup
from readability import Document
import asyncio

app = FastAPI(title="Radio Calabetão - News API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def normalize_entry(entry):
    published = None
    if getattr(entry, 'published', None):
        try:
            published = date_parser.parse(entry.published).isoformat()
        except Exception:
            published = None
    # Tentar várias origens de imagem
    image_url = None
    # media_content
    if hasattr(entry, 'media_content') and entry.media_content:
        image_url = entry.media_content[0].get('url')
    # media_thumbnail
    if not image_url and hasattr(entry, 'media_thumbnail') and entry.media_thumbnail:
        image_url = entry.media_thumbnail[0].get('url')
    # enclosures (podem ser imagens)
    if not image_url and hasattr(entry, 'enclosures'):
        for enc in entry.enclosures:
            enc_type = enc.get('type') or ''
            if 'image' in enc_type:
                image_url = enc.get('href') or enc.get('url')
                if image_url:
                    break
    # links com rel enclosure
    if not image_url and hasattr(entry, 'links'):
        for link in entry.links:
            if link.get('rel') == 'enclosure' and 'image' in (link.get('type') or ''):
                image_url = link.get('href')
                if image_url:
                    break
    return {
        "title": getattr(entry, 'title', None),
        "url": getattr(entry, 'link', None),
        "image": image_url,
        "source": getattr(entry, 'source', None) or (getattr(entry, 'feedburner_origlink', None)),
        "publishedAt": published,
        "description": getattr(entry, 'summary', None),
    }


def google_news_rss(query: str):
    base = "https://news.google.com/rss/search"
    # pt-BR foco Brasil
    return f"{base}?q={query}&hl=pt-BR&gl=BR&ceid=BR:pt-419"


SOURCES_BR = [
    "https://g1.globo.com/rss/g1/",
    "https://agenciabrasil.ebc.com.br/rss/geral/feed.xml",
    "https://rss.uol.com.br/feed/noticias.xml",
]

SOURCES_SALVADOR = [
    "https://g1.globo.com/ba/bahia/rss2.xml",
]


@app.get("/health")
def health():
    return {"status": "ok", "time": datetime.utcnow().isoformat() + "Z"}


@app.get("/news")
async def news(
    scope: str = Query("brasil", regex="^(bairro|cidade|brasil|mundo)$"),
    category: str = Query("general"),
    q: str | None = Query(None),
):
    query_parts = []
    if scope == "bairro":
        query_parts.append("Calabetão Salvador")
    elif scope == "cidade":
        query_parts.append("Salvador")
    # brasil/mundo usam fontes mais amplas
    if q:
        query_parts.append(q)
    if category and category != "general":
        query_parts.append(category)
    final_query = "+".join(part.strip().replace(" ", "+") for part in query_parts if part)

    urls = []
    if scope in ("bairro", "cidade"):
        # usa Google News RSS com a consulta específica
        urls.append(google_news_rss(final_query or ("Salvador" if scope == "cidade" else "Calabetão+Salvador")))
        urls += SOURCES_SALVADOR
    elif scope == "brasil":
        urls += SOURCES_BR
        if final_query:
            urls.append(google_news_rss(final_query))
    else:  # mundo
        # Google News RSS global + consulta
        urls.append(google_news_rss(final_query or "world"))

    articles = []
    async with httpx.AsyncClient(timeout=10.0) as client:
        for url in urls:
            try:
                if "news.google.com" in url:
                    resp = await client.get(url)
                    feed = feedparser.parse(resp.text)
                else:
                    resp = await client.get(url)
                    feed = feedparser.parse(resp.text)
                for entry in feed.entries[:20]:
                    art = normalize_entry(entry)
                    if art["title"] and art["url"]:
                        articles.append(art)
            except Exception:
                continue

    # Deduplicar por URL
    seen = set()
    unique = []
    for a in articles:
        u = a.get("url")
        if u and u not in seen:
            seen.add(u)
            unique.append(a)

    # Limitar a 30
    unique = unique[:30]

    # Enriquecer imagens ausentes consultando og:image/twitter:image (limite e timeout)
    async def fetch_og(url: str, client: httpx.AsyncClient):
        try:
            resp = await client.get(url, timeout=6.0, follow_redirects=True, headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115 Safari/537.36"
            })
            if resp.status_code >= 400:
                return None
            soup = BeautifulSoup(resp.text, 'lxml')
            for prop in ("og:image", "twitter:image", "twitter:image:src"):
                tag = soup.find("meta", property=prop) or soup.find("meta", attrs={"name": prop})
                if tag and tag.get("content"):
                    return tag["content"]
            # fallback: primeira imagem do conteúdo
            img = soup.find('img')
            if img and img.get('src'):
                return img['src']
            return None
        except Exception:
            return None

    async def enrich_images(items):
        sem_img = [i for i in items if not i.get('image') and i.get('url')]
        # limitar número de enrich para evitar custo alto
        sem_img = sem_img[:10]
        sema = asyncio.Semaphore(4)
        async with httpx.AsyncClient() as client:
            async def task(itm):
                async with sema:
                    img = await fetch_og(itm['url'], client)
                    if img:
                        itm['image'] = img
            await asyncio.gather(*(task(i) for i in sem_img))

    await enrich_images(unique)  # type: ignore

    return {"results": unique, "count": len(unique)}


@app.get("/article")
async def article(url: str = Query(..., description="URL da matéria a extrair")):
    try:
        async with httpx.AsyncClient(timeout=12.0, headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115 Safari/537.36"
        }) as client:
            resp = await client.get(url, follow_redirects=True)
            if resp.status_code >= 400:
                raise HTTPException(status_code=502, detail="Falha ao obter a URL")
            html = resp.text

        doc = Document(html)
        title = doc.short_title() or "Sem título"
        content_html = doc.summary(html_partial=True)

        soup = BeautifulSoup(html, 'lxml')
        og_image = None
        og = soup.find("meta", property="og:image")
        if og and og.get("content"):
            og_image = og["content"]
        if not og_image:
            # fallback em primeira imagem do conteúdo extraído
            soup_content = BeautifulSoup(content_html, 'lxml')
            img = soup_content.find('img')
            if img and img.get('src'):
                og_image = img['src']

        # segurança básica: remover scripts e iframes
        for tag in soup.find_all(['script', 'iframe']):
            tag.decompose()
        # content_html já é limpo pelo readability, mas garantimos
        clean = BeautifulSoup(content_html, 'lxml')
        for tag in clean.find_all(['script', 'iframe']):
            tag.decompose()

        return {
            "title": title,
            "image": og_image,
            "content_html": str(clean),
            "source_url": url,
        }
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=500, detail="Erro ao processar a notícia")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)


