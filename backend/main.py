from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
import httpx
import feedparser
from datetime import datetime
from dateutil import parser as date_parser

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
    return {
        "title": getattr(entry, 'title', None),
        "url": getattr(entry, 'link', None),
        "image": getattr(entry, 'media_content', [{}])[0].get('url') if hasattr(entry, 'media_content') else None,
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
    return {"results": unique[:30], "count": len(unique[:30])}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)


