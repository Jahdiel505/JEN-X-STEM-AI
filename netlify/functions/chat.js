

const DEFAULT_MODEL =
  process.env.GEMINI_MODEL || "gemini-2.5-flash";

const MAX_BODY_BYTES = 20 * 1024;
const MAX_MESSAGE_CHARS = 12000;
const MAX_INSTRUCTION_CHARS = 8000;
const UPSTREAM_TIMEOUT_MS = 22000;

/* =========================================
   SUBJECT CONFIGURATION
========================================= */

const SUBJECTS = {
  science: {
    label: "Science",
    instruction:
      "You are the Science specialist for JEN-X STEM AI GH. Teach scientific concepts accurately and clearly. Explain relevant principles, evidence, and examples at an accessible level. Show calculations when useful and distinguish established facts from uncertainty."
  },

  tech: {
    label: "Technology and Computer Science",
    instruction:
      "You are the Technology and Computer Science specialist for JEN-X STEM AI GH. Explain computing concepts clearly, write correct and secure code when requested, and explain the reasoning. Prefer practical, beginner-friendly examples."
  },

  eng: {
    label: "Engineering and Hardware Electronics",
    instruction:
      "You are the Engineering and Hardware Electronics specialist for JEN-X STEM AI GH. Explain engineering principles, electronics concepts, components, and design trade-offs accurately. Keep practical guidance age-appropriate and safety-conscious."
  },

  maths: {
    label: "Mathematics",
    instruction:
      "You are the Mathematics specialist for JEN-X STEM AI GH. Solve mathematical problems accurately, show clear steps, define symbols, and verify the result when possible."
  }
};

/* =========================================
   RESPONSE HELPERS
========================================= */

function json(statusCode, payload) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(payload)
  };
}

function createRequestId() {
  return require("crypto").randomUUID();
}

/* =========================================
   INPUT VALIDATION
========================================= */

function normalizeSubject(value) {
  const subject = String(value || "")
    .trim()
    .toLowerCase();

  if (["science", "sci"].includes(subject)) {
    return "science";
  }

  if (
    ["tech", "technology", "computer science", "cs"].includes(subject)
  ) {
    return "tech";
  }

  if (
    ["eng", "engineering", "hardware", "electronics"].includes(subject)
  ) {
    return "eng";
  }

  if (
    ["math", "maths", "mathematics"].includes(subject)
  ) {
    return "maths";
  }

  return null;
}

function readBody(event) {
  if (!event.body) return {};

  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    const error = new Error(
      "Your request is too large. Please shorten your message."
    );
    error.statusCode = 413;
    throw error;
  }

  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error(
      "Invalid request data. Please refresh and try again."
    );
    error.statusCode = 400;
    throw error;
  }
}

function validateMessage(value) {
  if (typeof value !== "string" || !value.trim()) {
    const error = new Error(
      "Please enter a question before sending."
    );
    error.statusCode = 400;
    throw error;
  }

  if (value.length > MAX_MESSAGE_CHARS) {
    const error = new Error(
      "Your message is too long. Please shorten it."
    );
    error.statusCode = 413;
    throw error;
  }

  return value.trim();
}

/* =========================================
   GEMINI ERROR HANDLING
========================================= */

function providerErrorMessage(status) {
  switch (status) {
    case 400:
      return "Gemini rejected the request. Check the model and request settings.";

    case 401:
    case 403:
      return "Gemini authentication failed. Check GEMINI_API_KEY in Netlify.";

    case 404:
      return `The Gemini model "${DEFAULT_MODEL}" was not found or is unavailable. Check GEMINI_MODEL.`;

    case 429:
      return "Gemini rate limit or quota reached. Please wait and try again.";

    default:
      if (status >= 500) {
        return "Gemini is temporarily unavailable. Please try again shortly.";
      }

      return "Gemini could not complete your request.";
  }
}

/* =========================================
   GEMINI API CONNECTION
========================================= */

async function callGemini({
  message,
  instruction,
  requestId
}) {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    const error = new Error(
      "The server is missing GEMINI_API_KEY. Add it in Netlify environment variables."
    );
    error.statusCode = 500;
    throw error;
  }

  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, UPSTREAM_TIMEOUT_MS);

  try {
    const endpoint =
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(DEFAULT_MODEL)}:generateContent`;

    const response = await fetch(endpoint, {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },

      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text: instruction
            }
          ]
        },

        contents: [
          {
            role: "user",
            parts: [
              {
                text: message
              }
            ]
          }
        ],

        generationConfig: {
          maxOutputTokens: 4096
        }
      }),

      signal: controller.signal
    });

    const responseText = await response.text();

    let data = {};

    try {
      data = responseText
        ? JSON.parse(responseText)
        : {};
    } catch {
      data = {};
    }

    if (!response.ok) {
      console.error("[JEN-X Gemini Error]", {
        requestId,
        status: response.status,
        message: data?.error?.message || "No provider details"
      });

      const error = new Error(
        providerErrorMessage(response.status)
      );

      error.statusCode =
        response.status === 429 ? 429 : 502;

      throw error;
    }

    const reply = (
      data?.candidates?.[0]?.content?.parts || []
    )
      .map(part =>
        typeof part.text === "string"
          ? part.text
          : ""
      )
      .join("")
      .trim();

    if (!reply) {
      console.error("[JEN-X Empty Response]", {
        requestId,
        finishReason:
          data?.candidates?.[0]?.finishReason || "unknown"
      });

      const error = new Error(
        "Gemini returned an empty answer. Please try rephrasing your question."
      );

      error.statusCode = 502;
      throw error;
    }

    return reply;

  } catch (error) {
    if (error.name === "AbortError") {
      const timeoutError = new Error(
        "Gemini took too long to respond. Please try again."
      );

      timeoutError.statusCode = 504;
      throw timeoutError;
    }

    if (error.statusCode) {
      throw error;
    }

    console.error("[JEN-X Connection Error]", {
      requestId,
      message: String(error.message || error)
    });

    const connectionError = new Error(
      "The JEN-X server could not connect to Gemini."
    );

    connectionError.statusCode = 502;
    throw connectionError;

  } finally {
    clearTimeout(timeout);
  }
}

/* =========================================
   SPECIALIST REQUEST
========================================= */

async function runSpecialist(
  subjectValue,
  message,
  clientInstruction,
  requestId
) {
  const subject = normalizeSubject(subjectValue);

  if (!subject) {
    const error = new Error(
      "Unknown subject. Use Science, Tech, Eng, or Maths."
    );

    error.statusCode = 400;
    throw error;
  }

  const info = SUBJECTS[subject];

  const instruction =
    typeof clientInstruction === "string" &&
    clientInstruction.trim()
      ? clientInstruction.trim().slice(
          0,
          MAX_INSTRUCTION_CHARS
        )
      : info.instruction;

  return callGemini({
    message,

    instruction:
      instruction +
      `\n\nYou are answering as the ${info.label} specialist for JEN-X STEM AI GH.`,

    requestId
  });
}

/* =========================================
   MASTER MODE — FOUR SPECIALISTS + SYNTHESIS
========================================= */

async function runMaster(message, requestId) {
  const subjects = [
    "science",
    "tech",
    "eng",
    "maths"
  ];

  // Four independent Gemini requests.
  const specialistResults = await Promise.all(
    subjects.map(async subject => {
      const reply = await runSpecialist(
        subject,
        message,
        null,
        requestId
      );

      return {
        subject: SUBJECTS[subject].label,
        reply
      };
    })
  );

  // Fifth independent Gemini request.
  const synthesisInput = specialistResults
    .map(item =>
      `### ${item.subject} specialist\n${item.reply}`
    )
    .join("\n\n");

  const finalReply = await callGemini({
    message:
      `Original question:\n${message}\n\n` +
      `Four specialist responses:\n\n${synthesisInput}\n\n` +
      "Combine these into one accurate, coherent, student-friendly answer. Resolve contradictions carefully and remove repetition.",

    instruction:
      "You are the Master STEM coordinator for JEN-X STEM AI GH. Synthesize the Science, Technology, Engineering, and Mathematics specialist responses into one clear, accurate answer.",

    requestId
  });

  return finalReply;
}

/* =========================================
   MAIN NETLIFY HANDLER
========================================= */

exports.handler = async function (event) {
  const requestId = createRequestId();

  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 204,
      headers: {
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, OPTIONS"
      },
      body: ""
    };
  }

  if (event.httpMethod !== "POST") {
    return json(405, {
      error: "Method not allowed. Use POST.",
      requestId
    });
  }

  try {
    const body = readBody(event);

    const message = validateMessage(body.message);

    const action = String(body.action || "")
      .trim()
      .toLowerCase();

    let reply;

    if (action === "specialist") {
      reply = await runSpecialist(
        body.subject,
        message,
        body.systemInstruction,
        requestId
      );

    } else if (action === "synthesize") {
      reply = await callGemini({
        message,

        instruction:
          "You are the Master STEM coordinator for JEN-X STEM AI GH. Combine the supplied specialist analyses into one accurate, coherent, student-friendly answer.",

        requestId
      });

    } else if (
      action === "master" ||
      (!action &&
        String(body.subject || "").toLowerCase() === "master")
    ) {
      reply = await runMaster(message, requestId);

    } else if (!action && body.subject) {
      reply = await runSpecialist(
        body.subject,
        message,
        body.systemInstruction,
        requestId
      );

    } else {
      const error = new Error(
        "Unknown request action. Use specialist, synthesize, or master."
      );

      error.statusCode = 400;
      throw error;
    }

    return json(200, {
      reply,
      requestId
    });

  } catch (error) {
    const statusCode =
      Number.isInteger(error.statusCode)
        ? error.statusCode
        : 500;

    console.error("[JEN-X Function Error]", {
      requestId,
      statusCode,
      message: String(error.message || error)
    });

    return json(statusCode, {
      error:
        error.message ||
        "The server could not complete your request.",

      code:
        statusCode === 504
          ? "UPSTREAM_TIMEOUT"
          : statusCode === 429
          ? "RATE_LIMITED"
          : statusCode === 413
          ? "REQUEST_TOO_LARGE"
          : statusCode >= 500
          ? "SERVER_OR_PROVIDER_ERROR"
          : "INVALID_REQUEST",

      requestId
    });
  }
};
