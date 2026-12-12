import os
import threading
from typing import List, Dict, Any, Optional, Set

from backend.services.gemini_client import get_genai

WORKSPACE_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROMA_PATH = os.path.join(WORKSPACE_ROOT, "chroma_data")

_chroma_lock = threading.Lock()
_chroma_client: Optional[Any] = None
_chroma_collection: Optional[Any] = None
_demo_bootstrap_checked: bool = False


def _ensure_demo_docs_ingested(collection: Any) -> None:
    """Lazily auto-ingest sample demo PDFs into ChromaDB on first vector request if empty."""
    global _demo_bootstrap_checked
    if _demo_bootstrap_checked:
        return
    _demo_bootstrap_checked = True
    try:
        if collection.count() > 0:
            return
        from backend.create_demo_docs import create_hr_leave_policy, create_remote_work_policy

        demo_dir = os.path.join(os.path.dirname(__file__), "demo_docs")
        os.makedirs(demo_dir, exist_ok=True)
        pdf_hr = os.path.join(demo_dir, "HR_Leave_Policy.pdf")
        pdf_remote = os.path.join(demo_dir, "Remote_Work_Policy.pdf")
        if not os.path.exists(pdf_hr):
            create_hr_leave_policy(pdf_hr)
        if not os.path.exists(pdf_remote):
            create_remote_work_policy(pdf_remote)
        c1 = ingest_pdf(pdf_hr, "HR_Leave_Policy.pdf", org_id=1)
        c2 = ingest_pdf(pdf_remote, "Remote_Work_Policy.pdf", org_id=1)
        print(f"Lazy-ingested HR_Leave_Policy ({c1} chunks) and Remote_Work_Policy ({c2} chunks)")
    except Exception as e:
        print(f"Lazy ChromaDB demo ingestion warning: {e}")


def get_chroma_collection(ensure_demo: bool = True) -> Any:
    """Lazily initialize ChromaDB client and collection on first RAG/Brain/Assistant request."""
    global _chroma_client, _chroma_collection
    if _chroma_collection is not None:
        if ensure_demo and not _demo_bootstrap_checked:
            with _chroma_lock:
                _ensure_demo_docs_ingested(_chroma_collection)
        return _chroma_collection

    with _chroma_lock:
        if _chroma_collection is None:
            import chromadb
            from chromadb.utils.embedding_functions import ONNXMiniLM_L6_V2

            os.makedirs(CHROMA_PATH, exist_ok=True)
            onnx_cache_dir = os.path.join(CHROMA_PATH, "onnx_cache")
            if os.path.exists(onnx_cache_dir):
                ONNXMiniLM_L6_V2.DOWNLOAD_PATH = onnx_cache_dir

            _chroma_client = chromadb.PersistentClient(path=CHROMA_PATH)
            _chroma_collection = _chroma_client.get_or_create_collection(
                name="smartcorp_docs",
                metadata={"hnsw:space": "cosine"},
            )
        if ensure_demo and not _demo_bootstrap_checked:
            _ensure_demo_docs_ingested(_chroma_collection)
        return _chroma_collection


def _chunk_and_upsert(
    pages: List[tuple],
    filename: str,
    org_id: int,
    access_level: str = "all",
) -> int:
    documents: List[str] = []
    metadatas: List[Dict[str, Any]] = []
    ids: List[str] = []

    chunk_size = 500
    overlap = 50
    step = chunk_size - overlap
    clean_acl = (access_level or "all").lower()

    for page_idx, raw_text in pages:
        clean_text = (raw_text or "").strip()
        if not clean_text:
            continue
        start = 0
        chunk_num = 0
        while start < len(clean_text):
            end = min(start + chunk_size, len(clean_text))
            chunk = clean_text[start:end].strip()
            if chunk:
                chunk_id = f"org_{org_id}_{filename}_p{page_idx}_c{chunk_num}"
                ids.append(chunk_id)
                documents.append(chunk)
                metadatas.append({
                    "org_id": int(org_id),
                    "filename": filename,
                    "page": int(page_idx),
                    "access_level": clean_acl,
                })
                chunk_num += 1
            if end == len(clean_text):
                break
            start += step

    if ids:
        collection = get_chroma_collection(ensure_demo=False)
        collection.upsert(ids=ids, documents=documents, metadatas=metadatas)
    return len(ids)


def ingest_pdf(file_path: str, filename: str, org_id: int, access_level: str = "all") -> int:
    if not os.path.exists(file_path):
        raise FileNotFoundError(f"PDF file not found: {file_path}")
    import pypdf

    reader = pypdf.PdfReader(file_path)
    pages = [(idx, page.extract_text() or "") for idx, page in enumerate(reader.pages, start=1)]
    return _chunk_and_upsert(pages, filename, org_id, access_level=access_level)


def ingest_text_file(file_path: str, filename: str, org_id: int, access_level: str = "all") -> int:
    if not os.path.exists(file_path):
        raise FileNotFoundError(f"Text file not found: {file_path}")
    with open(file_path, "r", encoding="utf-8", errors="replace") as f:
        text = f.read()
    # Split into virtual pages of ~2200 chars for citation alignment
    page_len = 2200
    pages = [
        (i + 1, text[i * page_len:(i + 1) * page_len])
        for i in range(max(1, (len(text) + page_len - 1) // page_len))
    ]
    return _chunk_and_upsert(pages, filename, org_id, access_level=access_level)


def delete_document_chunks(filename: str, org_id: int) -> None:
    try:
        collection = get_chroma_collection(ensure_demo=False)
        collection.delete(where={"$and": [{"org_id": int(org_id)}, {"filename": filename}]})
    except Exception as e:
        print(f"ChromaDB delete chunks warning: {e}")


def get_indexed_documents_count(org_id: int) -> int:
    try:
        collection = get_chroma_collection(ensure_demo=False)
        results = collection.get(where={"org_id": int(org_id)})
        return len(results.get("ids", []))
    except Exception:
        return 0


def generate_grounded_answer_fallback(question: str, citations: List[Dict[str, Any]]) -> str:
    if not citations:
        return "Insufficient evidence in uploaded documents."
    snippets = []
    for c in citations[:3]:
        fn = c["filename"]
        pg = c["page"]
        text_snippet = c["excerpt"].replace("\n", " ").strip()
        if len(text_snippet) > 180:
            text_snippet = text_snippet[:177] + "..."
        snippets.append(f"- {text_snippet} [{fn}, Page {pg}]")
    return "According to SmartCorp policy documentation:\n\n" + "\n\n".join(snippets)


def _allowed_acl_levels_for_role(role: Optional[str]) -> Optional[List[str]]:
    if not role:
        return None
    r = role.strip()
    if r == "Admin":
        return ["all", "managers", "management", "hr_admin", "hr_only", "admin_only"]
    if r == "Manager":
        return ["all", "managers", "management"]
    if r == "HR":
        return ["all", "hr_admin", "hr_only"]
    return ["all"]


def ask_knowledge_base(
    question: str,
    org_id: int,
    allowed_filenames: Optional[Set[str]] = None,
    user_role: Optional[str] = None,
) -> Dict[str, Any]:
    clean_question = question.strip()
    if not clean_question:
        return {
            "answer": "Please ask a specific question regarding company policies.",
            "citations": [],
        }

    # Build strict tenant + access-level filter before chunks reach Gemini
    where_filters: List[Dict[str, Any]] = [{"org_id": int(org_id)}]
    if allowed_filenames is not None:
        if len(allowed_filenames) == 0:
            return {"answer": "Insufficient evidence in uploaded documents.", "citations": []}
        where_filters.append({"filename": {"$in": list(allowed_filenames)}})
    acl_levels = _allowed_acl_levels_for_role(user_role)
    if acl_levels is not None and allowed_filenames is None:
        where_filters.append({"access_level": {"$in": acl_levels}})
    where_clause: Dict[str, Any] = where_filters[0] if len(where_filters) == 1 else {"$and": where_filters}

    try:
        collection = get_chroma_collection(ensure_demo=True)
        results = collection.query(
            query_texts=[clean_question],
            n_results=4,
            where=where_clause,
        )
    except Exception as e:
        print(f"ChromaDB query error: {e}")
        return {"answer": "Insufficient evidence in uploaded documents.", "citations": []}

    docs = results.get("documents", [[]])[0] if results else []
    metas = results.get("metadatas", [[]])[0] if results else []
    ids = results.get("ids", [[]])[0] if results else []
    distances = results.get("distances", [[]])[0] if results else []

    if not docs:
        return {"answer": "Insufficient evidence in uploaded documents.", "citations": []}

    if distances and distances[0] > 0.85:
        return {"answer": "Insufficient evidence in uploaded documents.", "citations": []}

    citations: List[Dict[str, Any]] = []
    context_chunks = []
    for doc_id, meta, doc_text in zip(ids, metas, docs):
        fn = meta.get("filename", "Unknown")
        if allowed_filenames is not None and fn not in allowed_filenames:
            continue
        pg = meta.get("page", 1)
        acl = meta.get("access_level", "all")
        citations.append({"id": doc_id, "filename": fn, "page": pg, "excerpt": doc_text, "access_level": acl})
        context_chunks.append(f"--- Document: {fn} (Page {pg}) ---\n{doc_text}")

    if not citations:
        return {"answer": "Insufficient evidence in uploaded documents.", "citations": []}

    context_str = "\n\n".join(context_chunks)
    system_prompt = (
        "You are the SmartCorp AI Enterprise Grounded Knowledge Assistant. "
        "Your task is to answer employee questions strictly and faithfully using ONLY the provided excerpts from official company policies.\n\n"
        "Rules:\n"
        "1. Answer ONLY using the facts present in the excerpts below.\n"
        "2. If the excerpts do not contain sufficient evidence to answer the question, respond with EXACTLY:\n"
        "'Insufficient evidence in uploaded documents.'\n"
        "3. Every factual claim MUST be followed by an inline citation formatted exactly as [Filename, Page X] (for example: [HR_Leave_Policy.pdf, Page 1]).\n"
        "4. Keep your answer crisp, professional, and structured with concise bullet points where appropriate.\n"
        "5. Do NOT speculate, generalize, or import outside policies not present in the excerpts.\n\n"
        f"Context Excerpts:\n{context_str}\n\n"
        f"Employee Question: {clean_question}\n\n"
        "Grounded Answer:"
    )

    answer_text = None
    genai = get_genai()
    if genai:
        try:
            for m_name in ("gemini-2.5-flash", "gemini-2.0-flash"):
                try:
                    model = genai.GenerativeModel(m_name)
                    response = model.generate_content(
                        system_prompt,
                        generation_config=genai.types.GenerationConfig(
                            temperature=0.1,
                            max_output_tokens=800,
                        ),
                        request_options={"timeout": 6},
                    )
                    if response and response.text:
                        answer_text = response.text.strip()
                        break
                except Exception:
                    continue
        except Exception as e:
            print(f"Gemini response unavailable: {e}")

    if not answer_text:
        answer_text = generate_grounded_answer_fallback(clean_question, citations)

    if "Insufficient evidence in uploaded documents." in answer_text:
        return {"answer": "Insufficient evidence in uploaded documents.", "citations": []}

    return {"answer": answer_text, "citations": citations}


def search_knowledge_chunks(
    query: str,
    org_id: int,
    n_results: int = 6,
    allowed_filenames: Optional[Set[str]] = None,
) -> List[Dict[str, Any]]:
    clean_q = query.strip()
    if not clean_q:
        return []

    where_clause: Dict[str, Any] = {"org_id": int(org_id)}
    if allowed_filenames is not None:
        if len(allowed_filenames) == 0:
            return []
        where_clause = {
            "$and": [
                {"org_id": int(org_id)},
                {"filename": {"$in": list(allowed_filenames)}},
            ]
        }

    try:
        collection = get_chroma_collection(ensure_demo=True)
        results = collection.query(
            query_texts=[clean_q],
            n_results=n_results,
            where=where_clause,
        )
    except Exception as e:
        print(f"ChromaDB search error: {e}")
        return []

    docs = results.get("documents", [[]])[0] if results else []
    metas = results.get("metadatas", [[]])[0] if results else []
    ids = results.get("ids", [[]])[0] if results else []
    distances = results.get("distances", [[]])[0] if results else []

    matches: List[Dict[str, Any]] = []
    for idx, (doc_id, meta, doc_text) in enumerate(zip(ids, metas, docs)):
        fn = meta.get("filename", "Unknown")
        if allowed_filenames is not None and fn not in allowed_filenames:
            continue
        dist = float(distances[idx]) if idx < len(distances) else 1.0
        if dist > 0.9:
            continue
        score = max(0.0, min(1.0, round(1.0 - dist, 2)))
        matches.append({
            "id": doc_id,
            "filename": fn,
            "page": int(meta.get("page", 1)),
            "excerpt": doc_text,
            "relevance": score,
        })
    return matches


def get_document_pages_from_store(filename: str, org_id: int, file_path: Optional[str] = None) -> List[Dict[str, Any]]:
    if file_path and os.path.exists(file_path):
        try:
            if file_path.lower().endswith(".pdf"):
                import pypdf

                reader = pypdf.PdfReader(file_path)
                pages = []
                for page_idx, page in enumerate(reader.pages, start=1):
                    txt = (page.extract_text() or "").strip()
                    if txt:
                        pages.append({"page": page_idx, "content": txt})
                if pages:
                    return pages
            else:
                with open(file_path, "r", encoding="utf-8", errors="replace") as f:
                    txt = f.read().strip()
                if txt:
                    return [{"page": 1, "content": txt}]
        except Exception as e:
            print(f"Direct document read fallback to ChromaDB: {e}")

    try:
        collection = get_chroma_collection(ensure_demo=True)
        results = collection.get(
            where={"$and": [{"org_id": int(org_id)}, {"filename": filename}]}
        )
        docs = results.get("documents", []) or []
        metas = results.get("metadatas", []) or []
        page_map: Dict[int, List[str]] = {}
        for doc_text, meta in zip(docs, metas):
            pg = int((meta or {}).get("page", 1))
            page_map.setdefault(pg, []).append(doc_text.strip())
        return [
            {"page": pg, "content": "\n\n".join(chunks)}
            for pg, chunks in sorted(page_map.items())
        ]
    except Exception as e:
        print(f"ChromaDB get document pages error: {e}")
        return []


def summarize_document(filename: str, title: str, org_id: int, file_path: Optional[str] = None) -> str:
    pages = get_document_pages_from_store(filename=filename, org_id=org_id, file_path=file_path)
    if not pages:
        return "No indexed text is currently available to summarize for this document."

    combined = "\n\n".join(f"[Page {p['page']}]\n{p['content']}" for p in pages[:6])
    if len(combined) > 7000:
        combined = combined[:7000]

    prompt = (
        f"You are SmartCorp Company Brain. Summarize the official company document '{title}' ({filename}) "
        "in 4-6 concise, structured bullet points using ONLY the provided text. "
        "Include page references like [Page X] where helpful.\n\n"
        f"Document Content:\n{combined}\n\nSummary:"
    )

    genai = get_genai()
    if genai:
        try:
            for model_name in ("gemini-2.5-flash", "gemini-2.0-flash"):
                try:
                    model = genai.GenerativeModel(model_name)
                    response = model.generate_content(
                        prompt,
                        generation_config=genai.types.GenerationConfig(
                            temperature=0.1,
                            max_output_tokens=600,
                        ),
                        request_options={"timeout": 8},
                    )
                    if response and response.text:
                        return response.text.strip()
                except Exception:
                    continue
        except Exception as e:
            print(f"Document summarize Gemini warning: {e}")

    bullets = []
    for p in pages[:5]:
        snippet = p["content"].replace("\n", " ").strip()
        if len(snippet) > 200:
            snippet = snippet[:197] + "..."
        bullets.append(f"- {snippet} [Page {p['page']}]")
    return f"Executive Summary of {title}:\n\n" + "\n".join(bullets)
