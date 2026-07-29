const express = require("express");
const router = express.Router();
const pool = require("../config/db");
const authMiddleware = require("../middleware/auth");
const { getEmbedding } = require("../ai/embedding");
const { getDocumentSearchFilter } = authMiddleware;

function cosineSimilarity(vecA, vecB) {
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot  += vecA[i] * vecB[i];
    magA += vecA[i] * vecA[i];
    magB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

// Semantic search — authenticated, company-isolated
router.get("/", authMiddleware, async (req, res) => {
  try {
    const q = req.query.q;
    if (!q) return res.status(400).json({ error: "Query required" });

    const queryEmbedding = await getEmbedding(q);
    const filter = getDocumentSearchFilter(req.user, 1);

    const result = await pool.query(
      `SELECT id, filename, embedding FROM documents WHERE ${filter.sql}`,
      [filter.param]
    );

    const scored = result.rows
      .filter(doc => doc.embedding)
      .map(doc => {
        try {
          const docEmbedding = typeof doc.embedding === 'string' ? JSON.parse(doc.embedding) : doc.embedding;
          const score = cosineSimilarity(queryEmbedding, docEmbedding);
          return { id: doc.id, filename: doc.filename, similarity: score };
        } catch { return null; }
      })
      .filter(doc => doc && doc.similarity > 0.45)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 5);

    res.json({ method: "semantic", results: scored });
  } catch (err) {
    console.error("Semantic search error:", err);
    res.status(500).json({ error: "Semantic search failed" });
  }
});

module.exports = router;