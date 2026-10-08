// ---------------------------------------------------------------------------
// Ollama embeddings — used only by coach memory / RAG (spec 007).
//
// The chat backend was consolidated into `./backends.ts` (a single
// OpenAI-compatible client), so Ollama here survives solely to embed history
// summaries for retrieval. That is local-first and independent of the chat
// provider the user chose.
// ---------------------------------------------------------------------------

export interface OllamaEmbedOptions {
  /** Embedding model tag. Default OLLAMA_EMBED_MODEL or "nomic-embed-text". */
  model?: string;
  /** Fetch timeout in milliseconds (default 30 000). */
  timeoutMs?: number;
}

/**
 * Embed a single piece of text via a local Ollama instance and return the
 * embedding vector, or `null` if embeddings are unavailable (no server, model
 * not pulled, request failed). Callers MUST treat `null` as "memory disabled"
 * and degrade gracefully — never throw the coach turn on an embedding miss.
 *
 * Uses one model only: vectors from different models have different
 * dimensions and live in different spaces, so mixing them (the old fallback
 * to the chat model) left stored summaries unmatchable.
 *
 * Environment variables:
 *   OLLAMA_URL         – base URL  (default http://localhost:11434)
 *   OLLAMA_EMBED_MODEL – embed model tag (default nomic-embed-text)
 */
export async function ollamaEmbed(
  text: string,
  options?: OllamaEmbedOptions,
): Promise<number[] | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const url = process.env.OLLAMA_URL?.trim() || "http://localhost:11434";
  const model =
    options?.model ?? process.env.OLLAMA_EMBED_MODEL ?? "nomic-embed-text";
  const timeoutMs = options?.timeoutMs ?? 30_000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${url}/api/embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({ model, prompt: trimmed }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { embedding?: number[] };
    if (Array.isArray(data.embedding) && data.embedding.length > 0) {
      return data.embedding;
    }
  } catch {
    // Unreachable server or aborted request: memory is simply off this turn.
  } finally {
    clearTimeout(timer);
  }
  return null;
}
