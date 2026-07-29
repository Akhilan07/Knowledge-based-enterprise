require("dotenv").config();
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static("public"));
app.use("/uploads", express.static("uploads"));

app.use("/api/auth", require("./routes/auth"));
app.use("/api/upload", require("./routes/upload"));
app.use("/api/search", require("./routes/search"));
app.use("/api/admin", require("./routes/admin"));
app.use("/api/semantic-search", require("./routes/semanticSearch"));
app.use("/api/hybrid-search", require("./routes/hybridSearch"));
app.use("/api/ask", require("./routes/ask"));
app.use("/api/workspace", require("./routes/workspace"));
app.use("/api/company", require("./routes/workspace"));

const path = require("path");

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "landing.html"));
});

// Centralized error handler
app.use((err, req, res, next) => {
  console.error("Unhandled Error:", err);
  res.status(err.status || 500).json({ error: err.message || "Internal Server Error" });
});

const { runMigrations } = require("./config/migrate");

const PORT = process.env.PORT || 5000;

runMigrations().then(() => {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}).catch(err => {
  console.error("Migration failed. Server did not start.", err);
  process.exit(1);
});