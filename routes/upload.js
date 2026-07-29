const express = require("express");
const router = express.Router();
const authMiddleware = require("../middleware/auth");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const pdf = require("pdf-parse");
const pool = require("../config/db");
const { getEmbedding } = require("../ai/embedding");
const { generateSummary } = require("../ai/summary");

// Improved text chunking with overlap
function splitIntoChunks(text, chunkSize = 600, overlap = 100) {
  const chunks = [];
  let i = 0;
  while (i < text.length) {
    const end = Math.min(i + chunkSize, text.length);
    chunks.push(text.slice(i, end));
    if (end === text.length) break;
    i += chunkSize - overlap;
  }
  return chunks;
}

// Storage configuration with 10MB limit and file filter (.pdf, .txt, .md)
const uploadDir = path.join(__dirname, "../uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    cb(null, file.originalname);
  }
});

const upload = multer({
  storage: storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: function (req, file, cb) {
    const allowedExts = [".pdf", ".txt", ".md"];
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowedExts.includes(ext)) {
      return cb(new Error("Only .pdf, .txt, and .md files are allowed"));
    }
    cb(null, true);
  }
});

// Upload route
router.post("/", authMiddleware, (req, res, next) => {
  if (req.user.role === 'viewer') {
    return res.status(403).json({ error: "Access denied. Viewers cannot upload documents." });
  }
  upload.single("file")(req, res, function (err) {
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ error: `Upload error: ${err.message}` });
    } else if (err) {
      return res.status(400).json({ error: err.message });
    }
    next();
  });
}, async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "No file uploaded" });
  }

  const filePath = req.file.path;
  const fileExtension = path.extname(req.file.originalname).toLowerCase();
  const filename = req.body.filename || req.file.originalname;

  try {
    let content = "";

    if (fileExtension === ".pdf") {
      const dataBuffer = fs.readFileSync(filePath);
      const pdfData = await pdf(dataBuffer);
      content = pdfData.text;
      content = content.replace(/\x00/g, "");
    } else {
      content = fs.readFileSync(filePath, "utf-8");
      content = content.replace(/\x00/g, "");
    }

    // Generate embedding from representative chunked content
    const chunks = splitIntoChunks(content);
    const sampleText = chunks.slice(0, 5).join(" ");
    const embedding = await getEmbedding(sampleText);
    const summary = await generateSummary(content);

    // Store in database
    await pool.query(
      "INSERT INTO documents (filename, content, embedding, summary, uploaded_by, workspace_id, owner_id) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [
        filename,
        content,
        JSON.stringify(embedding),
        summary,
        req.user.id,
        req.user.workspace_id,
        req.user.id
      ]
    );

    const userResult = await pool.query(
      "SELECT username FROM users WHERE id = $1",
      [req.user.id]
    );

    const username = userResult.rows[0] ? userResult.rows[0].username : "Unknown";

    const adminQ = await pool.query("SELECT created_by FROM users WHERE id = $1", [req.user.id]);
    const activityOwnerId = req.user.role === 'admin' ? req.user.id : (adminQ.rows[0] ? adminQ.rows[0].created_by : req.user.id);

    await pool.query(
      "INSERT INTO activity_logs (action, username, document_name, owner_id, workspace_id) VALUES ($1,$2,$3,$4,$5)",
      ["upload", username, filename, activityOwnerId, req.user.workspace_id]
    );

    res.json({
      message: "File uploaded and stored successfully",
      filename: filename
    });

  } catch (err) {
    console.error("Upload error:", err);
    res.status(500).json({ error: "Failed to process file" });
  }
});

// Delete document and remove physical file from disk
router.delete("/:id", authMiddleware, async (req, res) => {
  const docId = req.params.id;

  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({ error: "Only admins can delete documents" });
    }

    const docResult = await pool.query(
      "SELECT d.filename FROM documents d JOIN workspaces w ON d.workspace_id = w.workspace_id WHERE d.id=$1 AND w.owner_admin_id=$2",
      [docId, req.user.id]
    );

    if (docResult.rows.length === 0) {
      return res.status(404).json({ error: "Document not found or you do not own it" });
    }

    const filename = docResult.rows[0].filename;

    await pool.query(
      "DELETE FROM documents WHERE id=$1",
      [docId]
    );

    const userResult = await pool.query(
      "SELECT username FROM users WHERE id = $1",
      [req.user.id]
    );
    const username = userResult.rows[0] ? userResult.rows[0].username : "Unknown";

    await pool.query(
      "INSERT INTO activity_logs (action, username, document_name, owner_id, workspace_id) VALUES ($1,$2,$3,$4,$5)",
      ["delete", username, filename, req.user.id, req.user.workspace_id]
    );

    // Clean up file on disk if present
    const diskPath = path.join(uploadDir, filename);
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
    }

    res.json({ message: "Document and associated file deleted successfully" });

  } catch (err) {
    console.error("Delete document error:", err);
    res.status(500).json({ error: "Failed to delete document" });
  }
});

router.get("/recent", authMiddleware, async (req, res) => {
  try {
    const { getDocumentSearchFilter } = require("../middleware/auth");
    const filter = getDocumentSearchFilter(req.user);

    const result = await pool.query(
      `SELECT id, filename, summary
       FROM documents
       WHERE ${filter.sql}
       ORDER BY id DESC
       LIMIT 6`,
      [filter.param]
    );

    res.json({ documents: result.rows });
  } catch (err) {
    console.error("Recent docs error:", err);
    res.status(500).json({ error: "Failed to load recent documents" });
  }
});

module.exports = router;