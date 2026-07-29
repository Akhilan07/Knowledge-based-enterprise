const express = require("express");
const router = express.Router();
const pool = require("../config/db");
const authMiddleware = require("../middleware/auth");
const { requireAdmin, requireOwnership } = authMiddleware;

router.use(requireAdmin);

router.get("/company/:id", requireOwnership('workspaces', 'id', 'owner_admin_id'), async (req, res) => {
  const companyId = req.params.id; // Map parameter to companyId for compatibility, but query workspace!

  try {
    // 1. Get workspace details + owner username
    const workspaceRes = await pool.query(
      `SELECT w.workspace_id, w.name, w.created_at, u.username AS owner_name
       FROM workspaces w
       LEFT JOIN users u ON w.owner_admin_id = u.id
       WHERE w.workspace_id = $1`,
      [companyId]
    );

    if (workspaceRes.rows.length === 0) {
      return res.status(404).json({ error: "Workspace not found" });
    }
    const workspace = workspaceRes.rows[0];

    // 2. Get user count, admin count, document count, and storage used
    const statsRes = await pool.query(
      `SELECT 
         COUNT(CASE WHEN u.role = 'user' THEN 1 END) AS member_count,
         COUNT(CASE WHEN u.role = 'admin' THEN 1 END) AS admin_count,
         COALESCE((SELECT COUNT(*) FROM documents WHERE workspace_id = $1), 0) AS document_count,
         COALESCE((SELECT SUM(OCTET_LENGTH(content)) FROM documents WHERE workspace_id = $1), 0) AS storage_used
       FROM users u
       WHERE u.workspace_id = $1`,
      [companyId]
    );
    const stats = statsRes.rows[0];

    // 3. Get recent activity logs for this workspace
    const activityRes = await pool.query(
      `SELECT a.action, a.username, a.document_name, a.created_at
       FROM activity_logs a
       JOIN users u ON a.username = u.username
       WHERE u.workspace_id = $1
       ORDER BY a.created_at DESC
       LIMIT 10`,
      [companyId]
    );

    // 4. Fetch the users list to render in the grid
    const users = req.user.role === 'superadmin'
      ? await pool.query("SELECT id, username, role FROM users WHERE workspace_id = $1", [companyId])
      : await pool.query("SELECT id, username, role FROM users WHERE workspace_id = $1 AND (created_by = $2 OR id = $2)", [companyId, req.user.id]);

    res.json({
      company: {
        id: workspace.workspace_id,
        name: workspace.name,
        created_at: workspace.created_at,
        owner: workspace.owner_name || "—"
      },
      stats: {
        member_count: parseInt(stats.member_count) || 0,
        admin_count: parseInt(stats.admin_count) || 0,
        document_count: parseInt(stats.document_count) || 0,
        storage_used: parseInt(stats.storage_used) || 0
      },
      activities: activityRes.rows,
      users: users.rows
    });

  } catch(err) {
    console.error("Failed to load workspace details:", err);
    res.status(500).json({ error: "Failed to load workspace data" });
  }
});

router.get("/companies", async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = 10;
  const offset = (page - 1) * limit;

  try {
    const workspaces = req.user.role === 'superadmin'
      ? await pool.query(
          `SELECT w.workspace_id AS id, w.name,
           COUNT(CASE WHEN u.role='admin' THEN 1 END) AS admins,
           COUNT(CASE WHEN u.role='user' THEN 1 END) AS users
           FROM workspaces w
           LEFT JOIN users u ON w.workspace_id = u.workspace_id
           GROUP BY w.workspace_id
           ORDER BY w.workspace_id
           LIMIT $1 OFFSET $2`,
          [limit, offset]
        )
      : await pool.query(
          `SELECT w.workspace_id AS id, w.name,
           COUNT(CASE WHEN u.role='admin' THEN 1 END) AS admins,
           COUNT(CASE WHEN u.role='user' THEN 1 END) AS users
           FROM workspaces w
           LEFT JOIN users u ON w.workspace_id = u.workspace_id
           WHERE w.owner_admin_id = $1
           GROUP BY w.workspace_id
           ORDER BY w.workspace_id
           LIMIT $2 OFFSET $3`,
          [req.user.id, limit, offset]
        );

    const count = req.user.role === 'superadmin'
      ? await pool.query("SELECT COUNT(*) FROM workspaces")
      : await pool.query("SELECT COUNT(*) FROM workspaces WHERE owner_admin_id = $1", [req.user.id]);

    res.json({
      companies: workspaces.rows, // keep key 'companies' for compatibility
      total: parseInt(count.rows[0].count),
      page: page
    });

  } catch(err){
    console.error(err);
    res.status(500).json({
      error: "Failed to load workspaces"
    });
  }
});

router.get("/dashboard", async (req, res) => {
  try{
    const isSuper = req.user.role === 'superadmin';
    const companies = isSuper
      ? await pool.query("SELECT COUNT(*) FROM workspaces")
      : await pool.query("SELECT COUNT(*) FROM workspaces WHERE owner_admin_id = $1", [req.user.id]);

    const users = isSuper
      ? await pool.query("SELECT COUNT(*) FROM users WHERE role='user'")
      : await pool.query("SELECT COUNT(*) FROM users WHERE role='user' AND created_by = $1", [req.user.id]);

    const admins = isSuper
      ? await pool.query("SELECT COUNT(*) FROM users WHERE role='admin'")
      : await pool.query("SELECT COUNT(*) FROM users WHERE role='admin' AND (id = $1 OR created_by = $1)", [req.user.id]);

    const documents = isSuper
      ? await pool.query("SELECT COUNT(*) FROM documents")
      : await pool.query("SELECT COUNT(*) FROM documents WHERE owner_id = $1", [req.user.id]);

    res.json({
      companies: companies.rows[0].count,
      users: users.rows[0].count,
      admins: admins.rows[0].count,
      documents: documents.rows[0].count
    });

  }catch(err){
    console.error(err);
    res.status(500).json({error:"Dashboard failed"});
  }
});

router.get("/activity", async (req, res) => {
  try {
    const result = req.user.role === 'superadmin'
      ? await pool.query(
          "SELECT action, username, document_name, created_at FROM activity_logs ORDER BY created_at DESC LIMIT 20"
        )
      : await pool.query(
          "SELECT action, username, document_name, created_at FROM activity_logs WHERE owner_id = $1 ORDER BY created_at DESC LIMIT 20",
          [req.user.id]
        );

    res.json({
      logs: result.rows
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to load activity logs" });
  }
});

module.exports = router;