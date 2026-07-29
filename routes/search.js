const express = require("express");
const router = express.Router();
const pool = require("../config/db");
const authMiddleware = require("../middleware/auth");
const { getDocumentSearchFilter } = authMiddleware;

// Keyword search — company-isolated
router.get("/", authMiddleware, async (req, res) => {
  try {
    const q = req.query.q;
    if (!q) return res.status(400).json({ error: "Search query required" });

    const filter = getDocumentSearchFilter(req.user, 2);

    const result = await pool.query(
      `SELECT id, filename, LEFT(content, 200) AS preview FROM documents WHERE content ILIKE $1 AND ${filter.sql}`,
      [`%${q}%`, filter.param]
    );
    res.json({ method: "keyword", results: result.rows });
  } catch (err) {
    console.error("Search error:", err);
    res.status(500).json({ error: "Search failed" });
  }
});

module.exports = router;