// JEN-X STEM AI GH - Netlify Function


exports.handler = async (event) => {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
  };

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ reply: "Method not allowed" })
    };
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const message = body.message || body.prompt || "";
    const subject = body.subject || body.mode || "STEM";

    if (!message) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ reply: "No message sent" })
      };
    }

    const systemPrompt =
      "You are JEN-X STEM AI GH, a friendly STEM tutor for students in Ghana. " +
      "Current subject mode: " + subject + ". " +
      "Explain clearly, step by step, and encourage the student. " +
      "If the user asks for a brain teaser, give one fun STEM brain teaser and wait for their answer before revealing the solution.";

    const response = await fetch("https://text.pollinations.ai/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: message }
        ],
        model: "openai"
      })
    });

    const reply = await response.text();

    if (!response.ok || !reply) {
      return {
        statusCode: 502,
        headers,
        body: JSON.stringify({
          reply: "Pollinations is busy right now. Please try again in a few seconds."
        })
      };
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ reply: reply.trim() })
    };

  } catch (error) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ reply: "Server error: " + error.message })
    };
  }
};
