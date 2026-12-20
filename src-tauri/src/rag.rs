use crate::models::{ChunkDoc, EmbeddingSettings, Memory, SearchHit, Settings, VaultData};
use crate::util::truncate_chars;
use anyhow::{anyhow, Context, Result};
use serde_json::Value;
use std::collections::HashSet;
use std::time::Duration;

pub const LOCAL_DIM: usize = 384;

const STOP_WORDS: &[&str] = &[
    "the", "and", "for", "are", "but", "not", "you", "all", "any", "can", "had", "her", "was", "one", "our", "out", "has",
    "his", "how", "its", "may", "new", "now", "old", "see", "two", "way", "who", "did", "get", "let", "put", "say", "she",
    "too", "use", "with", "this", "that", "from", "they", "will", "would", "there", "their", "what", "about", "which",
    "when", "make", "like", "into", "than", "then", "them", "these", "some", "could", "should", "have", "been", "were",
    "does", "doing", "done", "your", "yours", "also", "just", "more", "most", "very", "such", "only", "over", "under",
    "between", "after", "before", "while", "where", "why", "how", "here", "each", "other", "into", "onto", "upon", "of",
    "to", "in", "on", "at", "by", "as", "is", "it", "be", "or", "an", "a", "if", "we", "he", "she", "i", "me", "my", "do",
    "so", "no", "up", "go", "am", "pm", "via", "per", "vs",
];

fn fnv1a(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in bytes {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn raw_tokens(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut prev_lower = false;
    for ch in text.chars() {
        if ch.is_alphanumeric() {
            if ch.is_uppercase() && prev_lower && current.len() >= 2 {
                out.push(std::mem::take(&mut current));
            }
            current.extend(ch.to_lowercase());
            prev_lower = ch.is_lowercase() || ch.is_numeric();
        } else {
            if !current.is_empty() {
                out.push(std::mem::take(&mut current));
            }
            prev_lower = false;
        }
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

fn meaningful_tokens(text: &str) -> Vec<String> {
    raw_tokens(text)
        .into_iter()
        .filter(|t| t.chars().count() >= 2 && !STOP_WORDS.contains(&t.as_str()))
        .collect()
}

/// Offline concept-hash embedding. It projects tokens, token bigrams and character trigrams
/// into a fixed 384-dimensional signed vector. Deterministic, no model download, no network.
pub fn local_embed(text: &str) -> Vec<f32> {
    let mut vec = vec![0f32; LOCAL_DIM];
    let tokens = meaningful_tokens(text);
    if tokens.is_empty() {
        // Fall back to raw tokens so very short queries still produce a vector.
        for token in raw_tokens(text) {
            let h = fnv1a(token.as_bytes());
            let idx = (h as usize) % LOCAL_DIM;
            let sign = if (h >> 63) & 1 == 0 { 1.0 } else { -1.0 };
            vec[idx] += sign;
        }
        normalize(&mut vec);
        return vec;
    }
    let mut counts: std::collections::HashMap<&str, f32> = std::collections::HashMap::new();
    for token in &tokens {
        *counts.entry(token.as_str()).or_insert(0.0) += 1.0;
    }
    let mut add = |key: &str, weight: f32| {
        let h = fnv1a(key.as_bytes());
        let idx = (h as usize) % LOCAL_DIM;
        let sign = if (h >> 63) & 1 == 0 { 1.0 } else { -1.0 };
        vec[idx] += sign * weight;
    };
    for (token, tf) in &counts {
        add(token, 1.0 + tf.ln_1p());
        // Morphological / partial-match signal: character trigrams.
        let chars: Vec<char> = token.chars().collect();
        if chars.len() >= 4 {
            let mut grams: HashSet<String> = HashSet::new();
            for win in chars.windows(3) {
                grams.insert(win.iter().collect::<String>());
            }
            let gram_weight = 0.32 / (1.0 + (grams.len() as f32).sqrt() * 0.15);
            for gram in grams {
                add(&format!("~{gram}"), gram_weight);
            }
        }
    }
    // Word bigrams add a little word-order context.
    for pair in tokens.windows(2) {
        add(&format!("{}_{}", pair[0], pair[1]), 0.55);
    }
    normalize(&mut vec);
    vec
}

fn normalize(vec: &mut [f32]) {
    let norm = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 1e-12 {
        for v in vec.iter_mut() {
            *v /= norm;
        }
    }
}

pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.is_empty() || b.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let mut dot = 0f32;
    let mut na = 0f32;
    let mut nb = 0f32;
    for i in 0..a.len() {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    let denom = na.sqrt() * nb.sqrt();
    if denom <= 1e-12 {
        0.0
    } else {
        dot / denom
    }
}

pub fn lexical_score(query: &str, text: &str) -> f32 {
    let q: HashSet<String> = meaningful_tokens(query).into_iter().collect();
    if q.is_empty() {
        return 0.0;
    }
    let lower = text.to_lowercase();
    let mut hits = 0usize;
    for term in &q {
        if lower.contains(term.as_str()) {
            hits += 1;
        }
    }
    let coverage = hits as f32 / q.len() as f32;
    // Small bonus for exact query phrase.
    let phrase = query.trim().to_lowercase();
    let phrase_bonus = if phrase.len() >= 6 && lower.contains(&phrase) { 0.12 } else { 0.0 };
    (coverage + phrase_bonus).min(1.0)
}

/// Call an Ollama-compatible embedding endpoint. Returns an empty error when unavailable.
pub fn ollama_embed(settings: &EmbeddingSettings, text: &str) -> Result<Vec<f32>> {
    let base = settings.ollama_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err(anyhow!("Ollama URL is empty."));
    }
    let url = format!("{base}/api/embeddings");
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(25)).build();
    let body = serde_json::json!({ "model": settings.ollama_model, "prompt": truncate_chars(text, 8000) });
    let value: Value = agent
        .post(&url)
        .send_json(body)
        .with_context(|| format!("Ollama embedding request failed ({url})"))?
        .into_json()
        .context("Ollama returned an invalid embedding response")?;
    let embedding = value
        .get("embedding")
        .and_then(|v| v.as_array())
        .ok_or_else(|| anyhow!("Ollama response did not contain an embedding. Is model '{}' pulled?", settings.ollama_model))?;
    let vec: Vec<f32> = embedding.iter().filter_map(|v| v.as_f64().map(|f| f as f32)).collect();
    if vec.is_empty() {
        return Err(anyhow!("Ollama returned an empty embedding."));
    }
    Ok(vec)
}

/// Compute local + remote embeddings for a piece of text. Falls back to local vectors when
/// Ollama is requested but unavailable.
pub fn embed_for(settings: &EmbeddingSettings, text: &str, allow_remote: bool) -> (Vec<f32>, Vec<f32>, String) {
    let local = local_embed(text);
    if allow_remote && settings.engine == "ollama" {
        if let Ok(remote) = ollama_embed(settings, text) {
            return (remote, local, "ollama".into());
        }
    }
    (local.clone(), local, "local".into())
}

/// Split text into overlapping line-aware chunks for indexing.
#[derive(Clone, Debug)]
pub struct TextChunk {
    pub text: String,
    pub start_line: usize,
    pub end_line: usize,
}

pub fn chunk_text(content: &str, max_chars: usize) -> Vec<TextChunk> {
    let lines: Vec<&str> = content.lines().collect();
    if lines.is_empty() {
        return Vec::new();
    }
    let max_chars = max_chars.max(300);
    let mut chunks = Vec::new();
    let mut start = 0usize;
    while start < lines.len() {
        let mut end = start;
        let mut size = 0usize;
        while end < lines.len() {
            let line_len = lines[end].chars().count() + 1;
            if size > 0 && size + line_len > max_chars {
                break;
            }
            size += line_len;
            end += 1;
            if size >= max_chars {
                break;
            }
        }
        if end == start {
            end = start + 1;
        }
        let text = lines[start..end].join("\n");
        if !text.trim().is_empty() {
            chunks.push(TextChunk { text, start_line: start + 1, end_line: end });
        }
        if end >= lines.len() {
            break;
        }
        // Two-line overlap keeps sentences and code blocks connected across chunks.
        start = end.saturating_sub(2).max(start + 1);
    }
    chunks
}

#[derive(Clone, Debug)]
pub struct Retrieved {
    pub kind: String,
    pub id: String,
    pub title: String,
    pub location: String,
    pub workspace_path: Option<String>,
    pub folder: String,
    pub content: String,
    pub snippet: String,
    pub score: f32,
    pub tags: Vec<String>,
    pub created_at: String,
    pub memory_id: Option<String>,
}

fn snippet_for(content: &str, query: &str, max: usize) -> String {
    let clean: String = content.split_whitespace().collect::<Vec<_>>().join(" ");
    let lower = clean.to_lowercase();
    let terms = meaningful_tokens(query);
    let mut best_pos: Option<usize> = None;
    for term in &terms {
        if let Some(byte_idx) = lower.find(term.as_str()) {
            let char_idx = lower[..byte_idx].chars().count();
            let start = char_idx.saturating_sub(max / 4);
            best_pos = Some(match best_pos {
                Some(prev) => prev.min(start),
                None => start,
            });
        }
    }
    let chars: Vec<char> = clean.chars().collect();
    let start = best_pos.unwrap_or(0).min(chars.len().saturating_sub(1).max(0));
    let end = (start + max).min(chars.len());
    let mut snippet: String = chars[start..end].iter().collect();
    if start > 0 {
        snippet.insert_str(0, "…");
    }
    if end < chars.len() {
        snippet.push('…');
    }
    snippet
}

fn vector_similarity(
    query_local: &[f32],
    query_remote: Option<&[f32]>,
    embedding: &[f32],
    local_embedding: &[f32],
    embed_engine: &str,
    fallback_text: &str,
) -> f32 {
    if embed_engine == "ollama" {
        if let Some(qr) = query_remote {
            if !embedding.is_empty() && qr.len() == embedding.len() {
                return cosine(qr, embedding).max(0.0);
            }
        }
    }
    if !local_embedding.is_empty() && query_local.len() == local_embedding.len() {
        return cosine(query_local, local_embedding).max(0.0);
    }
    let computed = local_embed(fallback_text);
    cosine(query_local, &computed).max(0.0)
}

/// Retrieval weights learned online from user feedback (ML pipeline). Defaults match the classic blend.
#[derive(Clone, Debug)]
pub struct RetrievalTuning {
    pub vector_weight: f32,
    pub keyword_weight: f32,
    pub memory_boost: f32,
    pub path_weights: std::collections::BTreeMap<String, f32>,
    pub tag_weights: std::collections::BTreeMap<String, f32>,
}

impl Default for RetrievalTuning {
    fn default() -> Self {
        Self { vector_weight: 0.62, keyword_weight: 0.38, memory_boost: 0.06, path_weights: Default::default(), tag_weights: Default::default() }
    }
}

impl RetrievalTuning {
    pub fn from_ml(ml: &crate::models::MlState) -> Self {
        if ml.version == 0 {
            return Self::default();
        }
        Self {
            vector_weight: ml.vector_weight.clamp(0.35, 0.85),
            keyword_weight: ml.keyword_weight.clamp(0.15, 0.65),
            memory_boost: ml.memory_boost.clamp(0.0, 0.15),
            path_weights: ml.path_weights.clone(),
            tag_weights: ml.tag_weights.clone(),
        }
    }
}

/// Hybrid retrieval over indexed chunks and memories, tuned by the on-device learning pipeline.
pub fn retrieve(
    vault: &VaultData,
    settings: &Settings,
    query: &str,
    limit_docs: usize,
    limit_memories: usize,
    workspace_filter: Option<&str>,
) -> Vec<Retrieved> {
    retrieve_tuned(vault, settings, query, limit_docs, limit_memories, workspace_filter, &RetrievalTuning::from_ml(&vault.ml))
}

/// Hybrid retrieval over indexed chunks and memories. Vector similarity + lexical coverage.
pub fn retrieve_tuned(
    vault: &VaultData,
    settings: &Settings,
    query: &str,
    limit_docs: usize,
    limit_memories: usize,
    workspace_filter: Option<&str>,
    tuning: &RetrievalTuning,
) -> Vec<Retrieved> {
    let query = query.trim();
    if query.is_empty() {
        return Vec::new();
    }
    let query_local = local_embed(query);
    let query_remote = if settings.embedding.engine == "ollama" {
        ollama_embed(&settings.embedding, query).ok()
    } else {
        None
    };
    let query_lower = query.to_lowercase();
    let mut docs: Vec<Retrieved> = Vec::new();
    for chunk in &vault.chunks {
        if let Some(filter) = workspace_filter {
            if !filter.is_empty() && chunk.workspace_path != filter {
                continue;
            }
        }
        let vector = vector_similarity(
            &query_local,
            query_remote.as_deref(),
            &chunk.embedding,
            &chunk.local_embedding,
            &chunk.embed_engine,
            &chunk.content,
        );
        let haystack = format!("{}\n{}\n{}", chunk.rel_path, chunk.title, chunk.content);
        let lexical = lexical_score(query, &haystack);
        let path_bonus = if chunk.rel_path.to_lowercase().contains(&query_lower) || chunk.title.to_lowercase().contains(&query_lower) {
            0.18
        } else {
            0.0
        };
        let learned_path_boost = tuning.path_weights.get(&chunk.rel_path).copied().unwrap_or(0.0) * 0.12;
        let score = (tuning.vector_weight * vector + tuning.keyword_weight * lexical + path_bonus + learned_path_boost).max(0.0);
        if score <= 0.001 {
            continue;
        }
        let chunk_id = chunk.id.clone();
        docs.push(Retrieved {
            kind: "doc".into(),
            id: chunk_id,
            title: chunk.title.clone(),
            location: chunk.rel_path.clone(),
            workspace_path: Some(chunk.workspace_path.clone()),
            folder: chunk.folder.clone(),
            content: chunk.content.clone(),
            snippet: snippet_for(&chunk.content, query, 260),
            score,
            tags: Vec::new(),
            created_at: chunk.updated_at.clone(),
            memory_id: None,
        });
    }
    docs.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    docs.truncate(limit_docs);

    let mut memories: Vec<Retrieved> = Vec::new();
    for memory in &vault.memories {
        if let Some(filter) = workspace_filter {
            if !filter.is_empty() {
                if let Some(ws) = &memory.workspace_path {
                    if ws != filter && !ws.is_empty() {
                        continue;
                    }
                }
            }
        }
        let combined = format!("{}\n{}", memory.title, memory.content);
        let vector = vector_similarity(
            &query_local,
            query_remote.as_deref(),
            &memory.embedding,
            &memory.local_embedding,
            &memory.embed_engine,
            &combined,
        );
        let haystack = format!("{}\n{}\n{}", memory.title, memory.tags.join(" "), memory.content);
        let lexical = lexical_score(query, &haystack);
        let learned_tag_boost: f32 = memory.tags.iter().map(|t| tuning.tag_weights.get(t).copied().unwrap_or(0.0)).sum::<f32>() * 0.04;
        let score = (tuning.vector_weight * vector + tuning.keyword_weight * lexical + tuning.memory_boost + learned_tag_boost).max(0.0);
        if score <= 0.001 {
            continue;
        }
        memories.push(Retrieved {
            kind: "memory".into(),
            id: memory.id.clone(),
            title: memory.title.clone(),
            location: "Memory vault".into(),
            workspace_path: memory.workspace_path.clone(),
            folder: String::new(),
            content: memory.content.clone(),
            snippet: snippet_for(&memory.content, query, 260),
            score,
            tags: memory.tags.clone(),
            created_at: memory.updated_at.clone(),
            memory_id: Some(memory.id.clone()),
        });
    }
    memories.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    memories.truncate(limit_memories);

    // Rank documents and memories together by blended relevance (memories already carry a small boost).
    let mut out = memories;
    out.extend(docs);
    out.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    out
}

pub fn to_search_hits(items: Vec<Retrieved>, limit: usize) -> Vec<SearchHit> {
    items
        .into_iter()
        .take(limit)
        .map(|r| SearchHit {
            id: r.id,
            kind: r.kind,
            title: r.title,
            location: r.location,
            workspace_path: r.workspace_path,
            snippet: r.snippet,
            score: (r.score * 1000.0).round() / 1000.0,
            tags: r.tags,
            created_at: r.created_at,
        })
        .collect()
}

pub fn memory_embeddings(settings: &Settings, title: &str, content: &str) -> (Vec<f32>, Vec<f32>, String) {
    let combined = format!("{title}\n{content}");
    let allow_remote = settings.embedding.engine == "ollama";
    embed_for(&settings.embedding, &combined, allow_remote)
}

/// Re-embed all memories after the embedding engine changes so retrieval stays consistent.
pub fn reembed_memories(vault: &mut VaultData, settings: &Settings) {
    for memory in vault.memories.iter_mut() {
        let (remote, local, engine) = memory_embeddings(settings, &memory.title, &memory.content);
        memory.embedding = remote;
        memory.local_embedding = local;
        memory.embed_engine = engine;
    }
}

/// Build the context block and citation list for a chat turn.
pub fn build_chat_context(
    vault: &VaultData,
    settings: &Settings,
    query: &str,
    workspace_filter: Option<&str>,
) -> (String, Vec<crate::models::Citation>) {
    let hits = retrieve(vault, settings, query, 6, 4, workspace_filter);
    let mut context = String::new();
    let mut citations = Vec::new();
    let mut doc_index = 0usize;
    let mut mem_index = 0usize;
    let mut char_budget = 9000usize;
    for hit in hits {
        let (label, kind) = if hit.kind == "memory" {
            mem_index += 1;
            (format!("M{mem_index}"), "memory")
        } else {
            doc_index += 1;
            (format!("{doc_index}"), "doc")
        };
        let block = if kind == "memory" {
            format!("[{label}] Memory: {} (tags: {})\n{}\n\n", hit.title, hit.tags.join(", "), truncate_chars(&hit.content, 1400))
        } else {
            format!(
                "[{label}] File: {} (folder: {})\n{}\n\n",
                hit.location,
                if hit.folder.is_empty() { ".".into() } else { hit.folder.clone() },
                truncate_chars(&hit.content, 1500)
            )
        };
        if context.len() + block.len() > char_budget && !citations.is_empty() {
            continue;
        }
        char_budget = char_budget.saturating_sub(block.len());
        context.push_str(&block);
        citations.push(crate::models::Citation {
            label: if kind == "memory" { format!("[{label}]") } else { format!("[{label}]") },
            title: hit.title,
            path: if kind == "memory" { None } else { Some(hit.location) },
            kind: kind.into(),
            score: (hit.score * 1000.0).round() / 1000.0,
            memory_id: hit.memory_id,
        });
    }
    (context, citations)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ChunkDoc, Memory};

    fn settings() -> Settings {
        Settings::default()
    }

    fn sample_vault() -> VaultData {
        let s = settings();
        let mut vault = VaultData::default();
        let docs = [
            ("src/auth.rs", "Login handler", "fn login(user: &str) -> Token { verify_password(user); issue_jwt(user) } // JWT authentication and refresh token rotation"),
            ("docs/pricing.md", "Pricing", "The Ionity Fusion enterprise plan costs 900 AED per seat and includes MCP connectors and encrypted memory."),
            ("src/theme.css", "Theme", "Primary colour tokens: navy background, electric blue accent, off-white surfaces."),
        ];
        for (idx, (path, title, content)) in docs.iter().enumerate() {
            let (remote, local, engine) = embed_for(&s.embedding, content, false);
            vault.chunks.push(ChunkDoc {
                id: format!("c{idx}"),
                workspace_id: "ws".into(),
                workspace_path: "C:/work/demo".into(),
                rel_path: (*path).into(),
                folder: ".".into(),
                title: (*title).into(),
                content: (*content).into(),
                start_line: 1,
                end_line: 3,
                file_hash: format!("h{idx}"),
                updated_at: "now".into(),
                embedding: remote,
                local_embedding: local,
                embed_engine: engine,
            });
        }
        let (remote, local, engine) = memory_embeddings(&s, "Client preference", "The client prefers Afrikaans summaries and short bullet points.");
        vault.memories.push(Memory {
            id: "m1".into(),
            title: "Client preference".into(),
            content: "The client prefers Afrikaans summaries and short bullet points.".into(),
            tags: vec!["client".into()],
            embed_engine: engine,
            embedding: remote,
            local_embedding: local,
            ..Default::default()
        });
        vault
    }

    #[test]
    fn retrieval_ranks_relevant_documents_and_memories() {
        let vault = sample_vault();
        let s = settings();
        let hits = retrieve(&vault, &s, "how does JWT login authentication work?", 3, 2, None);
        assert!(!hits.is_empty());
        assert_eq!(hits[0].location, "src/auth.rs");
        let hits = retrieve(&vault, &s, "what language does the client prefer for summaries?", 3, 2, None);
        assert_eq!(hits[0].kind, "memory");
        assert_eq!(hits[0].memory_id.as_deref(), Some("m1"));
    }

    #[test]
    fn local_embeddings_are_deterministic_and_normalized() {
        let a = local_embed("encrypted memory vault with AES-256-GCM");
        let b = local_embed("encrypted memory vault with AES-256-GCM");
        assert_eq!(a, b);
        assert_eq!(a.len(), LOCAL_DIM);
        let norm = a.iter().map(|v| v * v).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-4);
        let c = local_embed("gardening and roses");
        assert!(cosine(&a, &b) > cosine(&a, &c));
    }

    #[test]
    fn chunks_cover_all_lines() {
        let text = (1..=200).map(|i| format!("line number {i} with some content padding padding padding")).collect::<Vec<_>>().join("\n");
        let chunks = chunk_text(&text, 700);
        assert!(chunks.len() > 3);
        assert_eq!(chunks[0].start_line, 1);
        assert_eq!(chunks.last().unwrap().end_line, 200);
        for pair in chunks.windows(2) {
            assert!(pair[1].start_line <= pair[0].end_line);
        }
    }
}
