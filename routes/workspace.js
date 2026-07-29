const express = require("express");
const router = express.Router();
const pool = require("../config/db");
const authMiddleware = require("../middleware/auth");
const { requireAdmin } = authMiddleware;

// Create workspace — admin only
router.post("/", authMiddleware, requireAdmin, async (req, res) => {
  const { name } = req.body;
  if (!name || name.trim() === "") {
    return res.status(400).json({ error: "Workspace name required" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // 1. Insert workspace
    const result = await client.query(
      "INSERT INTO workspaces (name, owner_admin_id) VALUES ($1, $2) RETURNING *",
      [name.trim(), req.user.id]
    );
    const workspace = result.rows[0];

    // 2. Assign creator as Administrator (update their workspace_id)
    await client.query(
      "UPDATE users SET workspace_id = $1 WHERE id = $2",
      [workspace.workspace_id, req.user.id]
    );

    await client.query("COMMIT");
    res.status(201).json({ message: "Workspace created", workspace });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Create workspace error:", err);
    if (err.code === '23505') { // Unique constraint violation
      return res.status(409).json({ error: "Workspace name already exists" });
    }
    res.status(500).json({ error: "Failed to create workspace" });
  } finally {
    client.release();
  }
});

// List all workspaces — authenticated users only
router.get("/", authMiddleware, async (req, res) => {
  try {
    let result;
    if (req.user.role === 'superadmin') {
      result = await pool.query(
        "SELECT workspace_id, name FROM workspaces ORDER BY name"
      );
    } else if (req.user.role === 'admin') {
      result = await pool.query(
        "SELECT workspace_id, name FROM workspaces WHERE owner_admin_id = $1 ORDER BY name",
        [req.user.id]
      );
    } else {
      result = await pool.query(
        "SELECT workspace_id, name FROM workspaces WHERE workspace_id = $1 ORDER BY name",
        [req.user.workspace_id]
      );
    }
    res.json({ companies: result.rows, workspaces: result.rows });
  } catch (err) {
    console.error("List workspaces error:", err);
    res.status(500).json({ error: "Failed to fetch workspaces" });
  }
});

module.exports = router;
