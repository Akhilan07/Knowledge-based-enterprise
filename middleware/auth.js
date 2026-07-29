const jwt = require("jsonwebtoken");
const pool = require("../config/db");

const JWT_SECRET = process.env.JWT_SECRET || "supersecretkey";

function authMiddleware(req, res, next) {
  const authHeader = req.headers["authorization"];

  if (!authHeader) {
    return res.status(401).json({ error: "No token provided" });
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: "Invalid token" });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (req.user.role !== "admin" && req.user.role !== "superadmin") {
    return res.status(403).json({ error: "Access denied. Admin role required." });
  }
  next();
}

function requireOwnership(tableName, idParamName = 'id', ownerColumn = 'owner_admin_id') {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const resourceId = req.params[idParamName];
    if (!resourceId) {
      return res.status(400).json({ error: "Resource ID required" });
    }

    // Map column primary keys
    const pkColumn = tableName === 'workspaces' ? 'workspace_id' : 'id';

    try {
      const result = await pool.query(
        `SELECT * FROM ${tableName} WHERE ${pkColumn} = $1`,
        [resourceId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: "Resource not found" });
      }

      const resource = result.rows[0];

      if (req.user.role === 'superadmin') {
        req.resource = resource;
        return next();
      }

      if (req.user.role === 'admin') {
        if (parseInt(resource[ownerColumn]) !== parseInt(req.user.id)) {
          return res.status(403).json({ error: "Access denied. You do not own this resource." });
        }
      } else {
        if (resource.workspace_id && parseInt(resource.workspace_id) !== parseInt(req.user.workspace_id)) {
          return res.status(403).json({ error: "Access denied. Resource belongs to another workspace." });
        }
        if (tableName === 'users' && parseInt(resource.id) !== parseInt(req.user.id)) {
          return res.status(403).json({ error: "Access denied. Standard users can only access their own user record." });
        }
      }

      req.resource = resource;
      next();
    } catch (err) {
      console.error(`Ownership check error for ${tableName}:`, err);
      return res.status(500).json({ error: "Internal authorization check failed" });
    }
  };
}

function getDocumentSearchFilter(user, paramIndex = 1) {
    if (user.role === 'superadmin') {
        return {
            sql: `$${paramIndex} = $${paramIndex}`,
            param: 1
        };
    } else if (user.role === 'admin') {
        return {
            sql: `workspace_id IN (SELECT workspace_id FROM workspaces WHERE owner_admin_id = $${paramIndex})`,
            param: user.id
        };
    } else {
        return {
            sql: `workspace_id = $${paramIndex}`,
            param: user.workspace_id
        };
    }
}

authMiddleware.requireAdmin = requireAdmin;
authMiddleware.requireOwnership = requireOwnership;
authMiddleware.getDocumentSearchFilter = getDocumentSearchFilter;

module.exports = authMiddleware;