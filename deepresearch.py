"""Deep research: a multi-step process instead of one big prompt.

  1. Plan        a balanced model splits the question into 3-4 sub-questions with search phrases
  2. Search      every sub-question is searched in the scholarly databases (with abstracts)
  3. Read        a fast model summarises the abstracts for each sub-question, in parallel; the
                 router spreads these calls over the available models
  4. Cross-check a strong model compares the notes and writes the report: a claim is only
                 "established" when at least two independent sources agree

No single call has to hold everything, so it works with short-context and free models, and
each step uses the model best suited (and least busy) for it. Only verified papers can be cited.
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Awaitable, Callable

import db
import modelrouter
import notify
import prompts
import providers
import scholar
from deps import parse_json_value

log = logging.getLogger("serdunkin.deep")

Progress = Callable[[str], Awaitable[None]] | None
PAPERS_PER_QUESTION = 4
MAX_PAPERS = 16
WORDS = {"brief": 450, "standard": 700, "deep": 1000}


def _key(p: dict) -> str:
    return p["doi"] or re.sub(r"\W+", "", p["title"].lower())[:80]


def _label(task: str) -> str:
    mid = modelrouter.last_model(task)
    if not mid:
        return "?"
    try:
        return providers.get_chat_model(mid)["label"]
    except ValueError:
        return mid


async def run(rid: str, question: str, progress: Progress = None) -> dict:
    async def say(text: str) -> None:
        if progress:
            await progress(text)

    settings = await asyncio.to_thread(db.get_all_settings)
    sources = [s for s in settings.get("research_sources", "").split(",") if s in scholar.SOURCES] or list(scholar.SOURCES)
    words = WORDS.get(settings.get("report_length", "standard"), 700)
    author_year = settings.get("citation_style", "numbered") != "numbered"

    # 1. Plan
    await say("Planning: splitting the question into sub-questions…")
    subs: list[dict] = []
    try:
        raw = await providers.complete_once(
            [
                {"role": "system", "content": (
                    "Split the research question into 3 or 4 distinct sub-questions that together would answer it "
                    "well (mechanism, evidence of effect, risks or limits, comparisons). For each give a short "
                    "academic search phrase of 3-8 keywords. Return ONLY JSON: "
                    '{"subquestions":[{"q":"...","query":"..."}]}')},
                {"role": "user", "content": question[:1200]},
            ],
            kind="deep_plan", max_tokens=500,
        )
        data = parse_json_value(raw, dict) or {}
        for sq in (data.get("subquestions") or [])[:4]:
            if isinstance(sq, dict) and str(sq.get("q", "")).strip():
                subs.append({"q": str(sq["q"]).strip()[:200], "query": str(sq.get("query") or sq["q"]).strip()[:160]})
    except RuntimeError as exc:
        log.warning("Deep plan failed, using the question as is: %s", exc)
    if not subs:
        subs = [{"q": question[:200], "query": await scholar.make_query(question)}]
    plan_model = _label("deep_plan")

    # 2. Search (in parallel)
    await say(f"Searching scholarly databases for {len(subs)} sub-question{'s' if len(subs) != 1 else ''}…")
    found = await asyncio.gather(
        *[scholar.search(s["query"], sources, PAPERS_PER_QUESTION, True) for s in subs], return_exceptions=True
    )
    papers: list[dict] = []
    index: dict[str, int] = {}
    per_sub: list[list[int]] = []
    for res in found:
        nums: list[int] = []
        for p in res if isinstance(res, list) else []:
            k = _key(p)
            if k not in index and len(papers) < MAX_PAPERS:
                papers.append(p)
                index[k] = len(papers)
            if k in index:
                nums.append(index[k])
        per_sub.append(nums)
    if not papers:
        report = (
            "## In short\nNo scholarly sources were found for this question, so no evidence-based report can be written.\n\n"
            "## Next steps\n- Rephrase the question with more specific terms\n- Turn on more databases in Settings → Research\n"
            "- Add sources you trust to this topic and use “Write report”"
        )
        await asyncio.to_thread(_save_report, rid, report)
        return {"report": report, "papers": 0, "subquestions": [s["q"] for s in subs], "models": {}}
    await asyncio.to_thread(scholar._save_papers, rid, papers)

    # 3. Read (in parallel; the router spreads these over models)
    await say(f"Reading {len(papers)} papers across {len(subs)} sub-questions…")

    async def read(sub: dict, nums: list[int]) -> str:
        if not nums:
            return "No relevant papers found."
        lines = []
        for n in nums:
            p = papers[n - 1]
            lines.append(f"[{n}] {p['title']} ({p['year'] or 'n.d.'}, {p['venue'] or p['source']}"
                         f"{'' if p['peer_reviewed'] else ', preprint'}): {p['abstract'][:600] or '(no abstract available)'}")
        return await providers.complete_once(
            [
                {"role": "system", "content": (
                    "From ONLY the abstracts given, extract findings that help answer the sub-question. For each: "
                    "the finding, direction/size of effect, study type and sample size if stated, and the paper "
                    "number as [n]. Say plainly when an abstract does not address the question or has no abstract. "
                    "Maximum 120 words. Do not add outside knowledge.")},
                {"role": "user", "content": f"Sub-question: {sub['q']}\n\nAbstracts:\n" + "\n".join(lines)},
            ],
            kind="deep_summarize", max_tokens=400,
        )

    notes = await asyncio.gather(*[read(s, n) for s, n in zip(subs, per_sub)], return_exceptions=True)
    notes_text = "\n\n".join(
        f"Sub-question {i}: {s['q']}\n" + (n if isinstance(n, str) else "(this part could not be summarised)")
        for i, (s, n) in enumerate(zip(subs, notes), 1)
    )
    read_model = _label("deep_summarize")

    # 4. Cross-check and write
    await say("Cross-checking findings and writing the report…")
    personal = await asyncio.to_thread(prompts.build_personalization, "research", question)
    system = (
        "You are a careful research analyst. Using ONLY the notes and the numbered verified sources below, write a "
        "precise Markdown report. Rules: cite claims "
        + ("as (Author, Year)" if author_year else "as [n]")
        + ". Label a claim Established only when at least two independent sources agree, Single study when only one "
        "supports it, and Contested when sources disagree. Never present a single-source claim as fact. Never invent "
        "sources, numbers or quotes. Say when evidence is a preprint (not peer reviewed), small, or indirect. "
        "Sections: ## In short; ## Evidence by question (one short block per sub-question with labelled, cited bullets); "
        "## Where sources agree or disagree; ## Confidence (High, Medium or Low, and why); ## Gaps and next steps; "
        f"## Sources (the numbered list, with DOI or link). Keep it under {words} words."
    )
    if personal:
        system += "\n\n" + personal
    sources_text = "\n".join(f"[{i}] {scholar.cite(p)}" for i, p in enumerate(papers, 1))
    report = await providers.complete_once(
        [
            {"role": "system", "content": system},
            {"role": "user", "content": f"Research question: {question}\n\nNotes:\n{notes_text}\n\nVerified sources:\n{sources_text}"},
        ],
        kind="deep_synthesize", max_tokens=2400,
    )
    await asyncio.to_thread(_save_report, rid, report)
    await asyncio.to_thread(
        notify.emit, "research", "Deep research finished",
        f"{len(papers)} papers read across {len(subs)} sub-questions. Open the Research desk.", "#research", "success",
        f"deep:{rid}:{db.now_iso()[:16]}",
    )
    return {
        "report": report,
        "papers": len(papers),
        "subquestions": [s["q"] for s in subs],
        "models": {"plan": plan_model, "read": read_model, "write": _label("deep_synthesize")},
    }


def _save_report(rid: str, report: str) -> None:
    now = db.now_iso()
    with db.get_conn() as conn:
        conn.execute(
            "UPDATE research_items SET report = ?, report_at = ?, status = 'ready', updated_at = ? WHERE id = ?",
            (report, now, now, rid),
        )
