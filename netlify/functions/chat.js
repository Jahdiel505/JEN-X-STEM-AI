
const MAX_MESSAGE_LENGTH = 12000;
const MAX_REQUEST_BYTES = 20 * 1024;
const GEMINI_TIMEOUT_MS = 20000;

const GEMINI_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent";

const SUBJECT_INSTRUCTIONS = {
  general:
    "You are a helpful STEM education assistant. Give accurate, clear and student-friendly explanations.",

  science:
    "You are a Science specialist for JEN-X STEM AI GH. Explain scientific concepts accurately and clearly.",

  mathematics:
    "You are a Mathematics specialist. Explain calculations step by step and help students understand the methods.",

  maths:
    "You are a Mathematics specialist. Explain calculations step by step and help students understand the methods.",

  physics:
    "You are a Physics specialist. Explain physical concepts, formulas and calculations clearly.",

  chemistry:
    "You are a Chemistry specialist. Explain chemical concepts, equations and calculations accurately and safely.",

  biology:
    "You are a Biology specialist. Explain living systems and biological concepts accurately.",

  technology:
    "You are a Technology and Computer Science specialist. Explain computing concepts, programming principles and technology clearly.",

  computer_science:
    "You are a Computer Science specialist. Explain computing concepts, algorithms and programming principles clearly.",

  engineering:
    "You are an Engineering specialist. Explain engineering principles, systems and practical applications clearly.",

  hardware_electronics:
    "You are a Hardware and Electronics specialist. Explain electronic concepts, circuits and hardware principles accurately and safely.",

  master:
    "You are the Master STEM Coordinator for JEN-X STEM AI GH."
};

const SPECIALISTS = [
  {
    name: "Science",
    instruction:
      "Handle scientific concepts, scientific reasoning and relevant areas of natural science."
  },
  {
    name: "Technology and Computer Science",
    instruction:
      "Handle computing, programming, algorithms, digital technology and computer science."
  },
  {
    name: "Engineering and Hardware Electronics",
    instruction:
      "Handle engineering principles, hardware systems, electronics and technical design concepts."
  },
  {
    name: "Mathematics",
    instruction:
      "Handle mathematical reasoning, calculations, equations and numerical analysis."
  }
];

// Standard JSON response
function jsonResponse(statusCode, data) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    },
    body: JSON.stringify(data)
  };
}

// Create identifiable internal errors
function createError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

// Validate and parse incoming requests
function readRequestBody(event) {
  if (!event.body) {
    throw createError("EMPTY_REQUEST");
  }

  let rawBody = event.body;

  if (event.isBase64Encoded) {
    try {
      rawBody = Buffer.from(rawBody, "base64").toString("utf8");
    } catch {
      throw createError("INVALID_JSON");
    }
  }

  if (
    typeof rawBody !== "string" ||
    Buffer.byteLength(rawBody, "utf8") > MAX_REQUEST_BYTES
  ) {
    throw createError("REQUEST_TOO_LARGE");
  }

  let body;

  try {
    body = JSON.parse(rawBody);
  } catch {
    throw createError("INVALID_JSON");
  }

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    throw createError("INVALID_BODY");
  }

  return body;
}

// Normalise subject names
function normaliseSubject(subject) {
  if (typeof subject !== "string") {
    throw createError("INVALID_SUBJECT");
  }

  return subject
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

// Gemini API request
async function askGemini(prompt, apiKey) {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    GEMINI_TIMEOUT_MS
  );

  try {
    let response;

    try {
      response = await fetch(GEMINI_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [
            {
              parts: [{ text: prompt }]
            }
          ],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 2048
          }
        })
      });
    } catch (error) {
      if (error.name === "AbortError") {
        throw createError("GEMINI_TIMEOUT");
      }

      throw createError("GEMINI_NETWORK_ERROR");
    }

    let data;

    try {
      data = await response.json();
    } catch {
      throw createError("INVALID_GEMINI_RESPONSE");
    }

    if (!response.ok) {
      console.error(
        "Gemini API HTTP status:",
        response.status
      );

      throw createError("GEMINI_API_ERROR");
    }

    if (data?.promptFeedback?.blockReason) {
      throw createError("GEMINI_BLOCKED");
    }

    const candidate = data?.candidates?.[0];

    if (!candidate) {
      throw createError("NO_GEMINI_CANDIDATE");
    }

    if (
      candidate.finishReason === "SAFETY" ||
      candidate.finishReason === "RECITATION"
    ) {
      throw createError("GEMINI_BLOCKED");
    }

    const reply = candidate.content?.parts
      ?.map(part =>
        typeof part.text === "string" ? part.text : ""
      )
      .join("")
      .trim();

    if (!reply) {
      throw createError("EMPTY_GEMINI_RESPONSE");
    }

    return reply;

  } finally {
    clearTimeout(timeout);
  }
}

// Individual subject mode
async function handleSubject(message, subject, apiKey) {
  const instruction = SUBJECT_INSTRUCTIONS[subject];

  return askGemini(
    `${instruction}

You are part of JEN-X STEM AI GH.

Give an accurate, helpful and student-friendly answer.
Organise explanations clearly.
Explain difficult concepts in understandable steps.
Use relevant examples where appropriate.
Do not invent facts when uncertain.

Student's question:
${message}`,
    apiKey
  );
}

// Master Mode
async function handleMasterMode(message, apiKey) {

  // REQUESTS 1–4:
  // Four independent specialist requests.
  const results = await Promise.allSettled(
    SPECIALISTS.map(async specialist => {

      const answer = await askGemini(
        `You are the ${specialist.name} specialist
for JEN-X STEM AI GH.

Your specialist responsibility:
${specialist.instruction}

Answer the student's question from your specialist perspective.

Be accurate, clear and student-friendly.
Include relevant examples and calculations.
Do not invent information.
If the question has no meaningful connection
to your specialist area, briefly explain that.

Student's question:
${message}`,
        apiKey
      );

      return {
        specialist: specialist.name,
        answer
      };
    })
  );

  // Process successful and unsuccessful specialists.
  const specialistAnswers = results.map(
    (result, index) => {

      if (result.status === "fulfilled") {
        return result.value;
      }

      console.error(
        `${SPECIALISTS[index].name} specialist failed:`,
        result.reason?.code || "UNKNOWN_ERROR"
      );

      return {
        specialist: SPECIALISTS[index].name,
        answer: null
      };
    }
  );

  const successfulAnswers = specialistAnswers.filter(
    item => item.answer
  );

  // Do not synthesise four failed requests.
  if (successfulAnswers.length === 0) {
    throw createError("ALL_SPECIALISTS_FAILED");
  }

  const combinedAnswers = specialistAnswers
    .map(item => {
      if (item.answer) {
        return `${item.specialist} specialist:\n${item.answer}`;
      }

      return `${item.specialist} specialist:\nNo response was received from this specialist.`;
    })
    .join("\n\n");

  // REQUEST 5:
  // Separate Gemini request to synthesise the results.
  return askGemini(
    `You are the Master STEM Coordinator
for JEN-X STEM AI GH.

Combine the specialist responses below into
one accurate, clear and well-organised answer.

Instructions:
- Remove unnecessary repetition.
- Address inconsistencies where possible.
- Use headings when helpful.
- Explain difficult ideas in student-friendly language.
- Do not invent facts.
- Do not pretend a failed specialist supplied information.
- Use the successful specialist responses constructively.
- If the question is outside STEM, politely explain
  the educational focus of JEN-X.

Original student question:
${message}

Specialist responses:
${combinedAnswers}

Produce the final answer for the student.`,
    apiKey
  );
}

// Main Netlify function
exports.handler = async event => {

  // 1. HTTP method validation
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, {
      error: "This request method is not supported."
    });
  }

  // 2. Content type validation
  const contentType =
    event.headers?.["content-type"] ||
    event.headers?.["Content-Type"] ||
    "";

  if (
    contentType &&
    !contentType.toLowerCase().includes("application/json")
  ) {
    return jsonResponse(415, {
      error: "Please send a valid JSON request."
    });
  }

  // 3. API key validation
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    console.error("GEMINI_API_KEY is missing.");

    return jsonResponse(500, {
      error: "The AI service is temporarily unavailable. Please try again later."
    });
  }

  try {

    // 4. Request validation
    const body = readRequestBody(event);

    if (
      typeof body.message !== "string" ||
      !body.message.trim()
    ) {
      return jsonResponse(400, {
        error: "Please enter a question before sending."
      });
    }

    const message = body.message.trim();

    if (message.length > MAX_MESSAGE_LENGTH) {
      return jsonResponse(413, {
        error: "Your question is too long. Please shorten it and try again."
      });
    }

    // 5. Subject validation
    const subject =
      body.subject === undefined
        ? "general"
        : normaliseSubject(body.subject);

    if (
      !Object.prototype.hasOwnProperty.call(
        SUBJECT_INSTRUCTIONS,
        subject
      )
    ) {
      return jsonResponse(400, {
        error: "Please select a supported STEM subject."
      });
    }

    // 6. Generate answer
    let reply;

    if (subject === "master") {
      reply = await handleMasterMode(message, apiKey);
    } else {
      reply = await handleSubject(message, subject, apiKey);
    }

    // 7. Successful response
    return jsonResponse(200, {
      success: true,
      reply,
      mode: subject
    });

  } catch (error) {

    // Log internal details for debugging.
    console.error(
      "JEN-X chat function error:",
      error.code || error.message || "UNKNOWN_ERROR"
    );

    // 8. Consistent error responses
    switch (error.code) {

      case "EMPTY_REQUEST":
        return jsonResponse(400, {
          success: false,
          error: "Please enter a question before sending."
        });

      case "INVALID_JSON":
      case "INVALID_BODY":
        return jsonResponse(400, {
          success: false,
          error: "The request format is invalid. Please try again."
        });

      case "REQUEST_TOO_LARGE":
        return jsonResponse(413, {
          success: false,
          error: "Your request is too large. Please shorten your message."
        });

      case "INVALID_SUBJECT":
        return jsonResponse(400, {
          success: false,
          error: "Please select a valid STEM subject."
        });

      case "GEMINI_TIMEOUT":
        return jsonResponse(504, {
          success: false,
          error: "The AI is taking longer than expected. Please try again."
        });

      case "GEMINI_NETWORK_ERROR":
        return jsonResponse(502, {
          success: false,
          error: "A connection problem occurred. Please check your connection and try again."
        });

      case "GEMINI_API_ERROR":
        return jsonResponse(502, {
          success: false,
          error: "The AI service is temporarily unavailable. Please try again shortly."
        });

      case "GEMINI_BLOCKED":
        return jsonResponse(422, {
          success: false,
          error: "The AI cannot provide an answer to this question. Please rephrase it."
        });

      case "NO_GEMINI_CANDIDATE":
      case "EMPTY_GEMINI_RESPONSE":
      case "INVALID_GEMINI_RESPONSE":
        return jsonResponse(502, {
          success: false,
          error: "A complete answer was not received. Please try again."
        });

      case "ALL_SPECIALISTS_FAILED":
        return jsonResponse(502, {
          success: false,
          error: "The STEM specialists are temporarily unavailable. Please try again shortly."
        });

      default:
        return jsonResponse(500, {
          success: false,
          error: "Something went wrong while processing your question. Please try again."
        });
    }
  }
};
