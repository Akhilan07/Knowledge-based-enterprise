const express = require("express");
const router = express.Router();
const pool = require("../config/db");
const authMiddleware = require("../middleware/auth");
const { getEmbedding } = require("../ai/embedding");
const Groq = require("groq-sdk");
const { getDocumentSearchFilter } = authMiddleware;

const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY
});

function cosineSimilarity(vecA, vecB) {
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    magA += vecA[i] * vecA[i];
    magB += vecB[i] * vecB[i];
  }
  magA = Math.sqrt(magA);
  magB = Math.sqrt(magB);
  if (magA === 0 || magB === 0) return 0;
  return dot / (magA * magB);
}

router.post("/", authMiddleware, async (req, res) => {
  try {
    const { question, docId } = req.body;

    if (!question || !question.trim()) {
      return res.status(400).json({ error: "Question is required" });
    }

    let docs = [];

    if (docId) {
      const filter = getDocumentSearchFilter(req.user, 2);
      const result = await pool.query(
        `SELECT id, filename, content, summary, embedding FROM documents WHERE id = $1 AND ${filter.sql}`,
        [docId, filter.param]
      );
      if (result.rows.length === 0) {
        return res.status(404).json({ error: "Document not found" });
      }
      docs = result.rows;
    } else {
      const filter = getDocumentSearchFilter(req.user, 1);
      const result = await pool.query(
        `SELECT id, filename, content, summary, embedding FROM documents WHERE ${filter.sql}`,
        [filter.param]
      );
      docs = result.rows;
    }

    if (docs.length === 0) {
      return res.status(404).json({ error: "No documents available to answer your question." });
    }

    // Rank documents using hybrid search (semantic + keyword)
    const questionEmbedding = await getEmbedding(question);
    const queryLower = question.toLowerCase().trim();

    const rankedDocs = docs.map(doc => {
      let semanticScore = 0;
      if (doc.embedding) {
        try {
          const docEmbedding = typeof doc.embedding === 'string' ? JSON.parse(doc.embedding) : doc.embedding;
          semanticScore = cosineSimilarity(questionEmbedding, docEmbedding);
        } catch (e) {}
      }

      const contentLower = doc.content ? doc.content.toLowerCase() : "";
      const filenameLower = doc.filename ? doc.filename.toLowerCase() : "";
      const keywordScore = (contentLower.includes(queryLower) || filenameLower.includes(queryLower)) ? 1 : 0;

      const hybridScore = (0.7 * semanticScore) + (0.3 * keywordScore);
      return { ...doc, hybridScore };
    });

    rankedDocs.sort((a, b) => b.hybridScore - a.hybridScore);

    // Pick top 3 documents for context
    const topDocs = rankedDocs.slice(0, 3);

    const contextText = topDocs.map((doc, idx) => {
      const snippet = doc.content ? doc.content.slice(0, 1500) : doc.summary || "";
      return `--- DOCUMENT ${idx + 1}: ${doc.filename} ---\n${snippet}`;
    }).join("\n\n");

    const citations = topDocs.map(doc => doc.filename);

    const response = await groq.chat.completions.create({
      model: "llama-3.1-8b-instant",
      messages: [
        {
          role: "system",
          content: "You are an expert enterprise AI knowledge assistant. Answer the user's question concisely based strictly on the provided context documents. Include document names when referring to specific facts."
        },
        {
          role: "user",
          content: `Context:\n${contextText}\n\nQuestion: ${question}`
        }
      ]
    });

    res.json({
      answer: response.choices[0].message.content,
      citations: citations
    });

  } catch (err) {
    console.error("AI Ask error:", err);
    res.status(500).json({ error: "AI question answering failed" });
  }
});

module.exports = router;