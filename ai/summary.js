const Groq = require("groq-sdk");

const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY
});

async function generateSummary(text) {

  const shortenedText = text.slice(0, 2000);

  const response = await groq.chat.completions.create({
    model: "llama-3.1-8b-instant",
    messages: [
      {
        role: "system",
        content: "You are an AI that summarizes documents clearly."
      },
      {
        role: "user",
        content: `Summarize this document in 3-4 sentences:\n\n${shortenedText}`
      }
    ]
  });

  return response.choices[0].message.content;
}

module.exports = { generateSummary };   