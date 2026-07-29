const express = require("express");
const router = express.Router();
const pool = require("../config/db");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const authMiddleware = require("../middleware/auth");

const JWT_SECRET = process.env.JWT_SECRET || "supersecretkey";

// Test route
router.get("/test", async (req, res) => {
  try {
    const result = await pool.query("SELECT NOW()");
    res.json({
      message: "Database connected",
      time: result.rows[0]
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database connection failed" });
  }
});

const { requireAdmin, requireOwnership } = require("../middleware/auth");
// Register user
router.post("/register", authMiddleware, requireAdmin, async (req, res) => {
  try {
    const { username, password, role, workspace_id } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: "Username and password required" });
    }
    
    if (!workspace_id) {
      return res.status(400).json({ error: "Please select a target workspace" });
    }

    // Admins cannot create admin/superadmin accounts; only superadmin can.
    if (req.user.role !== 'superadmin' && (role === 'admin' || role === 'superadmin')) {
      return res.status(403).json({ error: "Access denied. Standard admins cannot create admin or superadmin accounts." });
    }

    // Verify the Admin owns the target workspace (bypassed for superadmin)
    if (req.user.role !== 'superadmin') {
      const workspaceCheck = await pool.query(
        "SELECT workspace_id FROM workspaces WHERE workspace_id = $1 AND owner_admin_id = $2",
        [workspace_id, req.user.id]
      );

      if (workspaceCheck.rows.length === 0) {
        return res.status(403).json({ error: "Access denied. You do not own this workspace." });
      }
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    await pool.query(
      "INSERT INTO users (username,password,role,workspace_id,created_by) VALUES ($1,$2,$3,$4,$5)",
      [username, hashedPassword, role || 'user', workspace_id, req.user.id]
    );

    await pool.query(
      "INSERT INTO activity_logs (action, username, document_name, owner_id, workspace_id) VALUES ($1,$2,$3,$4,$5)",
      ["user_joined", username, "User joined workspace", req.user.id, workspace_id]
    );

    res.json({ message: "User registered successfully" });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "User registration failed" });
  }
});

// Login user
router.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body;

    const result = await pool.query(
      "SELECT * FROM users WHERE username = $1",
      [username]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ error: "User not found" });
    }

    const user = result.rows[0];

    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(400).json({ error: "Invalid password" });
    }

    // Create JWT token
    const token = jwt.sign(
      {
        id: user.id,
        role: user.role,
        username: user.username,
        workspace_id: user.workspace_id
      },
      JWT_SECRET,
      { expiresIn: "1h" }
    );

    res.json({
      message: "Login successful",
      token: token
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Login failed" });
  }
});

// Delete user (Admin only)
router.delete("/delete/:id", authMiddleware, requireAdmin, requireOwnership('users', 'id', 'created_by'), async (req, res) => {
  const userId = req.params.id;

  try {
    // Fetch username before deleting for log
    const userQ = await pool.query("SELECT username FROM users WHERE id = $1", [userId]);
    const uName = userQ.rows[0] ? userQ.rows[0].username : "Unknown";

    await pool.query("UPDATE documents SET uploaded_by = NULL WHERE uploaded_by = $1", [userId]);
    
    await pool.query(
      "DELETE FROM users WHERE id=$1",
      [userId]
    );

    res.json({
      message: "User deleted successfully"
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({
      error: "Failed to delete user"
    });
  }
});

// Delete workspace (Admin only)
router.delete("/workspace/:id", authMiddleware, requireAdmin, requireOwnership('workspaces', 'id', 'owner_admin_id'), async (req, res) => {
  const companyId = req.params.id;

  try {
    // delete documents
    await pool.query(
      "DELETE FROM documents WHERE workspace_id=$1",
      [companyId]
    );

    // delete users
    await pool.query(
      "DELETE FROM users WHERE workspace_id=$1",
      [companyId]
    );

    // delete workspace
    await pool.query(
      "DELETE FROM workspaces WHERE workspace_id=$1",
      [companyId]
    );

    res.json({
      message: "Workspace deleted successfully"
    });

  } catch(err){
    console.error(err);
    res.status(500).json({
      error: "Failed to delete workspace"
    });
  }
});

// Keep legacy delete company route
router.delete("/company/:id", authMiddleware, requireAdmin, requireOwnership('workspaces', 'id', 'owner_admin_id'), async (req, res) => {
  const companyId = req.params.id;

  try {
    await pool.query("DELETE FROM documents WHERE workspace_id=$1", [companyId]);
    await pool.query("DELETE FROM users WHERE workspace_id=$1", [companyId]);
    await pool.query("DELETE FROM workspaces WHERE workspace_id=$1", [companyId]);
    res.json({ message: "Workspace deleted successfully" });
  } catch(err){
    console.error(err);
    res.status(500).json({ error: "Failed to delete workspace" });
  }
});

router.put("/update/:id", authMiddleware, async (req,res)=>{
  const userId = req.params.id;
  const {username,password} = req.body;

  try{
    // A user can update themselves: req.user.id === userId
    // OR an Admin can update users they created
    if (parseInt(req.user.id) !== parseInt(userId)) {
        if (req.user.role !== 'admin') {
            return res.status(403).json({ error: "Access denied" });
        }
        const userCheck = await pool.query(
            "SELECT id FROM users WHERE id = $1 AND created_by = $2",
            [userId, req.user.id]
        );
        if (userCheck.rows.length === 0) {
            return res.status(403).json({ error: "Access denied. You do not own this user." });
        }
    }

    const targetQ = await pool.query("SELECT username, workspace_id FROM users WHERE id = $1", [userId]);
    const targetUser = targetQ.rows[0] || {};

    if(password){
      const hashedPassword = await bcrypt.hash(password,10);

      await pool.query(
        "UPDATE users SET password=$1 WHERE id=$2",
        [hashedPassword,userId]
      );

      // Log password changed
      await pool.query(
        "INSERT INTO activity_logs (action, username, document_name, owner_id, workspace_id) VALUES ($1,$2,$3,$4,$5)",
        ["password_changed", targetUser.username, "Password changed", req.user.id, targetUser.workspace_id || req.user.workspace_id]
      );

      return res.json({message:"Password updated"});
    }

    if(username){
      await pool.query(
        "UPDATE users SET username=$1 WHERE id=$2",
        [username,userId]
      );

      return res.json({message:"Username updated"});
    }

    return res.status(400).json({error:"No data provided"});

  }catch(err){
    console.error(err);
    res.status(500).json({error:"Update failed"});
  }
});

module.exports = router;