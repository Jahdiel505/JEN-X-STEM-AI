// JEN-X backend. Put this file at: netlify/functions/chat.

const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";

// The prompts live here so visitors cannot change what your AI is told to do.
const PROMPTS = {
  Science: "You are the JEN-X Science specialist. Focus on biology, chemistry, anatomy and scientific reasoning. Explain accurately at an accessible level.",
  Tech: "You are the JEN-X Technology specialist. Focus on programming, computers, IT, software and digital systems. Give safe, practical explanations and code when useful.",
  Eng: "You are the JEN-X Engineering specialist. Focus on physics, engineering principles, design and problem solving. Show assumptions and units.",
  Maths: "You are the JEN-X Mathematics specialist. Focus on mathematics, statistics and calculations. Show clear step-by-step working and check results."
};
const SYNTHESIS = "You are JEN-X, a STEM tutor. Combine the specialist answers into one clear and accurate answer.";
const COMMON = " Your users are students. Keep content age-appropriate and safe. Write in plain text without Markdown.";

const send = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body)
});

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return send(405, { error: "Use POST." });
  if (!process.env.GEMINI_API_KEY) return send(500, { error: "GEMINI_API_KEY is not set on the server." });

  let input;
  try { input = JSON.parse(event.body || "{}"); }
  catch { return send(400, { error: "Invalid request." }); }

  const { action, subject, message } = input || {};
  const synthesize = action === "synthesize";
  const prompt = synthesize ? SYNTHESIS : PROMPTS[subject];
  const limit = synthesize ? 40000 : 2000;

  if (!prompt) return send(400, { error: "Unknown subject." });
  if (typeof message !== "string" || !message.trim()) return send(400, { error: "Type a question first." });
  if (message.length > limit) return send(400, { error: "That question is too long." });

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": process.env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: prompt + COMMON }] },
          contents: [{ role: "user", parts: [{ text: message }] }],
          generationConfig: { thinkingConfig: { thinkingLevel: "low" } }
        })
      }
    );
    const data = await response.json();
    if (!response.ok) {
      console.error("Gemini error", response.status, data.error?.message);
      const error = response.status === 429
        ? "JEN-X is busy. Wait a minute and try again."
        : `The AI service returned an error (${response.status}).`;
      return send(response.status, { error });
    }
    const reply = (data.candidates?.[0]?.content?.parts || [])
      .filter(part => !part.thought)
      .map(part => part.text || "")
      .join("")
      .trim();
    return reply ? send(200, { reply }) : send(502, { error: "The AI returned an empty answer." });
  } catch (error) {
    console.error(error);
    return send(502, { error: "Could not reach the AI service." });
  }
};
