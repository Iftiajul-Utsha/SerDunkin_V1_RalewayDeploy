"""Scholarly literature search for Research mode (a built-in tool, the first "plugin").

Searches OpenAlex, Crossref, arXiv and PubMed, which need no API keys, merges and
de-duplicates the results, and turns them into a "verified sources" block for the
model: it may cite only those papers. Found papers are saved on the research topic
(kind "paper", with a DOI or paper link) so reports can list them.

Privacy: only the short search query is sent to these services, with a generic
User-Agent. No account data, conversation text or email address is sent.
"""

from __future__ import annotations

import asyncio
import logging
import re
import xml.etree.ElementTree as ET
from typing import Any

import httpx

import db
import providers

log = logging.getLogger("serdunkin.scholar")

SOURCES = {"openalex": "OpenAlex", "crossref": "Crossref", "arxiv": "arXiv", "pubmed": "PubMed"}
HEADERS = {"User-Agent": "SirDunkin/1.0 (personal research assistant)"}
TIMEOUT = 12


def _clean(text: str | None) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", text or "")).strip()


def _paper(title, authors, year, venue, doi, url, source, peer_reviewed=True, cites=None, abstract="") -> dict:
    return {
        "title": _clean(title),
        "authors": [a for a in authors if a][:3],
        "more_authors": len([a for a in authors if a]) > 3,
        "year": str(year) if year else "",
        "venue": _clean(venue),
        "doi": (doi or "").replace("https://doi.org/", "").strip().lower(),
        "url": url,
        "source": SOURCES.get(source, source),
        "peer_reviewed": peer_reviewed,
        "cited_by": cites,
        "abstract": _clean(abstract)[:900],
    }


def _inverted(idx: dict | None) -> str:
    """OpenAlex stores abstracts as word -> positions; rebuild the text."""
    if not idx:
        return ""
    words: dict[int, str] = {}
    for w, positions in idx.items():
        for pos in positions:
            words[pos] = w
    return " ".join(words[i] for i in sorted(words))


async def _openalex(c: httpx.AsyncClient, q: str, n: int, abs_: bool = False) -> list[dict]:
    r = await c.get("https://api.openalex.org/works", params={
        "search": q, "per-page": n, "filter": "has_doi:true,type:article|review",
        "select": "doi,title,publication_year,authorships,primary_location,cited_by_count" + (",abstract_inverted_index" if abs_ else ""),
    })
    r.raise_for_status()
    out = []
    for w in r.json().get("results", []):
        authors = [(a.get("author") or {}).get("display_name") for a in w.get("authorships", [])]
        venue = ((w.get("primary_location") or {}).get("source") or {}).get("display_name")
        doi = (w.get("doi") or "").replace("https://doi.org/", "")
        out.append(_paper(w.get("title"), authors, w.get("publication_year"), venue, doi,
                          f"https://doi.org/{doi}" if doi else None, "openalex", True, w.get("cited_by_count"),
                          _inverted(w.get("abstract_inverted_index")) if abs_ else ""))
    return out


async def _crossref(c: httpx.AsyncClient, q: str, n: int, abs_: bool = False) -> list[dict]:
    r = await c.get("https://api.crossref.org/works", params={
        "query": q, "rows": n, "filter": "type:journal-article",
        "select": "DOI,title,author,issued,container-title,is-referenced-by-count" + (",abstract" if abs_ else ""),
    })
    r.raise_for_status()
    out = []
    for w in r.json().get("message", {}).get("items", []):
        title = (w.get("title") or [""])[0]
        authors = [f"{a.get('given', '')} {a.get('family', '')}".strip() for a in w.get("author", [])]
        year = ((w.get("issued") or {}).get("date-parts") or [[None]])[0][0]
        doi = w.get("DOI", "")
        out.append(_paper(title, authors, year, (w.get("container-title") or [""])[0], doi,
                          f"https://doi.org/{doi}" if doi else None, "crossref", True, w.get("is-referenced-by-count"),
                          w.get("abstract", "") if abs_ else ""))
    return out


async def _arxiv(c: httpx.AsyncClient, q: str, n: int, abs_: bool = False) -> list[dict]:
    r = await c.get("https://export.arxiv.org/api/query", params={
        "search_query": f"all:{q}", "max_results": n, "sortBy": "relevance"})
    r.raise_for_status()
    ns = {"a": "http://www.w3.org/2005/Atom"}
    out = []
    for e in ET.fromstring(r.text).findall("a:entry", ns):
        authors = [_clean(a.findtext("a:name", "", ns)) for a in e.findall("a:author", ns)]
        out.append(_paper(e.findtext("a:title", "", ns), authors, (e.findtext("a:published", "", ns) or "")[:4],
                          "arXiv preprint", "", _clean(e.findtext("a:id", "", ns)), "arxiv", False, None,
                          e.findtext("a:summary", "", ns) if abs_ else ""))
    return out


async def _pubmed(c: httpx.AsyncClient, q: str, n: int, abs_: bool = False) -> list[dict]:
    base = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"
    s = await c.get(f"{base}/esearch.fcgi", params={"db": "pubmed", "term": q, "retmax": n, "retmode": "json", "sort": "relevance"})
    s.raise_for_status()
    ids = s.json().get("esearchresult", {}).get("idlist", [])
    if not ids:
        return []
    d = await c.get(f"{base}/esummary.fcgi", params={"db": "pubmed", "id": ",".join(ids), "retmode": "json"})
    d.raise_for_status()
    res = d.json().get("result", {})
    abstracts: dict[str, str] = {}
    if abs_:
        try:
            f = await c.get(f"{base}/efetch.fcgi", params={"db": "pubmed", "id": ",".join(ids), "retmode": "xml"})
            f.raise_for_status()
            for art in ET.fromstring(f.text).findall(".//PubmedArticle"):
                pid = art.findtext(".//PMID") or ""
                abstracts[pid] = " ".join("".join(t.itertext()) for t in art.findall(".//AbstractText"))
        except Exception as exc:  # abstracts are a bonus; keep the titles
            log.warning("PubMed abstracts failed: %s", exc)
    out = []
    for pid in ids:
        w = res.get(pid) or {}
        doi = next((a.get("value", "") for a in w.get("articleids", []) if a.get("idtype") == "doi"), "")
        out.append(_paper(w.get("title"), [a.get("name") for a in w.get("authors", [])], (w.get("pubdate") or "")[:4],
                          w.get("fulljournalname"), doi, f"https://pubmed.ncbi.nlm.nih.gov/{pid}/", "pubmed", True, None,
                          abstracts.get(pid, "")))
    return out


_FETCHERS = {"openalex": _openalex, "crossref": _crossref, "arxiv": _arxiv, "pubmed": _pubmed}


async def search(query: str, sources: list[str], limit: int = 6, abstracts: bool = False) -> list[dict]:
    """Search the chosen databases and return up to `limit` merged, de-duplicated papers."""
    query = _clean(query)[:200]
    sources = [s for s in sources if s in _FETCHERS] or list(_FETCHERS)
    if not query:
        return []
    if providers.is_mock():
        return [_paper(f"Mock study of {query}", ["A. Researcher", "B. Scholar"], 2021, "Journal of Mocks",
                       "10.0000/mock.1", "https://doi.org/10.0000/mock.1", "openalex", True, 12,
                       "Mock abstract: a randomised study found a moderate effect (n=40)." if abstracts else ""),
                _paper(f"Mock preprint on {query}", ["C. Author"], 2023, "arXiv preprint", "",
                       "https://arxiv.org/abs/0000.00000", "arxiv", False, None,
                       "Mock preprint abstract with preliminary results." if abstracts else "")][:limit]
    per_source = max(3, -(-limit // len(sources)) + 2)
    async with httpx.AsyncClient(timeout=TIMEOUT, headers=HEADERS, follow_redirects=True) as c:
        lists = await asyncio.gather(*[_FETCHERS[s](c, query, per_source, abstracts) for s in sources], return_exceptions=True)
    for s, res in zip(sources, lists):
        if isinstance(res, Exception):
            log.warning("Scholar source %s failed: %s", s, res)
    lists = [r for r in lists if isinstance(r, list)]
    merged, seen = [], set()
    for i in range(max((len(x) for x in lists), default=0)):  # interleave so no database dominates
        for lst in lists:
            if i < len(lst):
                p = lst[i]
                key = p["doi"] or re.sub(r"\W+", "", p["title"].lower())[:80]
                if p["title"] and key not in seen:
                    seen.add(key)
                    merged.append(p)
    return merged[:limit]


def cite(p: dict) -> str:
    """One reference line: Authors (Year). Title. Venue. DOI/URL."""
    who = ", ".join(p["authors"]) + (" et al." if p.get("more_authors") else "") if p["authors"] else "Unknown authors"
    line = f"{who} ({p['year'] or 'n.d.'}). {p['title']}."
    if p["venue"]:
        line += f" {p['venue']}."
    if not p.get("peer_reviewed", True):
        line += " [preprint, not peer reviewed]"
    return f"{line} {'https://doi.org/' + p['doi'] if p['doi'] else p['url'] or ''}".strip()


def verified_block(papers: list[dict], settings: dict[str, str]) -> str:
    """The instruction + numbered list handed to the model."""
    strict = settings.get("research_strictness", "scholarly_only") == "scholarly_only"
    style = settings.get("citation_style", "numbered")
    if not papers:
        return (
            "No scholarly sources were found for this question. Say so plainly. Answer only from well-established "
            "general knowledge, label it unverified, and do not cite anything or invent sources."
        )
    lines = "\n".join(f"[{i}] {cite(p)}" for i, p in enumerate(papers, 1))
    rules = [
        "Verified scholarly sources for this question. Base factual claims ONLY on these, and never invent "
        "sources, authors, DOIs, statistics or quotes. If they do not support a claim, say it is unverified.",
        "Cite as [1], [2] after the claim." if style == "numbered" else
        "Cite as (Author, Year) after the claim and list the full references at the end.",
        "Treat arXiv items as preprints (not peer reviewed) and say so.",
    ]
    if strict:
        rules.append("Do not treat social media, blogs, news or pasted posts as evidence. Treat them only as claims "
                     "to check against the sources above.")
    return "\n".join(rules) + "\n\n" + lines


def _save_papers(rid: str, papers: list[dict]) -> int:
    added = 0
    now = db.now_iso()
    with db.get_conn() as conn:
        have = {r["url"] for r in conn.execute("SELECT url FROM research_sources WHERE research_id = ? AND kind = 'paper'", (rid,))}
        for p in papers:
            url = p["url"] or (f"https://doi.org/{p['doi']}" if p["doi"] else "")
            if not url or url in have:
                continue
            conn.execute(
                "INSERT INTO research_sources (id, research_id, kind, content, url, created_at) VALUES (?, ?, 'paper', ?, ?, ?)",
                (db.new_id(), rid, f"{cite(p)}  [{p['source']}]", url, now),
            )
            have.add(url)
            added += 1
        if added:
            conn.execute("UPDATE research_items SET updated_at = ? WHERE id = ?", (now, rid))
    return added


def saved_papers(rid: str, limit: int = 15) -> list[dict]:
    """Papers already stored on a topic, shaped like search results (for building a report)."""
    with db.get_conn() as conn:
        rows = conn.execute(
            "SELECT content, url FROM research_sources WHERE research_id = ? AND kind = 'paper' ORDER BY created_at LIMIT ?",
            (rid, limit),
        ).fetchall()
    return [{"line": re.sub(r"\s+\[[A-Za-z ]+\]$", "", r["content"]), "url": r["url"]} for r in rows]


async def make_query(text: str) -> str:
    """Turn a chatty message into 4-10 academic keywords (one cheap model call; falls back to trimming)."""
    naive = " ".join(w for w in re.findall(r"[A-Za-z][A-Za-z\-]{3,}", text)[:10])
    if providers.is_mock():
        return naive or text[:60]
    try:
        q = await providers.complete_once(
            [{"role": "system", "content": "Write one concise academic literature-search query (4 to 10 keywords, "
                                           "no quotes, no operators, no explanation) for the user's question."},
             {"role": "user", "content": text[:800]}],
            kind="research_query", max_tokens=48,
        )
        q = _clean(q.splitlines()[0] if q else "").strip("\"'` ")
        return q if 3 <= len(q) <= 160 else naive
    except Exception:
        return naive


async def research_context(text: str, rid: str | None) -> dict | None:
    """Search for a research question, save the papers on the topic, and return the model block.

    Returns None when scholarly search is switched off in Settings.
    """
    settings = await asyncio.to_thread(db.get_all_settings)
    if settings.get("research_scholarly", "true") != "true":
        return None
    sources = [s for s in settings.get("research_sources", "").split(",") if s in SOURCES] or list(SOURCES)
    try:
        limit = max(2, min(12, int(settings.get("research_max_sources", "6"))))
    except ValueError:
        limit = 6
    query = await make_query(text)
    papers = await search(query, sources, limit)
    added = await asyncio.to_thread(_save_papers, rid, papers) if rid and papers else 0
    return {"query": query, "papers": papers, "added": added, "block": verified_block(papers, settings)}
