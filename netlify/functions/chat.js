async function callBackend(payload) {
    if (!navigator.onLine) {
        throw new Error("You appear to be offline. Check your internet connection.");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);

    try {
        const response = await fetch("/.netlify/functions/chat", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
            cache: "no-store"
        });

        let data;

        try {
            data = await response.json();
        } catch {
            throw new Error("The server returned an invalid response.");
        }

        if (!response.ok) {
            throw new Error(data.error || `Server error (${response.status}).`);
        }

        if (!data.reply || typeof data.reply !== "string") {
            throw new Error("The AI returned an empty response.");
        }

        return data.reply.trim();

    } catch (error) {
        if (error.name === "AbortError") {
            throw new Error("The request timed out. Please try again.");
        }

        throw error;

    } finally {
        clearTimeout(timeout);
    }
}
