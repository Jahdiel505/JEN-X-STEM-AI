
const MAX_MESSAGE_LENGTH = 12000;
const MAX_REQUEST_BYTES = 20 * 1024;
const GEMINI_TIMEOUT_MS = 22000;

const SUBJECT_INSTRUCTIONS = {
  mathematics:
    "You are a Mathematics specialist. Explain calculations step by step and help students understand the methods.",

  physics:
    "You are a Physics specialist. Explain physical concepts, formulas, and calculations clearly.",

  chemistry:
    "You are a Chemistry specialist. Explain chemical concepts, equations, and calculations clearly and safely.",

  biology:
    "You are a Biology specialist. Explain living systems and biological concepts accurately.",

  general:
    "You are a helpful STEM education assistant. Give accurate, clear explanations.",

  master:
    "You are the Master STEM Coordinator for JEN-X STEM AI GH."
};

const SPECIALISTS = [
  {
    name: "Mathematics",
    instruction: "Solve and explain the mathematical aspects."
  },
  {
    name: "Physics",
    instruction: "Explain the physics aspects."
  },
  {
    name: "Chemistry",
    instruction: "Explain the chemistry aspects."
  },
  {
    name: "Biology",
    instruction: "Explain the biology aspects."
  }
];

// Consistent JSON responses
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

// Safely read and validate the incoming request body
function readRequestBody(event) {
  if (!event.body) {
    throw {
      statusCode: 400,
      message: "Please provide a message."
    };
  }

  let rawBody = event.body;

  if (event.isBase64Encoded) {
    rawBody = Buffer.from(rawBody, "base64").toString("utf8");
  }

  if (Buffer.byteLength(rawBody, "utf8") > MAX_REQUEST_BYTES) {
    throw {
      statusCode: 413,
      message: "Your request is too large."
    };
  }

  let body;

  try {
    body = JSON.parse(rawBody);
  } catch {
    throw {
      statusCode: 400,
      message: "Invalid JSON request."
    };
  }

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    throw {
      statusCode: 400,
      message: "Invalid request format."
    };
  }

  return body;
}

// Make one separate Gemini API request
async function askGemini(prompt, apiKey) {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    GEMINI_TIMEOUT_MS
  );

  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent",
      {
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
      }
    );

    // Handle invalid or unexpected API responses
    let data;

    try {
      data = await response.json();
    } catch {
      throw new Error("INVALID_GEMINI_RESPONSE");
    }

    if (!response.ok) {
      // Log the upstream status without exposing API details
      console.error(
        "Gemini API returned status:",
        response.status
      );

      throw new Error("GEMINI_REQUEST_FAILED");
    }

    const candidate = data?.candidates?.[0];

    if (!candidate) {
      throw new Error("NO_GEMINI_CANDIDATE");
    }

    // Handle blocked or incomplete responses
    if (
      candidate.finishReason === "SAFETY" ||
      candidate.finishReason === "RECITATION"
    ) {
      throw new Error("GEMINI_RESPONSE_BLOCKED");
    }

    const reply = candidate.content?.parts
      ?.map(part =>
        typeof part.text === "string" ? part.text : ""
      )
      .join("")
      .trim();

    if (!reply) {
      throw new Error("EMPTY_GEMINI_RESPONSE");
    }

    return reply;

  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("GEMINI_TIMEOUT");
    }

    throw error;

  } finally {
    clearTimeout(timeout);
  }
}

exports.handler = async (event) => {
  // 1. Validate HTTP method
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, {
      error: "Method not allowed. Please use POST."
    });
  }

  // 2. Validate content type when supplied
  const contentType =
    event.headers?.["content-type"] ||
    event.headers?.["Content-Type"] ||
    "";

  if (
    contentType &&
    !contentType.toLowerCase().includes("application/json")
  ) {
    return jsonResponse(415, {
      error: "Please send your request as JSON."
    });
  }

  // 3. Check API key configuration
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey || typeof apiKey !== "string") {
    console.error("GEMINI_API_KEY is not configured.");

    return jsonResponse(500, {
      error: "The AI service is not configured. Please try again later."
    });
  }

  try {
    // 4. Parse and validate request
    const body = readRequestBody(event);

    const message = body.message;
    const subject = body.subject || "general";

    if (
      typeof message !== "string" ||
      !message.trim()
    ) {
      return jsonResponse(400, {
        error: "Please enter a message before sending."
      });
    }

    const cleanMessage = message.trim();

    if (cleanMessage.length > MAX_MESSAGE_LENGTH) {
      return jsonResponse(413, {
        error: "Your message is too long. Please shorten it and try again."
      });
    }

    // 5. Validate subject selection
    if (
      typeof subject !== "string" ||
      !Object.prototype.hasOwnProperty.call(
        SUBJECT_INSTRUCTIONS,
        subject
      )
    ) {
      return jsonResponse(400, {
        error: "Invalid subject selected. Please choose a supported STEM subject."
      });
    }

    // 6. MASTER MODE
    if (subject === "master") {
      // Four independent specialist requests run in parallel
      const specialistResults = await Promise.all(
        SPECIALISTS.map(async (specialist) => {
          const answer = await askGemini(
            `You are the ${specialist.name} specialist
for JEN-X STEM AI GH.

${specialist.instruction}

Answer the student's question accurately.
Explain ideas in student-friendly language.
If the question is outside your subject,
say so briefly.

Student's question:
${cleanMessage}`,
            apiKey
          );

          return {
            specialist: specialist.name,
            answer
          };
        })
      );

      // Collect the four specialist responses
      const combinedAnswers = specialistResults
        .map(item =>
          `${item.specialist} specialist:\n${item.answer}`
        )
        .join("\n\n");

      // FIFTH separate Gemini request: synthesis
      const finalReply = await askGemini(
        `You are the Master STEM Coordinator
for JEN-X STEM AI GH.

Combine the four specialist responses below
into one clear, accurate and well-organised
answer for the student.

Remove unnecessary repetition.
Correct inconsistencies where possible.
Use headings where helpful.
Explain difficult ideas in student-friendly language.
Do not invent facts that are not supported by the responses.

Original question:
${cleanMessage}

Four specialist responses:
${combinedAnswers}`,
        apiKey
      );

      return jsonResponse(200, {
        reply: finalReply
      });
    }

    // 7. INDIVIDUAL SUBJECT MODE
    const instruction = SUBJECT_INSTRUCTIONS[subject];

    const reply = await askGemini(
      `${instruction}

You are part of JEN-X STEM AI GH.
Give a helpful, accurate and student-friendly answer.
Explain difficult ideas clearly.

Student's question:
${cleanMessage}`,
      apiKey
    );

    return jsonResponse(200, {
      reply
    });

  } catch (error) {
    // 8. Handle known validation errors
    if (error.statusCode) {
      return jsonResponse(error.statusCode, {
        error: error.message
      });
    }

    // 9. Log technical details privately
    console.error(
      "JEN-X backend error:",
      error.message || error
    );

    // 10. Return safe, helpful messages
    if (error.message === "GEMINI_TIMEOUT") {
      return jsonResponse(504, {
        error: "The AI is taking too long to respond. Please try again."
      });
    }

    if (error.message === "GEMINI_REQUEST_FAILED") {
      return jsonResponse(502, {
        error: "The AI service is temporarily unavailable. Please try again shortly."
      });
    }

    if (error.message === "GEMINI_RESPONSE_BLOCKED") {
      return jsonResponse(502, {
        error: "The AI could not provide that response. Please try rephrasing your question."
      });
    }

    if (
      error.message === "EMPTY_GEMINI_RESPONSE" ||
      error.message === "NO_GEMINI_CANDIDATE" ||
      error.message === "INVALID_GEMINI_RESPONSE"
    ) {
      return jsonResponse(502, {
        error: "The AI returned an incomplete response. Please try again."
      });
    }

    // Unexpected errors
    return jsonResponse(500, {
      error: "Something went wrong. Please try again later."
    });
  }
};

 
