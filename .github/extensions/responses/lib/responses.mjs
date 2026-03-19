import { randomUUID } from "node:crypto";

/**
 * Translates between OpenAI Responses API format and the Copilot session.
 *
 * Supports:
 *   - POST /v1/responses  (LRO — returns 202 Accepted)
 *   - Normalizes input (string or conversation array) to a prompt string
 *   - Wraps agent output in the OpenAI response envelope
 */

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function responseId() {
  return `resp_${randomUUID().replace(/-/g, "")}`;
}

function messageId() {
  return `msg_${randomUUID().replace(/-/g, "")}`;
}

function nowUnix() {
  return Math.floor(Date.now() / 1000);
}

/**
 * Normalize the `input` field into a plain prompt string.
 * Accepts:
 *   - string
 *   - array of { role, content } conversation items (takes the last user message)
 */
export function normalizeInput(input, instructions) {
  let prompt = "";

  if (typeof input === "string") {
    prompt = input;
  } else if (Array.isArray(input)) {
    // Collect user messages; use the last one as the prompt
    const parts = [];
    for (const item of input) {
      if (typeof item === "string") {
        parts.push(item);
      } else if (item.content) {
        const text =
          typeof item.content === "string"
            ? item.content
            : Array.isArray(item.content)
              ? item.content
                  .filter((c) => c.type === "input_text" || c.type === "text")
                  .map((c) => c.text)
                  .join("\n")
              : String(item.content);
        parts.push(text);
      }
    }
    prompt = parts.join("\n\n");
  }

  // Prepend instructions if provided
  if (instructions && typeof instructions === "string") {
    prompt = `[System instructions: ${instructions}]\n\n${prompt}`;
  }

  return prompt;
}

// ---------------------------------------------------------------------------
// Non-streaming response builder
// ---------------------------------------------------------------------------

/**
 * Build a complete OpenAI Responses API response object.
 */
export function buildResponse(content, opts = {}) {
  const id = opts.id || responseId();
  const model = opts.model || "copilot-agent";

  return {
    id,
    object: "response",
    created_at: nowUnix(),
    status: "completed",
    model,
    output: [
      {
        type: "message",
        id: messageId(),
        status: "completed",
        role: "assistant",
        content: [
          {
            type: "output_text",
            text: content,
          },
        ],
      },
    ],
    output_text: content,
    parallel_tool_calls: false,
    previous_response_id: opts.previousResponseId || null,
    reasoning: null,
    store: false,
    temperature: opts.temperature ?? 1.0,
    text: { format: { type: "text" } },
    tool_choice: "auto",
    tools: [],
    top_p: 1.0,
    usage: null,
    metadata: opts.metadata || {},
  };
}

// ---------------------------------------------------------------------------
// LRO (Long Running Operation) response builder
// ---------------------------------------------------------------------------

/**
 * Build a 202 Accepted response for an LRO request.
 */
export function build202Response(jobId, feedUrl, jobUrl) {
  return {
    id: jobId,
    object: "response",
    created_at: nowUnix(),
    status: "pending",
    feed_url: feedUrl,
    job_url: jobUrl,
  };
}
