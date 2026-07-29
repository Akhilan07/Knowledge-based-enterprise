const pool = require("./db");

async function runMigrations() {
  console.log("Starting Enterprise Workspace database migrations...");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // 1. Rename table 'companies' to 'workspaces' if exists
    const checkTable = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_name = 'companies'
      );
    `);
    
    if (checkTable.rows[0].exists) {
      await client.query(`ALTER TABLE companies RENAME TO workspaces;`);
      console.log("Renamed table 'companies' to 'workspaces'");
    }

    // 2. Rename column 'id' in 'workspaces' to 'workspace_id' if exists
    const checkIdCol = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.columns 
        WHERE table_name = 'workspaces' AND column_name = 'id'
      );
    `);
    if (checkIdCol.rows[0].exists) {
      await client.query(`ALTER TABLE workspaces RENAME COLUMN id TO workspace_id;`);
      console.log("Renamed 'workspaces.id' to 'workspace_id'");
    }

    // 3. Rename column 'owner_id' in 'workspaces' to 'owner_admin_id' if exists
    const checkOwnerCol = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.columns 
        WHERE table_name = 'workspaces' AND column_name = 'owner_id'
      );
    `);
    if (checkOwnerCol.rows[0].exists) {
      await client.query(`ALTER TABLE workspaces RENAME COLUMN owner_id TO owner_admin_id;`);
      console.log("Renamed 'workspaces.owner_id' to 'owner_admin_id'");
    }

    // 4. Ensure created_at exists in workspaces
    await client.query(`
      ALTER TABLE workspaces 
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
    `);

    // 5. Rename column 'company_id' in 'users' to 'workspace_id' if exists
    const checkUserCol = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.columns 
        WHERE table_name = 'users' AND column_name = 'company_id'
      );
    `);
    if (checkUserCol.rows[0].exists) {
      await client.query(`ALTER TABLE users RENAME COLUMN company_id TO workspace_id;`);
      console.log("Renamed 'users.company_id' to 'workspace_id'");
    }

    // 6. Ensure created_by exists in users
    await client.query(`
      ALTER TABLE users 
      ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
    `);

    // 7. Rename column 'company_id' in 'documents' to 'workspace_id' if exists
    const checkDocCol = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.columns 
        WHERE table_name = 'documents' AND column_name = 'company_id'
      );
    `);
    if (checkDocCol.rows[0].exists) {
      await client.query(`ALTER TABLE documents RENAME COLUMN company_id TO workspace_id;`);
      console.log("Renamed 'documents.company_id' to 'workspace_id'");
    }

    // 8. Rename column 'owner_id' in 'documents' to 'owner_admin_id' (or keep owner_id? The prompt doesn't specify, but let's keep owner_id or add it)
    await client.query(`
      ALTER TABLE documents 
      ADD COLUMN IF NOT EXISTS owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
    `);

    // 9. Add/rename column in activity_logs
    const checkActivityCol = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.columns 
        WHERE table_name = 'activity_logs' AND column_name = 'company_id'
      );
    `);
    if (checkActivityCol.rows[0].exists) {
      await client.query(`ALTER TABLE activity_logs RENAME COLUMN company_id TO workspace_id;`);
      console.log("Renamed 'activity_logs.company_id' to 'workspace_id'");
    } else {
      await client.query(`
        ALTER TABLE activity_logs 
        ADD COLUMN IF NOT EXISTS workspace_id INTEGER REFERENCES workspaces(workspace_id) ON DELETE CASCADE;
      `);
    }

    await client.query(`
      ALTER TABLE activity_logs 
      ADD COLUMN IF NOT EXISTS owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
    `);

    // Backfill standard users created_by
    await client.query(`
      UPDATE users u
      SET created_by = (
        SELECT id FROM users
        WHERE workspace_id = u.workspace_id AND role = 'admin'
        LIMIT 1
      )
      WHERE created_by IS NULL AND role = 'user';
    `);

    // Backfill owner_admin_id for workspaces
    await client.query(`
      UPDATE workspaces w
      SET owner_admin_id = (
        SELECT id FROM users
        WHERE workspace_id = w.workspace_id AND role = 'admin'
        LIMIT 1
      )
      WHERE owner_admin_id IS NULL;
    `);

    // Backfill documents owner_id
    await client.query(`
      UPDATE documents
      SET owner_id = uploaded_by
      WHERE owner_id IS NULL;
    `);

    // Backfill activity_logs workspace_id and owner_id
    await client.query(`
      UPDATE activity_logs al
      SET workspace_id = (
        SELECT workspace_id FROM users
        WHERE username = al.username
        LIMIT 1
      )
      WHERE workspace_id IS NULL;
    `);

    await client.query(`
      UPDATE activity_logs al
      SET owner_id = COALESCE(
        (SELECT id FROM users WHERE username = al.username LIMIT 1),
        (SELECT id FROM users WHERE role = 'admin' LIMIT 1)
      )
      WHERE owner_id IS NULL;
    `);

    await client.query("COMMIT");
    console.log("Workspaces migrations successfully completed!");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Migration failed, rolling back changes:", err);
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { runMigrations };
